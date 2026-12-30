// @vitest-environment node
import { afterEach, describe, expect, it } from 'vitest';
import * as THREE from 'three';
import {
	buildTerrainCarveGridFromObject,
	carveTerrariumRgbaBuffer,
	clearDemCarveRegistry,
	computeReferencedBoundingBox,
	decodeBase64Bytes,
	decodeTerrariumElevation,
	encodeTerrariumElevation,
	getRegisteredDemCarveEntries,
	lngLatToMercator,
	registerDemCarveTarget,
	sampleTerrainCarveGrid
} from './dem-carve.ts';

afterEach(() => {
	clearDemCarveRegistry();
});

describe('dem-carve', () => {
	it('builds a valid TerrainCarveGrid from a Three.js mesh and lowers protruding DEM pixels', () => {
		const mesh = new THREE.Mesh(new THREE.BoxGeometry(10, 12, 6));
		const pivot = new THREE.Group();
		pivot.add(mesh);

		const grid = buildTerrainCarveGridFromObject(pivot, {
			maxResolution: 24,
			featherMeters: 4,
			carveMarginMeters: 0.5
		});
		expect(grid).not.toBeNull();
		expect(grid!.minY).toBeCloseTo(-6.5, 4);
		expect(grid!.maxY).toBeCloseTo(6, 4);

		const bytes = decodeBase64Bytes(grid!.data);
		expect(bytes.length).toBe(grid!.cols * grid!.rows * 3);

		// Center of the rock footprint should have full conform weight (~1) and targetLocalY ~ -6.5
		const centerSample = sampleTerrainCarveGrid(grid!, bytes, 0, 0);
		expect(centerSample).not.toBeNull();
		expect(centerSample!.conformWeight).toBeCloseTo(1, 2);
		expect(centerSample!.targetLocalY).toBeCloseTo(-6.5, 1);

		// Far outside the footprint + feather should return null
		expect(sampleTerrainCarveGrid(grid!, bytes, 50, 50)).toBeNull();

		// Now verify carving an actual Terrarium RGBA tile where terrain bulges at 410m over a 400m model
		const lng = 16.0;
		const lat = 48.0;
		const modelAlt = 400;
		registerDemCarveTarget({ id: 'rock-1', lng, lat, altitude: modelAlt, grid });

		const z = 15;
		const n = Math.pow(2, z);
		const [mx, my] = lngLatToMercator(lng, lat);
		const tile = { z, x: Math.floor(mx * n), y: Math.floor(my * n) };

		const width = 64;
		const height = 64;
		const rgba = new Uint8ClampedArray(width * height * 4);
		const [r0, g0, b0] = encodeTerrariumElevation(410);
		for (let i = 0; i < width * height; i++) {
			rgba[i * 4] = r0;
			rgba[i * 4 + 1] = g0;
			rgba[i * 4 + 2] = b0;
			rgba[i * 4 + 3] = 255;
		}

		const modified = carveTerrariumRgbaBuffer(
			rgba,
			width,
			height,
			tile,
			getRegisteredDemCarveEntries()
		);
		expect(modified).toBe(true);

		const px = Math.floor((mx * n - tile.x) * width);
		const py = Math.floor((my * n - tile.y) * height);
		const idx = (py * width + px) * 4;
		const carvedElev = decodeTerrariumElevation(rgba[idx], rgba[idx + 1], rgba[idx + 2]);
		// Model base is at 400 - 6.5 = 393.5m, well below the original 410m terrain bulge
		expect(carvedElev).toBeLessThan(400);
	});

	it('ignores orphaned unreferenced vertices left behind by lasso-cut indexed meshes', () => {
		const geo = new THREE.BufferGeometry();
		// First 3 vertices form a small 2x2 triangle at y = 0; 4th vertex is an orphaned far-away point at (-500, -100, -500)
		geo.setAttribute(
			'position',
			new THREE.Float32BufferAttribute(
				[0, 0, 0, 2, 0, 0, 0, 0, 2, -500, -100, -500],
				3
			)
		);
		geo.setIndex([0, 1, 2]);
		const mesh = new THREE.Mesh(geo);

		const box = computeReferencedBoundingBox(mesh);
		expect(box.min.x).toBe(0);
		expect(box.min.y).toBe(0);
		expect(box.max.x).toBe(2);

		const grid = buildTerrainCarveGridFromObject(mesh, { featherMeters: 2, carveMarginMeters: 0.2 });
		expect(grid).not.toBeNull();
		expect(grid!.minX).toBeCloseTo(-2, 4);
		expect(grid!.maxX).toBeCloseTo(4, 4);
		expect(grid!.minY).toBeCloseTo(-0.2, 4);
		expect(grid!.maxY).toBeGreaterThanOrEqual(0);
	});

	it('respects root pivot rotation (e.g. Z_UP) and scale when building the carve grid', () => {
		// Box is 2m wide (X), 20m deep (Y in Z_UP -> becomes Z after -90deg X rot), 4m tall (Z in Z_UP -> becomes Y)
		const mesh = new THREE.Mesh(new THREE.BoxGeometry(2, 20, 4));
		const pivot = new THREE.Group();
		pivot.add(mesh);
		pivot.rotation.set(-Math.PI / 2, 0, 0);
		pivot.scale.set(2, 2, 2);

		const grid = buildTerrainCarveGridFromObject(pivot, { featherMeters: 0, carveMarginMeters: 0 });
		expect(grid).not.toBeNull();
		// After -90deg X rotation and 2x scale: X spans [-2, 2], Y spans [-4, 4], Z spans [-20, 20]
		expect(grid!.minX).toBeCloseTo(-2, 3);
		expect(grid!.maxX).toBeCloseTo(2, 3);
		expect(grid!.minY).toBeCloseTo(-4, 3);
		expect(grid!.maxY).toBeCloseTo(4, 3);
		expect(grid!.minZ).toBeCloseTo(-20, 3);
		expect(grid!.maxZ).toBeCloseTo(20, 3);
	});
});
