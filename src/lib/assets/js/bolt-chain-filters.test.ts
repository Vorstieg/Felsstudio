import { describe, expect, it } from 'vitest';
import type { ClusteringHit, TopoCluster } from '$lib/state/clustering-types.ts';
import { suggestBoltChains } from './bolt-chains.ts';
import { findBoltChainFilters } from './bolt-chain-filters.ts';
import { runClusteringPipeline } from './clustering.ts';

const current = {
	radius: 0.2,
	minConfidence: 0.45,
	minAngleCos: 0.4,
	maxCamDist: 3,
	maxEdgeDist: 0.8,
	minViewSpread: 0.4,
	minObservations: 4
};
const findChains = (clusters: TopoCluster[]) => suggestBoltChains(clusters, 1);

function line(views = 4, spacing = 0.2, x = 0, angle = 0.9): ClusteringHit[] {
	return [0, 1, 2, 3, 4].flatMap((y) =>
		Array.from({ length: views }, (_, i) => ({
			pos: [x, y, 0] as [number, number, number],
			cam_pos: [i * spacing, y, 1] as [number, number, number],
			img: 'view-' + i,
			crop: '',
			class: y === 4 ? 'anchor' : 'bolt',
			conf: 0.7,
			normal_dot: angle,
			cam_dist: 1,
			edge_dist: 0.1
		}))
	);
}

describe('findBoltChainFilters', () => {
	it('recovers a weak multi-view anchor and rejects competing oblique views', () => {
		const hits = [...line(3, 0.12), ...line(4, 0.2, 0.25, 0.55).filter((h) => h.class === 'bolt')];
		for (const hit of hits) {
			if (hit.class === 'anchor') hit.conf = 0.36;
			Object.freeze(hit);
		}
		const filters = findBoltChainFilters(Object.freeze(hits), Object.freeze(current), findChains);
		expect(filters).toEqual({
			...current,
			minConfidence: 0.36,
			minAngleCos: 0.9,
			minViewSpread: 0.2,
			minObservations: 3
		});
		const chains = findChains(runClusteringPipeline(hits, filters!).clusters);
		expect(chains.map((c) => c.length)).toEqual([5]);
	});
	it('changes only the necessary setting and leaves successful filters alone', () => {
		expect(findBoltChainFilters(line(), current, findChains)).toBeNull();
		expect(findBoltChainFilters(line(3), current, findChains)).toEqual({
			...current,
			minObservations: 3
		});
		expect(findBoltChainFilters(line(3), current, () => [])).toBeNull();
	});
	it('requires independent observations and retains confidence and distance safeguards', () => {
		for (const hits of [
			line(2),
			line(4, 0),
			line().map((h) => ({ ...h, img: 'same' })),
			line().map((h) => ({ ...h, conf: 0.2 })),
			line(4, 0.2, 10),
			line().filter((h) => h.class === 'bolt')
		])
			expect(findBoltChainFilters(hits, current, findChains)).toBeNull();
	});
});
