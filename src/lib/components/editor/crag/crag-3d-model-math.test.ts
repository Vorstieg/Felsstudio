// @vitest-environment node
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import {
	applyYawDelta,
	getYawDegrees,
	metersToLngLatDelta,
	projectAxisDragMeters,
	projectGizmoAxes,
	scaleArrowVector,
	setYawDegrees
} from './crag-3d-model-math.ts';

describe('crag-3d-model-math', () => {
	it('rotates Y_UP models cleanly around vertical Up', () => {
		const rotated = applyYawDelta([0, 0, 0], Math.PI / 2);
		expect(getYawDegrees(rotated)).toBeCloseTo(90, 4);

		// Local +Y stays vertical (0, 1, 0)
		const up = new THREE.Vector3(0, 1, 0).applyEuler(new THREE.Euler(...rotated, 'XYZ'));
		expect(up.x).toBeCloseTo(0, 5);
		expect(up.y).toBeCloseTo(1, 5);
		expect(up.z).toBeCloseTo(0, 5);
	});

	it('rotates Z_UP models (X = -PI/2) horizontally around world Up without pitching sideways', () => {
		const zUp: [number, number, number] = [-Math.PI / 2, 0, 0];
		const rotated = applyYawDelta(zUp, Math.PI / 2);
		expect(getYawDegrees(rotated)).toBeCloseTo(90, 4);

		// For a Z_UP model, local +Z points to world +Y (Up). After yawing, local +Z must STILL point to world +Y!
		const modelUp = new THREE.Vector3(0, 0, 1).applyEuler(new THREE.Euler(...rotated, 'XYZ'));
		expect(modelUp.x).toBeCloseTo(0, 5);
		expect(modelUp.y).toBeCloseTo(1, 5);
		expect(modelUp.z).toBeCloseTo(0, 5);

		// Local +X (originally East = +X) should now point North (-Z)
		const modelRight = new THREE.Vector3(1, 0, 0).applyEuler(new THREE.Euler(...rotated, 'XYZ'));
		expect(modelRight.x).toBeCloseTo(0, 5);
		expect(modelRight.y).toBeCloseTo(0, 5);
		expect(modelRight.z).toBeCloseTo(-1, 5);
	});

	it('round-trips arbitrary yaw degrees for Z_UP models', () => {
		const zUp: [number, number, number] = [-Math.PI / 2, 0, 0];
		const next = setYawDegrees(zUp, 215);
		expect(getYawDegrees(next)).toBeCloseTo(215, 3);
		const modelUp = new THREE.Vector3(0, 0, 1).applyEuler(new THREE.Euler(...next, 'XYZ'));
		expect(modelUp.y).toBeCloseTo(1, 5);
	});

	it('projects gizmo axes accurately and hides gizmo when behind camera', () => {
		const camera = new THREE.PerspectiveCamera(60, 1, 0.1, 1000);
		camera.position.set(0, 10, 20);
		camera.lookAt(0, 0, 0);
		camera.updateMatrixWorld(true);
		const proj = camera.projectionMatrix.clone().multiply(camera.matrixWorldInverse);

		const gizmo = projectGizmoAxes(proj, 1000, 1000);
		expect(gizmo.visible).toBe(true);
		expect(gizmo.origin[0]).toBeCloseTo(500, 1);
		expect(gizmo.origin[1]).toBeCloseTo(500, 1);
		// East (+X) points right (+screen X), Up (+Y) points up (-screen Y)
		expect(gizmo.east[0]).toBeGreaterThan(0);
		expect(gizmo.up[1]).toBeLessThan(0);

		// Point camera away from origin
		camera.position.set(0, 10, -20);
		camera.lookAt(0, 10, -30);
		camera.updateMatrixWorld(true);
		const behindProj = camera.projectionMatrix.clone().multiply(camera.matrixWorldInverse);
		expect(projectGizmoAxes(behindProj, 1000, 1000).visible).toBe(false);
	});

	it('projects screen drag deltas 1:1 to meters along an axis', () => {
		// Suppose 1 meter East = 25px right, 0px down
		expect(projectAxisDragMeters(50, 10, [25, 0])).toBeCloseTo(2, 5);
		// Dragging perpendicular yields 0 meters
		expect(projectAxisDragMeters(0, 100, [25, 0])).toBeCloseTo(0, 5);
		// Degenerate axis returns 0 safely
		expect(projectAxisDragMeters(50, 50, [0, 0])).toBe(0);
	});

	it('converts meters to lng/lat deltas accounting for latitude cosine', () => {
		const [dLngEq, dLatEq] = metersToLngLatDelta(111320, 111320, 0);
		expect(dLngEq).toBeCloseTo(1, 4);
		expect(dLatEq).toBeCloseTo(1, 4);

		const [dLng60] = metersToLngLatDelta(111320, 0, 60);
		expect(dLng60).toBeCloseTo(2, 3);
	});

	it('scales arrow vectors to fixed pixel length', () => {
		const scaled = scaleArrowVector([3, 4], 50);
		expect(scaled[0]).toBeCloseTo(30, 5);
		expect(scaled[1]).toBeCloseTo(40, 5);
		expect(scaleArrowVector([0, 0], 50)).toEqual([0, 0]);
	});
});
