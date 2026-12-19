import { describe, expect, it } from 'vitest';
import type { TopoCluster } from '$lib/state/clustering-types.ts';
import { suggestBoltChains } from './bolt-chains.ts';

function point(y: number, x = 0, type = 'bolt', z = 0): TopoCluster {
	return {
		id: [x, y, z].join(','),
		class: type,
		anchor: [x, y, z],
		members: [],
		color: 'red',
		conf: 90,
		spread_val: 0,
		avg_angle: 1
	};
}

describe('suggestBoltChains', () => {
	it('separates parallel routes regardless of detection order and preserves cluster references', () => {
		const a = [point(0), point(2, 0.1), point(4, 0, 'anchor')];
		const b = [point(0, 1), point(2, 1), point(4, 1, 'belay')];
		const input = Object.freeze([a[2], b[0], b[2], a[0], b[1], a[1]]);
		const chains = suggestBoltChains(input, 1);
		expect(chains).toEqual([a, b]);
		expect(chains[0][0]).toBe(a[0]);
	});

	it.each([0.001, 1, 1000])('follows direction through a crossing at scale %s', (scale) => {
		const route = (side: number) =>
			[-2, -1, 0.3, 1, 2].map((x, i) =>
				point(2 * i * scale, x * side * scale, i === 4 ? 'anchor' : 'bolt')
			);
		const a = route(1);
		const b = route(-1);
		expect(suggestBoltChains([...a, ...b], 1)).toEqual([a, b]);
		expect(suggestBoltChains([...b, ...a].reverse(), 1)).toEqual([a, b]);
	});

	it('keeps bends in a single route when a direct shortcut is nearby', () => {
		const chain = [point(0), point(2, 1.5), point(4, 2.5), point(6, 1), point(10, 2, 'anchor')];
		expect(suggestBoltChains(chain, 1)).toEqual([chain]);
	});

	it.each([0.001, 1000])('handles Z-up coordinates at scale %s', (scale) => {
		const chain = [point(0), point(0, 0, 'bolt', scale), point(0, 0, 'anchor', 2 * scale)];
		expect(suggestBoltChains(chain, 2)).toEqual([chain]);
		expect(suggestBoltChains(chain, 1)).toEqual([]);
	});

	it('rejects gaps, incomplete chains and invalid detections', () => {
		const anchor = point(2, 0, 'anchor');
		expect(suggestBoltChains([point(-10), point(1), anchor], 1)).toEqual([]);
		expect(
			suggestBoltChains(
				[point(1), point(NaN), point(0, Infinity), point(0, 0, 'unknown'), anchor],
				1
			)
		).toEqual([]);
		expect(suggestBoltChains([point(0), point(1), point(2)], 1)).toEqual([]);
	});

	it('stops at a fork or competing anchors instead of reusing bolts', () => {
		const base = point(0);
		const middle = point(1);
		const end = point(2, 0.1, 'anchor');
		expect(suggestBoltChains([base, middle, end, point(2, -0.1, 'anchor')], 1)).toEqual([]);
		expect(suggestBoltChains([base, middle, end, point(1, 0.2)], 1)).toEqual([]);
	});
});
