import { describe, expect, it } from 'vitest';
import { countOverlappingRouteLabels, layoutAllTopoLabels } from './route-label-decollision.ts';
import { checkTopoQuality } from './topo-quality-checks.ts';

describe('whole-topo label layout and quality checks', () => {
	it('de-conflicts overlapping route labels and avoids fixpoints', () => {
		const topo = {
			routes: [
				{
					id: 'r1',
					name: 'Left',
					grade: { scale: 'uiaa', value: '6' },
					points2D: [
						[0.5, 0.85],
						[0.48, 0.2]
					]
				},
				{
					id: 'r2',
					name: 'Right',
					grade: { scale: 'uiaa', value: '7' },
					points2D: [
						[0.502, 0.85],
						[0.55, 0.2]
					]
				}
			],
			fixPoints: [{ id: 'fp1', type: 'bolt', position2D: [0.5, 0.86] }],
			textLabels: []
		};

		expect(countOverlappingRouteLabels(topo.routes)).toBe(2);
		const { moved } = layoutAllTopoLabels(topo);
		expect(moved).toBeGreaterThanOrEqual(1);
		expect(countOverlappingRouteLabels(topo.routes)).toBe(0);
	});

	it('reports missing names, grades, anchors, overlapping labels, and out-of-bounds geometry', () => {
		const topo = {
			image2D: null,
			routes: [
				{
					id: 'r1',
					name: '',
					points2D: [
						[0.5, 0.85],
						[0.5, -0.05]
					]
				},
				{
					id: 'r2',
					name: 'Sonnenriss',
					grade: { scale: 'uiaa', value: '6+' },
					points2D: [
						[0.502, 0.85],
						[0.55, 0.2]
					]
				}
			],
			fixPoints: [{ id: 'fp1', type: 'bolt', position2D: [0.5, 0.5] }],
			outlines: []
		};

		const issues = checkTopoQuality(topo);
		const ids = issues.map((i) => i.id);
		expect(ids).toContain('missing-background');
		expect(ids).toContain('unnamed-routes');
		expect(ids).toContain('missing-grades');
		expect(ids).toContain('missing-anchors');
		expect(ids).toContain('overlapping-labels');
		expect(ids).toContain('out-of-bounds');
	});

	it('returns no issues for a clean, well-spaced topo', () => {
		const topo = {
			image2D: 'data:image/jpeg;base64,abc',
			routes: [
				{
					id: 'r1',
					name: 'Directissima',
					grade: { scale: 'uiaa', value: '7-' },
					points2D: [
						[0.3, 0.85],
						[0.32, 0.2]
					]
				},
				{
					id: 'r2',
					name: 'Nordkante',
					grade: { scale: 'uiaa', value: '6+' },
					points2D: [
						[0.7, 0.85],
						[0.68, 0.2]
					]
				}
			],
			fixPoints: [
				{ id: 'a1', type: 'anchor', position2D: [0.32, 0.2] },
				{ id: 'a2', type: 'belay', position2D: [0.68, 0.2] }
			],
			outlines: []
		};
		expect(checkTopoQuality(topo)).toEqual([]);
	});
});
