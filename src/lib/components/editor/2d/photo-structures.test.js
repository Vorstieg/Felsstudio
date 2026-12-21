import { describe, expect, it } from 'vitest';
import {
	clearCachedPhotoStructures,
	decodeStructureGuide,
	getCachedPhotoStructures,
	setCachedPhotoStructures,
	structureLines,
	traceGuidedSpan
} from './photo-structures.ts';

describe('photo-structures', () => {
	it('maps upright pixel lines to normalized canvas coordinates for contain fit', () => {
		const result = {
			width: 1000,
			height: 500,
			lines: [
				[
					[0, 250],
					[1000, 250]
				]
			]
		};
		const viewport = { baseWidth: 1000, baseHeight: 1000 };
		const lines = structureLines(result, viewport, 'contain');
		expect(lines).toHaveLength(1);
		expect(lines[0][0][0]).toBeCloseTo(0, 4);
		expect(lines[0][0][1]).toBeCloseTo(0.5, 4);
		expect(lines[0][1][0]).toBeCloseTo(1, 4);
		expect(lines[0][1][1]).toBeCloseTo(0.5, 4);
	});

	it('ignores out-of-bounds or degenerate lines', () => {
		const viewport = { baseWidth: 1000, baseHeight: 1000 };
		expect(
			structureLines(
				{
					width: 100,
					height: 100,
					lines: [
						[[10, 10]],
						[
							[-5, 10],
							[50, 50]
						]
					]
				},
				viewport
			)
		).toEqual([]);
	});

	it('decodes base64 ridge guidance and traces along a strong curved ridge', () => {
		const w = 40,
			h = 40;
		const buf = new Uint8Array(w * h);
		// Create a strong arched ridge along y = 10 from x = 5..35, with vertical legs
		for (let y = 10; y <= 30; y++) {
			buf[y * w + 5] = 255;
			buf[y * w + 35] = 255;
		}
		for (let x = 5; x <= 35; x++) buf[10 * w + x] = 255;
		const b64 = Buffer.from(buf).toString('base64');
		const guide = decodeStructureGuide({ width: w, height: h, data: b64 });
		expect(guide).not.toBeNull();

		const viewport = { baseWidth: 400, baseHeight: 400 };
		const rect = { x: 0, y: 0, width: 400, height: 400 };
		const path = traceGuidedSpan(guide, [5 / 39, 30 / 39], [35 / 39, 30 / 39], viewport, rect);
		expect(path.length).toBeGreaterThanOrEqual(3);
		// Path should detour upward onto the ridge at y ~ 10/39 instead of cutting straight across y = 30/39
		const minY = Math.min(...path.map(([, y]) => y));
		expect(minY).toBeLessThan(0.45);
	});

	it('caches and clones proposals per photo source and fit mode', () => {
		clearCachedPhotoStructures();
		const entry = {
			photoSize: { width: 800, height: 600 },
			guide: null,
			proposals: [
				{
					id: 0,
					points: [
						[0.1, 0.2],
						[0.8, 0.7]
					]
				}
			],
			nextId: 1,
			fit: 'contain'
		};
		setCachedPhotoStructures('photo-a', entry);
		const hit = getCachedPhotoStructures('photo-a', 'contain');
		expect(hit?.proposals).toHaveLength(1);
		expect(getCachedPhotoStructures('photo-a', 'cover')).toBeNull();
		// Mutating returned array does not corrupt cache
		hit.proposals[0].points[0][0] = 0.99;
		expect(getCachedPhotoStructures('photo-a', 'contain').proposals[0].points[0][0]).toBe(0.1);
		clearCachedPhotoStructures('photo-a');
		expect(getCachedPhotoStructures('photo-a', 'contain')).toBeNull();
	});
});
