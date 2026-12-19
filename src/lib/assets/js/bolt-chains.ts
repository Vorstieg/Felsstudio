import type { Point3 } from '$lib/state/clustering-types.ts';

type ChainPoint = { class: string; anchor: Point3 };

type Match<T> = { point: T; cost: number; runnerUp: number; distance: number };

function consider<T>(matches: Map<T, Match<T>>, from: T, point: T, cost: number, distance: number) {
	const best = matches.get(from);
	if (!best || cost < best.cost) {
		matches.set(from, { point, cost, distance, runnerUp: best?.cost ?? Infinity });
	} else {
		best.runnerUp = Math.min(best.runnerUp, cost);
	}
}

// Prefer stopping a draft at a fork over guessing which neighbouring route to join.
function clearMatch<T>(match?: Match<T>) {
	return match && match.runnerUp > match.cost * 1.12 ? match.point : undefined;
}

/** Single-pitch proposals, from the lowest detected bolt to the belay. */
export function suggestBoltChains<T extends ChainPoint>(
	clusters: readonly T[],
	upAxis: 1 | 2,
	{ perspective = false } = {}
): T[][] {
	const points = clusters.filter(
		(c) =>
			['bolt', 'anchor', 'belay'].includes(c.class) &&
			c.anchor?.length === 3 &&
			c.anchor.every(Number.isFinite)
	);
	const above = new Map<T, Match<T>>();
	const below = new Map<T, Match<T>>();
	// Work down from the anchors. All uphill candidates of an upper point
	// are known before we score its downhill links, even at a crossing.
	const nearest = new Map<T, number>();
	const depth = 3 - upAxis;
	const descending = [...points].sort((a, b) => b.anchor[upAxis] - a.anchor[upAxis]);
	for (const upper of descending) {
		const next = upper.class === 'bolt' ? clearMatch(above.get(upper)) : undefined;
		const candidates = [];
		for (const lower of descending) {
			const rise = upper.anchor[upAxis] - lower.anchor[upAxis];
			if (rise <= 0) continue;
			const dx = upper.anchor[0] - lower.anchor[0];
			const dz = upper.anchor[depth] - lower.anchor[depth];
			const lateral = Math.hypot(dx, dz);
			if (lateral > rise) continue;
			const distance = Math.hypot(rise, 2 * lateral);
			nearest.set(lower, Math.min(distance, nearest.get(lower) ?? Infinity));
			candidates.push({ lower, rise, dx, dz, lateral, distance });
		}
		// Extrapolate a reciprocal link only to distinguish competing bolts
		// at similar heights. Otherwise we risk skipping isolated bends.
		const maxRise = (candidates[0]?.rise ?? 0) * 1.5;
		const direction =
			next &&
			clearMatch(below.get(next)) === upper &&
			candidates.length >= 2 &&
			candidates[1].rise <= maxRise
				? [0, depth].map(
						(axis) =>
							(next.anchor[axis] - upper.anchor[axis]) /
							(next.anchor[upAxis] - upper.anchor[upAxis])
					)
				: null;
		for (const { lower, rise, dx, dz, lateral, distance } of candidates) {
			let cost = distance;
			if (direction && rise <= maxRise) {
				// Give lateral displacement half its usual squared weight when
				// there's a heading, and cap the penalty for genuine bends.
				const errorX = dx - rise * direction[0];
				const errorZ = dz - rise * direction[1];
				cost = Math.min(
					1.5 * distance,
					Math.hypot(rise, Math.SQRT2 * lateral, 2 * errorX, 2 * errorZ)
				);
			}
			consider(above, lower, upper, cost, distance);
			consider(below, upper, lower, cost, distance);
		}
	}

	// Reconstructions may lack metric scale. Use the lower median nearest upward
	// step so a single long gap cannot set the scale of a two-bolt proposal.
	const costs = points
		.filter((p) => p.class === 'bolt' && nearest.has(p))
		.map((p) => nearest.get(p)!)
		.sort((a, b) => a - b);
	if (costs.length < 2) return [];
	const limit = costs[Math.floor((costs.length - 1) / 2)] * 2.25;

	const chains: T[][] = [];
	for (const anchor of points) {
		if (anchor.class === 'bolt') continue;
		const chain = [anchor];
		let current = anchor;
		let stepLimit = limit;
		for (;;) {
			const step = below.get(current);
			if (!step || step.distance > stepLimit) break;
			const bolt = clearMatch(step);
			// Reciprocal links and strictly increasing height guarantee disjoint chains.
			if (bolt?.class !== 'bolt' || clearMatch(above.get(bolt)) !== current) break;
			// Looking up a wall, gaps grow toward the camera. Allow a missed
			// bolt at local spacing, but never let repeated gaps grow unbounded.
			if (perspective && chain.length >= 2) {
				stepLimit = Math.min(limit * 2, Math.max(limit, step.distance * 2.25));
			}
			chain.push(bolt);
			current = bolt;
		}
		if (chain.length >= 3) chains.push(chain.reverse());
	}
	return chains;
}
