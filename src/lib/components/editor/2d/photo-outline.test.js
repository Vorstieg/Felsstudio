import { expect, it } from 'vitest';
import { outlinePoints } from './photo-outline.ts';

const viewport = { baseWidth: 1000, baseHeight: 500 };
const image = {
	width: 400,
	height: 400,
	outline: [
		[0, 0],
		[400, 0],
		[400, 400],
		[0, 400]
	]
};

it('closes the mask in the visible image after letterboxing', () => {
	expect(outlinePoints(image, viewport, 'contain')).toEqual([
		[0.25, 0],
		[0.75, 0],
		[0.75, 1],
		[0.25, 1],
		[0.25, 0]
	]);
});
it('intersects sloped edges at the crop boundary', () => {
	const points = outlinePoints(
		{
			...image,
			outline: [
				[0, 0],
				[400, 400],
				[0, 400]
			]
		},
		viewport,
		'cover'
	);
	expect(points).toContainEqual([0.25, 0]);
	expect(points).toContainEqual([0.75, 1]);
	expect(points.at(-1)).toEqual(points[0]);
});
it('rejects invalid or empty masks', () => {
	for (const outline of [
		[],
		[
			[1, 2],
			[0, 0],
			[NaN, 3]
		],
		[
			[1, 2],
			[0, 0],
			[401, 3]
		]
	]) {
		expect(outlinePoints({ ...image, outline }, viewport)).toEqual([]);
	}
});
