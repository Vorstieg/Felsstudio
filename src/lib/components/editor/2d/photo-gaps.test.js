// @vitest-environment node
import { expect, it } from 'vitest';
import { photoLinks } from './photo-routes.ts';
import { gapCrop, routeGaps, insideGap } from './photo-gaps.ts';

const viewport = { baseWidth: 1000, baseHeight: 500 };
const image = { width: 4000, height: 4000 };
function route(points) {
	return photoLinks(
		points.map((position2D, id) => ({
			position2D,
			id: String(id),
			type: id === points.length - 1 ? 'belay' : 'bolt'
		})),
		viewport
	);
}
const traverse = (xs) => route(xs.map((x) => [x, 0.5]));

it('orders unusually long intervals by relative size and bounds the search', () => {
	const gaps = routeGaps(traverse([0, 0.1, 0.3, 0.4, 0.5, 0.8, 0.9]));
	expect(gaps).toHaveLength(2);
	for (const [i, x] of [0.65, 0.2].entries()) {
		const gap = gaps[i];
		expect(gap.x + gap.width / 2).toBeCloseTo(x);
		expect(gap.y + gap.height / 2).toBeCloseTo(0.5);
		expect(gap.width).toBeLessThan(0.5);
	}
});
it('uses canvas distance across a bend and suppresses gradual perspective changes', () => {
	expect(
		routeGaps(
			route([
				[0, 0.5],
				[0.1, 0.5],
				[0.1, 0.3],
				[0.2, 0.3]
			])
		)
	).toEqual([]);
	expect(routeGaps(traverse([0, 0.4, 0.6, 0.7, 0.75]))).toEqual([]);
	expect(routeGaps(traverse([0, 0.4, 0.5]))).toEqual([]);
	expect(routeGaps(traverse([0, 0, 0.5, 0.5]))).toEqual([]);
});
it('flags end gaps on vertical routes and clears the gap after correction', () => {
	const vertical = (ys) => route(ys.map((y) => [0, y]));
	const gaps = routeGaps(vertical([0.4, 0.3, 0.2, 0]));
	expect(gaps).toHaveLength(1);
	expect(gaps[0]).toMatchObject({ x: 0, y: 0 });
	expect(routeGaps(vertical([0.4, 0.3, 0.2, 0.1, 0]))).toEqual([]);
});
it('intersects letterboxing, covers partial pixels, and rejects empty searches', () => {
	const gap = { x: 0.125, y: 0.1251, width: 0.25, height: 0.25 };
	expect(gapCrop(gap, image, viewport)).toEqual({ x: 0, y: 500, width: 1000, height: 1001 });
	expect(() => gapCrop({ ...gap, width: 0.1 }, image, viewport)).toThrow();
	expect(() => gapCrop({ ...gap, height: 0 }, image, viewport)).toThrow();
});
it('includes the cropped-out margin in the origin under cover fit', () => {
	expect(gapCrop({ x: 0.125, y: 0, width: 0.25, height: 0.25 }, image, viewport, 'cover')).toEqual({
		x: 500,
		y: 1000,
		width: 1000,
		height: 500
	});
});

it('keeps context for inference but excludes endpoint and neighbouring line detections', () => {
	const [gap] = routeGaps(traverse([0.1, 0.2, 0.5, 0.6]));
	expect(insideGap(gap, { x: 0.35, y: 0.52 }, viewport)).toBe(true);
	expect(insideGap(gap, { x: 0.49, y: 0.5 }, viewport)).toBe(false);
	expect(insideGap(gap, { x: 0.35, y: 0.71 }, viewport)).toBe(false);
});
