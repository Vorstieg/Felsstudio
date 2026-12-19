import { expect, it } from 'vitest';
import { traceSpan } from './photo-trace.ts';

const viewport = { baseWidth: 400, baseHeight: 200 };
const placement = { x: 100, y: 0, width: 200, height: 200 };
function image(boundary) {
	const data = new Uint8ClampedArray(200 * 200 * 4);
	for (let y = 0; y < 200; y++)
		for (let x = 0; x < 200; x++) {
			const i = (y * 200 + x) * 4;
			data.fill(y < boundary(x) ? 0 : 255, i, i + 4);
		}
	return { data, width: 200, height: 200 };
}
it('pins exact endpoints around a curved edge in a letterboxed image', () => {
	const pixels = image((x) => 100 + 12 * Math.sin((Math.PI * (x - 20)) / 160));
	const points = traceSpan(pixels, [0.3, 0.5], [0.7, 0.5], viewport, placement, 18, 1);
	expect(points[0]).toEqual([0.3, 0.5]);
	expect(points.at(-1)).toEqual([0.7, 0.5]);
	expect(Math.max(...points.map((p) => p[1]))).toBeCloseTo(0.56, 2);
	expect(points.length).toBeLessThan(12);
});
it('leaves blank rock and distant edges unsnapped and respects zoom', () => {
	const run = (y, zoom) =>
		traceSpan(
			image(() => y),
			[0.3, 0.5],
			[0.7, 0.5],
			viewport,
			placement,
			18,
			zoom
		);
	expect(run(0, 1)).toBeNull();
	expect(run(130, 1)).toBeNull();
	expect(run(110, 1)).not.toBeNull();
	expect(run(110, 3)).toBeNull();
});
