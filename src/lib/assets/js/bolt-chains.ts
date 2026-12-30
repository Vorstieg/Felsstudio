import type { Point3 } from '$lib/state/clustering-types.ts';

type ChainPoint = { class: string; anchor: Point3 };

export type ChainSensitivity = 'strict' | 'balanced' | 'sensitive';

type Match<T> = { point: T; cost: number; runnerUp: number; distance: number };

const RELAXED_PRESETS = {
	balanced: {
		maxLateralRatio: 1.6,
		lateralWeight: 1.5,
		stepLimitMultiplier: 3.0,
		branchRatio: 1.45,
		shortcutRatio: 1.55,
		maxBranchesPerNode: 3,
		maxChainsPerAnchor: 8,
		maxTotalChains: 40,
		minChainLength: 3
	},
	sensitive: {
		maxLateralRatio: 2.2,
		lateralWeight: 1.25,
		stepLimitMultiplier: 4.0,
		branchRatio: 2.0,
		shortcutRatio: 1.65,
		maxBranchesPerNode: 4,
		maxChainsPerAnchor: 16,
		maxTotalChains: 60,
		minChainLength: 2
	}
} as const;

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
	{
		perspective = false,
		sensitivity = 'strict'
	}: { perspective?: boolean; sensitivity?: ChainSensitivity } = {}
): T[][] {
	const points = clusters.filter(
		(c) =>
			['bolt', 'anchor', 'belay'].includes(c.class) &&
			c.anchor?.length === 3 &&
			c.anchor.every(Number.isFinite)
	);
	if (sensitivity !== 'strict') {
		return suggestRelaxedChains(points, upAxis, sensitivity);
	}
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

function suggestRelaxedChains<T extends ChainPoint>(
	points: readonly T[],
	upAxis: 1 | 2,
	sensitivity: keyof typeof RELAXED_PRESETS
): T[][] {
	const cfg = RELAXED_PRESETS[sensitivity];
	const depth = 3 - upAxis;
	const rawDown = new Map<T, Array<{ lower: T; distance: number }>>();
	const nearestUp = new Map<T, number>();

	for (const upper of points) {
		const candidates: Array<{ lower: T; distance: number }> = [];
		for (const lower of points) {
			if (lower.class !== 'bolt') continue;
			const rise = upper.anchor[upAxis] - lower.anchor[upAxis];
			if (rise <= 0) continue;
			const dx = upper.anchor[0] - lower.anchor[0];
			const dz = upper.anchor[depth] - lower.anchor[depth];
			const lateral = Math.hypot(dx, dz);
			if (lateral > rise * cfg.maxLateralRatio) continue;
			const distance = Math.hypot(rise, cfg.lateralWeight * lateral);
			candidates.push({ lower, distance });
			const prev = nearestUp.get(lower);
			if (prev === undefined || distance < prev) nearestUp.set(lower, distance);
		}
		if (candidates.length) rawDown.set(upper, candidates);
	}

	const costs = [...nearestUp.values()].sort((a, b) => a - b);
	if (costs.length === 0 || (costs.length < 2 && cfg.minChainLength > 2)) return [];
	const limit = costs[Math.floor(costs.length / 2)] * cfg.stepLimitMultiplier;

	const withinLimit = new Map<T, Array<{ lower: T; distance: number }>>();
	const distLookup = new Map<T, Map<T, number>>();
	const bestDown = new Map<T, number>();
	const bestUp = new Map<T, number>();

	for (const [upper, list] of rawDown) {
		const valid = list.filter((e) => e.distance <= limit);
		if (!valid.length) continue;
		withinLimit.set(upper, valid);
		const map = new Map<T, number>();
		let minD = Infinity;
		for (const { lower, distance } of valid) {
			map.set(lower, distance);
			if (distance < minD) minD = distance;
			const prevUp = bestUp.get(lower);
			if (prevUp === undefined || distance < prevUp) bestUp.set(lower, distance);
		}
		distLookup.set(upper, map);
		bestDown.set(upper, minD);
	}

	// Prune transitive shortcuts (A -> C when A -> B -> C is a sensible path) and keep
	// edges that are competitive from either the upper or lower node so shared anchors,
	// shared starts, and sensible variations are preserved without cross-wall zig-zags.
	const edges = new Map<T, Array<{ lower: T; distance: number }>>();
	for (const [upper, valid] of withinLimit) {
		const maxDown = (bestDown.get(upper) ?? Infinity) * cfg.branchRatio;
		const kept = valid
			.filter(({ lower, distance }) => {
				const maxUp = (bestUp.get(lower) ?? Infinity) * cfg.branchRatio;
				if (distance > maxDown && distance > maxUp) return false;
				for (const { lower: mid, distance: dMid } of valid) {
					if (mid === lower || mid.anchor[upAxis] <= lower.anchor[upAxis]) continue;
					const dMidToLower = distLookup.get(mid)?.get(lower);
					if (dMidToLower !== undefined && dMid + dMidToLower <= distance * cfg.shortcutRatio) {
						return false;
					}
				}
				return true;
			})
			.sort((a, b) => a.distance - b.distance)
			.slice(0, cfg.maxBranchesPerNode);
		if (kept.length) edges.set(upper, kept);
	}

	const scored: Array<{ chain: T[]; avgCost: number }> = [];
	const anchors = points.filter((p) => p.class !== 'bolt');

	for (const anchor of anchors) {
		const anchorChains: Array<{ chain: T[]; avgCost: number }> = [];
		const path: T[] = [anchor];

		const dfs = (current: T, totalCost: number) => {
			if (anchorChains.length >= cfg.maxChainsPerAnchor) return;
			const children = edges.get(current);
			if (!children || children.length === 0) {
				if (path.length >= cfg.minChainLength) {
					anchorChains.push({
						chain: [...path].reverse(),
						avgCost: totalCost / (path.length - 1)
					});
				}
				return;
			}
			for (const { lower, distance } of children) {
				if (anchorChains.length >= cfg.maxChainsPerAnchor) break;
				path.push(lower);
				dfs(lower, totalCost + distance);
				path.pop();
			}
		};

		dfs(anchor, 0);
		scored.push(...anchorChains);
	}

	return scored
		.sort((a, b) => a.avgCost - b.avgCost || b.chain.length - a.chain.length)
		.slice(0, cfg.maxTotalChains)
		.map((entry) => entry.chain);
}
