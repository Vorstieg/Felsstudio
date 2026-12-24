import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { localizeDetectionRays } from './localize-bolts';
import type { DetectionRay } from '$lib/state/clustering-types';

function makePlaneGroup(z: number, size = 2): THREE.Group {
	const group = new THREE.Group();
	const geom = new THREE.PlaneGeometry(size, size);
	const mesh = new THREE.Mesh(geom, new THREE.MeshBasicMaterial());
	mesh.position.set(0, 0, z);
	group.add(mesh);
	return group;
}

describe('localizeDetectionRays', () => {
	it('projects rays onto the current mesh and drops rays that miss cut geometry', () => {
		const scene = makePlaneGroup(5, 2);
		// Attach to a rotated parent to verify localization stays in model-local coordinates.
		const parent = new THREE.Group();
		parent.rotation.set(-Math.PI / 2, 0, 0);
		parent.add(scene);
		parent.updateMatrixWorld(true);

		const rays: DetectionRay[] = [
			{
				cam_pos: [0, 0, 0],
				ray: [0, 0, 1],
				conf: 0.9,
				class: 'bolt',
				img: 'photo.jpg',
				crop: 'hit_00000.jpg',
				edge_dist: 0.1
			},
			{
				cam_pos: [10, 0, 0],
				ray: [0, 0, 1],
				conf: 0.8,
				class: 'anchor',
				img: 'photo.jpg',
				crop: 'hit_00001.jpg',
				edge_dist: 0.2
			}
		];

		const hits = localizeDetectionRays(scene, rays);
		expect(hits).toHaveLength(1);
		expect(hits[0].pos[0]).toBeCloseTo(0);
		expect(hits[0].pos[1]).toBeCloseTo(0);
		expect(hits[0].pos[2]).toBeCloseTo(5);
		expect(hits[0].cam_dist).toBeCloseTo(5);
		expect(hits[0].normal_dot).toBeCloseTo(1);
		expect(hits[0].crop).toBe('hit_00000.jpg');
		// Parent relationship is restored.
		expect(scene.parent).toBe(parent);
	});

	it('reveals surfaces behind cut foreground geometry on re-projection', () => {
		const scene = new THREE.Group();
		const foreground = new THREE.Mesh(
			new THREE.PlaneGeometry(2, 2),
			new THREE.MeshBasicMaterial()
		);
		foreground.position.set(0, 0, 3);
		const wall = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.MeshBasicMaterial());
		wall.position.set(0, 0, 8);
		scene.add(foreground, wall);

		const ray: DetectionRay = {
			cam_pos: [0, 0, 0],
			ray: [0, 0, 1],
			conf: 0.85,
			class: 'bolt',
			img: 'photo.jpg',
			crop: 'hit_00000.jpg',
			edge_dist: 0.05
		};

		const beforeCut = localizeDetectionRays(scene, [ray]);
		expect(beforeCut[0].pos[2]).toBeCloseTo(3);

		// Simulate cutting away the foreground mesh.
		scene.remove(foreground);
		const afterCut = localizeDetectionRays(scene, [ray]);
		expect(afterCut[0].pos[2]).toBeCloseTo(8);
		expect(afterCut[0].cam_dist).toBeCloseTo(8);
	});
});
