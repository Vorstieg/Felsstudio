import * as THREE from 'three';

export type Point2 = [number, number];
export type Point3 = [number, number, number];

export type ProjectedGizmo = {
	visible: boolean;
	origin: Point2;
	east: Point2;
	up: Point2;
	north: Point2;
};

const WORLD_UP = new THREE.Vector3(0, 1, 0);
const RAD_TO_DEG = 180 / Math.PI;
const DEG_TO_RAD = Math.PI / 180;
const METERS_PER_DEGREE_LAT = 111320;

/**
 * Applies a horizontal yaw rotation (around world +Y / Up) to an existing XYZ Euler rotation.
 * Left-multiplying in quaternion space ensures Z_UP reconstructions (with X = -PI/2) still
 * rotate cleanly around vertical Up instead of rolling sideways.
 */
export function applyYawDelta(initialRotation: Point3, deltaRadians: number): Point3 {
	const initialQuat = new THREE.Quaternion().setFromEuler(
		new THREE.Euler(initialRotation[0], initialRotation[1], initialRotation[2], 'XYZ')
	);
	const yawQuat = new THREE.Quaternion().setFromAxisAngle(WORLD_UP, deltaRadians);
	const nextEuler = new THREE.Euler().setFromQuaternion(yawQuat.multiply(initialQuat), 'XYZ');
	return [nextEuler.x, nextEuler.y, nextEuler.z];
}

/**
 * Extracts a compass-friendly horizontal yaw angle in degrees [0, 360) from an XYZ Euler rotation.
 * Works consistently for both Y_UP and Z_UP (X = -PI/2) models.
 */
export function getYawDegrees(rotation: Point3): number {
	const quat = new THREE.Quaternion().setFromEuler(
		new THREE.Euler(rotation[0], rotation[1], rotation[2], 'XYZ')
	);
	// Local +X axis is always horizontal for both Y_UP ([0,0,0]) and Z_UP ([-PI/2,0,0]).
	const right = new THREE.Vector3(1, 0, 0).applyQuaternion(quat);
	// In MapLibre Three.js model space, +X is East and +Z is South.
	// Counter-clockwise yaw around +Y rotates +X toward -Z (North).
	const angle = Math.atan2(-right.z, right.x) * RAD_TO_DEG;
	return ((angle % 360) + 360) % 360;
}

/**
 * Sets the horizontal yaw angle in degrees [0, 360) while preserving any base tilt (e.g. Z_UP).
 */
export function setYawDegrees(rotation: Point3, targetYawDegrees: number): Point3 {
	const current = getYawDegrees(rotation);
	const delta = (targetYawDegrees - current) * DEG_TO_RAD;
	return applyYawDelta(rotation, delta);
}

/**
 * Converts a horizontal displacement in meters (East, North) at a given latitude to [dLng, dLat].
 */
export function metersToLngLatDelta(
	eastMeters: number,
	northMeters: number,
	latitude: number
): Point2 {
	const cosLat = Math.max(0.01, Math.cos(latitude * DEG_TO_RAD));
	const dLng = eastMeters / (METERS_PER_DEGREE_LAT * cosLat);
	const dLat = northMeters / METERS_PER_DEGREE_LAT;
	return [dLng, dLat];
}

function projectPoint(
	matrix: THREE.Matrix4,
	x: number,
	y: number,
	z: number,
	width: number,
	height: number
) {
	const v = new THREE.Vector4(x, y, z, 1).applyMatrix4(matrix);
	if (v.w <= 1e-6) return null;
	const ndcX = v.x / v.w;
	const ndcY = v.y / v.w;
	const ndcZ = v.z / v.w;
	return {
		x: ((ndcX + 1) / 2) * width,
		y: ((-ndcY + 1) / 2) * height,
		ndcZ
	};
}

/**
 * Projects the model origin and 1-meter East (+X), Up (+Y), and North (-Z) unit vectors
 * into screen coordinates so the SVG 3D gizmo aligns 1:1 with the MapLibre 3D camera.
 */
export function projectGizmoAxes(
	projectionMatrix: THREE.Matrix4,
	width: number,
	height: number
): ProjectedGizmo {
	const origin = projectPoint(projectionMatrix, 0, 0, 0, width, height);
	if (!origin || origin.ndcZ < -1 || origin.ndcZ > 1) {
		return { visible: false, origin: [0, 0], east: [1, 0], up: [0, -1], north: [0, -1] };
	}

	const eastPt = projectPoint(projectionMatrix, 1, 0, 0, width, height);
	const upPt = projectPoint(projectionMatrix, 0, 1, 0, width, height);
	const northPt = projectPoint(projectionMatrix, 0, 0, -1, width, height);

	return {
		visible: true,
		origin: [origin.x, origin.y],
		east: eastPt ? [eastPt.x - origin.x, eastPt.y - origin.y] : [1, 0],
		up: upPt ? [upPt.x - origin.x, upPt.y - origin.y] : [0, -1],
		north: northPt ? [northPt.x - origin.x, northPt.y - origin.y] : [0, -1]
	};
}

/**
 * Projects a 2D pointer drag delta onto a screen-space axis vector (pixels per meter)
 * to return the exact displacement in meters along that 3D axis.
 */
export function projectAxisDragMeters(
	deltaX: number,
	deltaY: number,
	axisPixelsPerMeter: Point2
): number {
	const [ax, ay] = axisPixelsPerMeter;
	const lenSq = ax * ax + ay * ay;
	if (lenSq < 1e-4) return 0;
	return (deltaX * ax + deltaY * ay) / lenSq;
}

/**
 * Normalizes a 2D screen vector to a fixed visual pixel length for rendering gizmo arrows.
 */
export function scaleArrowVector(vec: Point2, lengthPx: number): Point2 {
	const len = Math.hypot(vec[0], vec[1]);
	if (len < 1e-3) return [0, 0];
	return [(vec[0] / len) * lengthPx, (vec[1] / len) * lengthPx];
}
