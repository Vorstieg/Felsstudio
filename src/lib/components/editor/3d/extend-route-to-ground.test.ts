// @vitest-environment node
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import type { TopoCluster } from '$lib/state/clustering-types.ts';
import { createTopo2DEditorState } from '$lib/state/topo-2d-editor-state.svelte.ts';
import {
	ANCHOR_CLUSTER_COLOR,
	BOLT_CLUSTER_COLOR,
	runClusteringPipeline,
	upsertClusterOverride
} from '$lib/assets/js/clustering.ts';
import { applyBoltChain, hasBoltChain } from './apply-bolt-chain.ts';
import { extendChainToGround } from './extend-route-to-ground.ts';

function makeCluster(
	id: string,
	cls: string,
	anchor: [number, number, number],
	camPos: [number, number, number] = [0, anchor[1], 5]
): TopoCluster {
	return {
		id,
		class: cls,
		anchor,
		color: cls === 'anchor' ? ANCHOR_CLUSTER_COLOR : BOLT_CLUSTER_COLOR,
		conf: 90,
		spread_val: 1,
		avg_angle: 0.9,
		members: [
			{
				pos: anchor,
				cam_pos: camPos,
				conf: 0.9,
				class: cls,
				img: 'f1.jpg',
				crop: 'c1.jpg',
				edge_dist: 0.1,
				normal_dot: 0.9,
				cam_dist: 5
			}
		]
	};
}

describe('extendChainToGround', () => {
	it('extends a route downward along a vertical 3D wall to the base', () => {
		// Vertical wall at z = 0, x in [-5, 5], y in [0, 12]
		const wall = new THREE.Mesh(new THREE.PlaneGeometry(10, 12));
		wall.position.set(0, 6, 0);
		const group = new THREE.Group();
		group.add(wall);
		group.updateMatrixWorld(true);

		const chain = [
			makeCluster('0', 'bolt', [0, 3, 0]),
			makeCluster('1', 'bolt', [0, 6, 0]),
			makeCluster('2', 'anchor', [0, 9, 0])
		];

		const points = extendChainToGround(chain, group, new THREE.Matrix4());
		expect(points.length).toBeGreaterThan(chain.length);
		// First point should be near the bottom of the wall (y ~ 0)
		expect(points[0][1]).toBeLessThan(0.6);
		expect(points[0][2]).toBeCloseTo(0, 2);
		// Bolts and anchor remain intact at the end of the polyline
		expect(points.slice(-3)).toEqual([
			[0, 3, 0],
			[0, 6, 0],
			[0, 9, 0]
		]);

		// Applying the extended polyline keeps boltAmount = 2 and fixPoints = 3 (no ground fixpoint)
		const editor = createTopo2DEditorState();
		expect(applyBoltChain(editor, chain, points)).toBe(true);
		expect(editor.topo.routes[0].points3D).toEqual(points);
		expect(editor.topo.routes[0].boltAmount).toBe(2);
		expect(editor.topo.routes[0].fixPoints).toHaveLength(3);
		expect(hasBoltChain(editor.topo, chain)).toBe(true);
	});

	it('stops when hitting a horizontal ground plane beneath the wall', () => {
		const group = new THREE.Group();
		const wall = new THREE.Mesh(new THREE.PlaneGeometry(10, 12));
		wall.position.set(0, 6, 0);
		const ground = new THREE.Mesh(new THREE.PlaneGeometry(10, 10));
		ground.rotation.x = -Math.PI / 2;
		ground.position.set(0, 1.5, 5);
		group.add(wall, ground);
		group.updateMatrixWorld(true);

		const chain = [
			makeCluster('0', 'bolt', [0, 4, 0]),
			makeCluster('1', 'bolt', [0, 7, 0]),
			makeCluster('2', 'anchor', [0, 10, 0])
		];

		const points = extendChainToGround(chain, group, new THREE.Matrix4());
		expect(points.length).toBeGreaterThan(chain.length);
		expect(points[0][1]).toBeCloseTo(1.5, 1);
	});
});

describe('spatial merging and cluster reclassification overrides', () => {
	it('merges overlapping bolt/anchor hits into one cluster and applies user overrides', () => {
		const hits = [
			{
				pos: [0, 0, 5] as [number, number, number],
				cam_pos: [0, -5, 5] as [number, number, number],
				conf: 0.8,
				class: 'bolt',
				img: 'p1.jpg',
				crop: '',
				edge_dist: 0.1,
				normal_dot: 0.9,
				cam_dist: 5
			},
			{
				pos: [0.02, 0, 5] as [number, number, number],
				cam_pos: [1, -5, 5] as [number, number, number],
				conf: 0.85,
				class: 'anchor',
				img: 'p2.jpg',
				crop: '',
				edge_dist: 0.1,
				normal_dot: 0.9,
				cam_dist: 5
			},
			{
				pos: [0, 0, 2] as [number, number, number],
				cam_pos: [0, -5, 2] as [number, number, number],
				conf: 0.9,
				class: 'bolt',
				img: 'p1.jpg',
				crop: '',
				edge_dist: 0.1,
				normal_dot: 0.9,
				cam_dist: 5
			},
			{
				pos: [0.01, 0, 2] as [number, number, number],
				cam_pos: [1, -5, 2] as [number, number, number],
				conf: 0.9,
				class: 'bolt',
				img: 'p2.jpg',
				crop: '',
				edge_dist: 0.1,
				normal_dot: 0.9,
				cam_dist: 5
			}
		];

		const params = {
			radius: 0.2,
			minConfidence: 0.2,
			maxEdgeDist: 1,
			minAngleCos: 0.5,
			maxCamDist: 50,
			minViewSpread: 0.1,
			minObservations: 2
		};

		// Mixed bolt + anchor hits at z=5 merge into a SINGLE anchor cluster instead of two overlapping clusters
		const initial = runClusteringPipeline(hits, params, null, []);
		expect(initial.clusters).toHaveLength(2);
		expect(initial.clusters[0].class).toBe('anchor');
		expect(initial.clusters[0].color).toBe(ANCHOR_CLUSTER_COLOR);
		expect(initial.clusters[1].class).toBe('bolt');
		expect(initial.clusters[1].color).toBe(BOLT_CLUSTER_COLOR);

		// Reclassify the z=2 bolt to an anchor and dismiss the z=5 cluster
		let overrides = upsertClusterOverride([], initial.clusters[1].anchor, { class: 'anchor' });
		overrides = upsertClusterOverride(overrides, initial.clusters[0].anchor, { dismissed: true });

		const after = runClusteringPipeline(hits, params, null, overrides);
		expect(after.clusters).toHaveLength(1);
		expect(after.clusters[0].class).toBe('anchor');
		expect(after.clusters[0].color).toBe(ANCHOR_CLUSTER_COLOR);
	});
});
