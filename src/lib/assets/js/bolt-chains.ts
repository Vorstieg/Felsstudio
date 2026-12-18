import type { TopoCluster } from '$lib/state/clustering-types.ts';

type Match = { point: TopoCluster; cost: number; runnerUp: number };

function consider(
	matches: Map<TopoCluster, Match>,
	from: TopoCluster,
	point: TopoCluster,
	cost: number
) {
	const best = matches.get(from);
	if (!best || cost < best.cost) {
		matches.set(from, { point, cost, runnerUp: best?.cost ?? Infinity });
	} else {
		best.runnerUp = Math.min(best.runnerUp, cost);
	}
}

// Prefer stopping a draft at a fork over guessing which neighbouring route to join.
function clearMatch(match?: Match) {
	return match && match.runnerUp > match.cost * 1.12 ? match.point : undefined;
}

/** Single-pitch proposals, from the lowest detected bolt to the belay. */
export function suggestBoltChains(
	clusters: readonly TopoCluster[],
	upAxis: 1 | 2
): TopoCluster[][] {
	const points = clusters.filter(
		(c) =>
			['bolt', 'anchor', 'belay'].includes(c.class) &&
			c.anchor?.length === 3 &&
			c.anchor.every(Number.isFinite)
	);
	const above = new Map<TopoCluster, Match>();
	const below = new Map<TopoCluster, Match>();
	for (const lower of points) {
		for (const upper of points) {
			const rise = upper.anchor[upAxis] - lower.anchor[upAxis];
			if (rise <= 0) continue;
			const lateral = Math.hypot(
				upper.anchor[0] - lower.anchor[0],
				upper.anchor[3 - upAxis] - lower.anchor[3 - upAxis]
			);
			if (lateral > rise) continue;
			const cost = Math.hypot(rise, 2 * lateral);
			consider(above, lower, upper, cost);
			consider(below, upper, lower, cost);
		}
	}

	// Reconstructions may lack metric scale. Use the lower median nearest upward
	// step so a single long gap cannot set the scale of a two-bolt proposal.
	const costs = points
		.filter((p) => p.class === 'bolt' && above.has(p))
		.map((p) => above.get(p)!.cost)
		.sort((a, b) => a - b);
	if (costs.length < 2) return [];
	const limit = costs[Math.floor((costs.length - 1) / 2)] * 2.25;

	const chains: TopoCluster[][] = [];
	for (const anchor of points) {
		if (anchor.class === 'bolt') continue;
		const chain = [anchor];
		let current = anchor;
		for (;;) {
			const step = below.get(current);
			if (!step || step.cost > limit) break;
			const bolt = clearMatch(step);
			// Reciprocal links and strictly increasing height guarantee disjoint chains.
			if (bolt?.class !== 'bolt' || clearMatch(above.get(bolt)) !== current) break;
			chain.push(bolt);
			current = bolt;
		}
		if (chain.length >= 3) chains.push(chain.reverse());
	}
	return chains;
}
