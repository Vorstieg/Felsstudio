import type { ClusteringHit, TopoCluster } from '$lib/state/clustering-types.ts';
import { runClusteringPipeline } from './clustering.ts';

export type ClusteringParams = Parameters<typeof runClusteringPipeline>[1];

function percentile(hits: readonly ClusteringHit[], key: 'conf' | 'normal_dot', fraction: number) {
	const values = hits.map((h) => h[key]);
	return values.sort((a, b) => a - b)[Math.floor((values.length - 1) * fraction)];
}

/** Try a small number of filter presets, leaving model scale and camera limits alone. */
export function findBoltChainFilters(
	hits: readonly ClusteringHit[],
	current: ClusteringParams,
	findChains: (clusters: TopoCluster[]) => TopoCluster[][]
): ClusteringParams | null {
	const anchors = hits.filter((h) => h.class === 'anchor' || h.class === 'belay');
	if (anchors.length < 3) return null;
	const {
		radius,
		maxCamDist,
		maxEdgeDist,
		minViewSpread,
		minObservations,
		minAngleCos,
		minConfidence
	} = current;
	// Let repeated weaker detections through, but never lower confidence by more than
	// 20 percentage points. A second pass favors front-on views to remove competing hits.
	const floor = Math.max(0.25, minConfidence - 0.2);
	// An anchor may account for fewer than 10% of all hits.
	const thirdAnchor = anchors.map((h) => h.conf).sort((a, b) => b - a)[2];
	const confidence = Math.min(
		minConfidence,
		Math.max(floor, Math.min(thirdAnchor, percentile(hits, 'conf', 0.1)))
	);
	const angle = Math.max(minAngleCos, percentile(hits, 'normal_dot', 0.8));
	const observations = Math.max(3, minObservations - 1);
	const spread = Math.max(0.05, Math.ceil(minViewSpread * 10) / 20);
	const input = [...hits];
	let best: ClusteringParams | null = null;
	let bestCount = 0;
	let fewestChanges = Infinity;
	const cutoffs = pairs(minConfidence, confidence, minAngleCos, angle);
	const support = pairs(minObservations, observations, minViewSpread, spread);
	for (const [conf, cos] of cutoffs) {
		const params = {
			radius,
			maxCamDist,
			maxEdgeDist,
			minConfidence: conf,
			minAngleCos: cos,
			minViewSpread: Math.min(spread, minViewSpread),
			minObservations: Math.min(observations, minObservations)
		};
		// Spread and observation thresholds are applied after spatial clustering.
		// Reuse those clusters instead of running the quadratic grouping for each pair.
		const { clusters } = runClusteringPipeline(input, params);
		for (const [views, baseline] of support) {
			const changes =
				Number(conf !== minConfidence) +
				Number(cos !== minAngleCos) +
				Number(views !== minObservations) +
				Number(baseline !== minViewSpread);
			if (changes && (views < 3 || baseline <= 0)) continue;
			const candidates = clusters.filter(
				(c) => c.members.length >= views && c.spread_val >= baseline
			);
			if (!candidates.some((c) => c.class === 'anchor' || c.class === 'belay')) continue;
			const chains = findChains(candidates);
			if (!chains.length) continue;
			if (!changes) return null;
			// Prefer coverage, then preserve as many of the user's settings as possible.
			const count = chains.reduce((n, chain) => n + chain.length - 1, 0);
			if (count > bestCount || (count === bestCount && changes < fewestChanges)) {
				bestCount = count;
				fewestChanges = changes;
				best = { ...params, minObservations: views, minViewSpread: baseline };
			}
		}
	}
	return best;
}

// Start with the unmodified pair, skipping identical alternatives.
function pairs(a: number, altA: number, b: number, altB: number) {
	return [...new Set([a, altA])].flatMap((x) => [...new Set([b, altB])].map((y) => [x, y]));
}
