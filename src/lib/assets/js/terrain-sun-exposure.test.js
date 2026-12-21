import { describe, expect, it } from 'vitest';
import { mercatorPixel, pixelCoordinate } from './flight-plan-snapshot.ts';
import { analyzeSunExposure, formatSolarHour, solarPosition } from './terrain-sun-exposure.ts';

function buildPlanarSnapshot(lng, lat, slopeEast, slopeNorth, baseZ = 500) {
	const zoom = 14;
	const center = mercatorPixel(lng, lat, zoom);
	const half = 40;
	const firstPixelX = Math.floor(center[0]) - half;
	const firstPixelY = Math.floor(center[1]) - half;
	const width = half * 2 + 1;
	const height = half * 2 + 1;
	const elevations = new Float64Array(width * height);
	const scale = (2 * Math.PI * 6378137) / 360;
	const cosLat = Math.cos((lat * Math.PI) / 180);

	for (let row = 0; row < height; row++) {
		for (let col = 0; col < width; col++) {
			const [pLng, pLat] = pixelCoordinate(firstPixelX + col, firstPixelY + row, zoom);
			const dx = (pLng - lng) * scale * cosLat;
			const dy = (pLat - lat) * scale;
			elevations[row * width + col] = baseZ + slopeEast * dx + slopeNorth * dy;
		}
	}
	return { zoom, firstPixelX, firstPixelY, width, height, origin: [lng, lat], elevations };
}

describe('terrain-sun-exposure', () => {
	it('computes south-facing wall aspect and strong sun hours on a south-facing slope', () => {
		// Terrain rises to the North -> downhill cliff faces South (180°)
		const snap = buildPlanarSnapshot(16.2, 48.0, 0, 0.8, 600);
		const result = analyzeSunExposure(snap, 16.2, 48.0);
		expect(result.wallAzimuth).toBeGreaterThanOrEqual(175);
		expect(result.wallAzimuth).toBeLessThanOrEqual(185);
		expect(result.elevationMeters).toBeCloseTo(600, -1);
		expect(result.seasons.summer.hours).toBeGreaterThan(8);
		expect(result.suggestedTags).toContain('Morgensonne');
		expect(result.suggestedTags).toContain('Abendsonne');
		expect(result.suggestedTags).not.toContain('Schattig');
	});

	it('classifies a steep north-facing wall as Schattig', () => {
		// Terrain rises to the South -> downhill cliff faces North (0°)
		const snap = buildPlanarSnapshot(16.2, 48.0, 0, -1.2, 600);
		const result = analyzeSunExposure(snap, 16.2, 48.0);
		expect(result.wallAzimuth <= 10 || result.wallAzimuth >= 350).toBe(true);
		expect(result.seasons.winter.hours).toBe(0);
		expect(result.suggestedTags).toContain('Schattig');
	});

	it('formats solar hours and computes high midday summer sun at 48°N', () => {
		const noon = solarPosition(48, 172, 12);
		expect(noon.altitudeDeg).toBeGreaterThan(60);
		expect(noon.azimuthDeg).toBeCloseTo(180, 0);
		expect(formatSolarHour(8.5)).toBe('08:30');
		expect(formatSolarHour(null)).toBe('—');
	});
});
