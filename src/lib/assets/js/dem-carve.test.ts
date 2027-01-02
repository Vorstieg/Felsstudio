// @vitest-environment node
import { afterEach, describe, expect, it } from 'vitest';
import * as THREE from 'three';
import {
	applyGroundSeamBlendShader,
	buildRockSeamUniforms,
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
	sampleTerrainCarveGrid,
	updateRockSeamUniforms
} from './dem-carve.ts';

afterEach(() => {
	clearDemCarveRegistry();
});

describe('dem-carve', () => {
	it('builds a valid TerrainCarveGrid matching Felslager tiles-3d and lowers protruding DEM pixels', () => {
		const mesh = new THREE.Mesh(new THREE.BoxGeometry(10, 12, 6, 16, 1, 16));
		const pivot = new THREE.Group();
		pivot.add(mesh);

		const grid = buildTerrainCarveGridFromObject(pivot, {
			gridSize: 32,
			padMeters: 12,
			floorDropMeters: 0.8
		});
		expect(grid).not.toBeNull();
		expect(grid!.cols).toBe(32);
		expect(grid!.rows).toBe(32);
		expect(grid!.minY).toBeCloseTo(-6.8, 4);
		expect(grid!.maxY).toBeCloseTo(6, 4);

		const bytes = decodeBase64Bytes(grid!.data);
		expect(bytes.length).toBe(grid!.cols * grid!.rows * 3);

		// Center of the rock footprint should have strong conform weight and targetLocalY ~ -6.35 (rawFloor - 0.35)
		const centerSample = sampleTerrainCarveGrid(grid!, bytes, 0, 0);
		expect(centerSample).not.toBeNull();
		expect(centerSample!.conformWeight).toBeGreaterThan(0.8);
		expect(centerSample!.targetLocalY).toBeCloseTo(-6.35, 1);

		// Far outside the footprint + pad should return null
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
		// Model base is at 400 - 6.35 = 393.65m, well below the original 410m terrain bulge
		expect(carvedElev).toBeLessThan(400);
	});

	it('ignores orphaned unreferenced vertices left behind by lasso-cut indexed meshes', () => {
		const geo = new THREE.BufferGeometry();
		// First 3 vertices form a small 2x2 triangle at y = 0; 4th vertex is an orphaned far-away point at (-500, -100, -500)
		geo.setAttribute(
			'position',
			new THREE.Float32BufferAttribute([0, 0, 0, 2, 0, 0, 0, 0, 2, -500, -100, -500], 3)
		);
		geo.setIndex([0, 1, 2]);
		const mesh = new THREE.Mesh(geo);

		const box = computeReferencedBoundingBox(mesh);
		expect(box.min.x).toBe(0);
		expect(box.min.y).toBe(0);
		expect(box.max.x).toBe(2);

		const grid = buildTerrainCarveGridFromObject(mesh, {
			padMeters: 2,
			floorDropMeters: 0.2
		});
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

		const grid = buildTerrainCarveGridFromObject(pivot, { padMeters: 0, floorDropMeters: 0 });
		expect(grid).not.toBeNull();
		// After -90deg X rotation and 2x scale: X spans [-2, 2], Y spans [-4, 4], Z spans [-20, 20]
		expect(grid!.minX).toBeCloseTo(-2, 3);
		expect(grid!.maxX).toBeCloseTo(2, 3);
		expect(grid!.minY).toBeCloseTo(-4, 3);
		expect(grid!.maxY).toBeCloseTo(4, 3);
		expect(grid!.minZ).toBeCloseTo(-20, 3);
		expect(grid!.maxZ).toBeCloseTo(20, 3);
	});

	it('builds, updates, and applies ground seam blend uniforms matching Felsverzeichnis', () => {
		const mesh = new THREE.Mesh(new THREE.BoxGeometry(10, 8, 10, 12, 1, 12));
		const grid1 = buildTerrainCarveGridFromObject(mesh, { gridSize: 16 })!;
		const uniforms = buildRockSeamUniforms(grid1);
		expect(uniforms.uRockSeamTex.value.image.width).toBe(16);
		expect(uniforms.uRockYRange.value.x).toBeCloseTo(grid1.minY, 4);
		expect(uniforms.uRockYRange.value.y).toBeCloseTo(grid1.maxY, 4);

		const mat = new THREE.MeshStandardMaterial();
		applyGroundSeamBlendShader(mat, uniforms);
		expect(mat.transparent).toBe(true);
		expect(mat.depthWrite).toBe(true);
		expect(mat.customProgramCacheKey()).toBe('fels-ground-seam-v1');

		const shader = {
			uniforms: {} as Record<string, unknown>,
			vertexShader: '#include <common>\n#include <begin_vertex>',
			fragmentShader: '#include <common>\n#include <opaque_fragment>'
		};
		mat.onBeforeCompile(
			shader as unknown as THREE.WebGLProgramParametersWithUniforms,
			{} as THREE.WebGLRenderer
		);
		expect(shader.uniforms.uRockSeamTex).toBe(uniforms.uRockSeamTex);
		expect(shader.vertexShader).toContain('modelMatrix * vec4(transformed, 1.0)');
		expect(shader.fragmentShader).toContain('if (edgeAlpha < 0.02) discard;');

		mesh.scale.set(2, 2, 2);
		const grid2 = buildTerrainCarveGridFromObject(mesh, { gridSize: 16 })!;
		const prevTex = uniforms.uRockSeamTex.value;
		updateRockSeamUniforms(uniforms, grid2);
		expect(uniforms.uRockSeamTex.value).not.toBe(prevTex);
		expect(uniforms.uRockYRange.value.y).toBeCloseTo(grid2.maxY, 4);
		uniforms.uRockSeamTex.value.dispose();
	});
});
