import * as THREE from 'three';
import type { ClusteringHit, DetectionRay, Point3 } from '$lib/state/clustering-types.ts';

/**
 * Project calibrated 2D detection rays onto the current (possibly cut) 3D mesh
 * in model-local coordinates. Rays that miss removed geometry are discarded.
 */
export function localizeDetectionRays(
	scene: THREE.Object3D,
	rays: DetectionRay[]
): ClusteringHit[] {
	if (!rays.length) return [];

	const parent = scene.parent;
	if (parent) parent.remove(scene);

	const savedSides = new Map<THREE.Material, THREE.Side>();
	const meshes: THREE.Mesh[] = [];
	try {
		scene.updateMatrixWorld(true);
		scene.traverse((child) => {
			if (!(child instanceof THREE.Mesh) || !child.geometry) return;
			const position = child.geometry.attributes?.position;
			if (!position || position.count === 0) return;
			if (child.geometry.index && child.geometry.index.count === 0) return;
			meshes.push(child);
			const mats = Array.isArray(child.material) ? child.material : [child.material];
			for (const mat of mats) {
				if (mat && !savedSides.has(mat)) {
					savedSides.set(mat, mat.side);
					mat.side = THREE.DoubleSide;
				}
			}
		});
		if (!meshes.length) return [];

		const raycaster = new THREE.Raycaster();
		(raycaster as THREE.Raycaster & { firstHitOnly?: boolean }).firstHitOnly = true;

		const origin = new THREE.Vector3();
		const direction = new THREE.Vector3();
		const normal = new THREE.Vector3();
		const normalMatrix = new THREE.Matrix3();
		const hits: ClusteringHit[] = [];

		for (const item of rays) {
			origin.set(item.cam_pos[0], item.cam_pos[1], item.cam_pos[2]);
			direction.set(item.ray[0], item.ray[1], item.ray[2]);
			if (direction.lengthSq() < 1e-12) continue;
			direction.normalize();

			raycaster.set(origin, direction);
			const intersections = raycaster.intersectObjects(meshes, false);
			if (!intersections.length) continue;

			const nearest = intersections[0];
			let normalDot = 1;
			if (nearest.face) {
				normalMatrix.getNormalMatrix(nearest.object.matrixWorld);
				normal.copy(nearest.face.normal).applyMatrix3(normalMatrix).normalize();
				normalDot = Math.min(1, Math.abs(normal.dot(direction)));
			}

			hits.push({
				pos: [nearest.point.x, nearest.point.y, nearest.point.z] as Point3,
				cam_pos: [...item.cam_pos] as Point3,
				conf: item.conf,
				class: item.class,
				img: item.img,
				crop: item.crop,
				edge_dist: item.edge_dist,
				normal_dot: normalDot,
				cam_dist: nearest.distance
			});
		}

		return hits;
	} finally {
		for (const [mat, side] of savedSides) {
			mat.side = side;
		}
		if (parent) parent.add(scene);
	}
}
