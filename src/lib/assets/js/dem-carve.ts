import type { AddProtocolAction } from 'maplibre-gl';
import * as THREE from 'three';

const EARTH_CIRCUMFERENCE = 40075016.68557849;
const CARVED_DEM_PREFIX = 'carved-dem://';
const MIN_CARVE_ZOOM = 13;
const MAX_RAW_TILE_CACHE = 48;

export interface TerrainCarveGrid {
	cols: number;
	rows: number;
	minX: number;
	maxX: number;
	minZ: number;
	maxZ: number;
	minY: number;
	maxY: number;
	/** Base64-encoded interleaved Uint8 triples [hByte, modeWeightByte, edgeAlphaByte] of length cols * rows * 3. */
	data: string;
}

export interface DemCarveEntry {
	id: string;
	lng: number;
	lat: number;
	altitude: number;
	grid: TerrainCarveGrid | null;
	decodedBytes: Uint8Array | null;
	radiusMeters: number;
}

export interface TileXYZ {
	z: number;
	x: number;
	y: number;
}

const carveRegistry = new Map<string, DemCarveEntry>();

export function encodeBase64Bytes(bytes: Uint8Array): string {
	let bin = '';
	for (let i = 0; i < bytes.length; i++) {
		bin += String.fromCharCode(bytes[i]);
	}
	return btoa(bin);
}

export function decodeBase64Bytes(base64: string): Uint8Array {
	const bin = atob(base64);
	const out = new Uint8Array(bin.length);
	for (let i = 0; i < bin.length; i++) {
		out[i] = bin.charCodeAt(i);
	}
	return out;
}

export function lngLatToMercator(lng: number, lat: number): [number, number] {
	const latRad = (lat * Math.PI) / 180;
	const mercX = (180 + lng) / 360;
	const mercY = (180 - (180 / Math.PI) * Math.log(Math.tan(Math.PI / 4 + latRad / 2))) / 360;
	return [mercX, mercY];
}

export function decodeTerrariumElevation(r: number, g: number, b: number): number {
	return r * 256 + g + b / 256 - 32768;
}

export function encodeTerrariumElevation(elev: number): [number, number, number] {
	const scaled = Math.max(0, Math.min(16777215, Math.round((elev + 32768) * 256)));
	return [(scaled >> 16) & 255, (scaled >> 8) & 255, scaled & 255];
}

export function parseDemTileXYZ(url: string): TileXYZ | null {
	const match = /\/(\d+)\/(\d+)\/(\d+)(?:\.[a-z0-9]+)?(?:\?.*)?$/i.exec(url);
	if (!match) return null;
	return { z: Number(match[1]), x: Number(match[2]), y: Number(match[3]) };
}

function computeGridRadiusMeters(grid: TerrainCarveGrid | null): number {
	if (!grid) return 120;
	return (
		Math.hypot(
			Math.max(Math.abs(grid.minX), Math.abs(grid.maxX)),
			Math.max(Math.abs(grid.minZ), Math.abs(grid.maxZ))
		) + 12
	);
}

export function registerDemCarveTarget(params: {
	id: string;
	lng: number;
	lat: number;
	altitude: number;
	grid: TerrainCarveGrid | null;
}): void {
	const decodedBytes = params.grid ? decodeBase64Bytes(params.grid.data) : null;
	carveRegistry.set(params.id, {
		id: params.id,
		lng: params.lng,
		lat: params.lat,
		altitude: params.altitude,
		grid: params.grid,
		decodedBytes,
		radiusMeters: computeGridRadiusMeters(params.grid)
	});
}

export function unregisterDemCarveTarget(id: string): void {
	carveRegistry.delete(id);
}

export function clearDemCarveRegistry(): void {
	carveRegistry.clear();
}

export function getRegisteredDemCarveEntries(): DemCarveEntry[] {
	return [...carveRegistry.values()];
}

/**
 * Computes the tight bounding box of a Three.js object using only vertices referenced by active
 * triangles (`geometry.index` when indexed), so lasso-cut GLBs with orphaned vertices are not skewed.
 */
export function computeReferencedBoundingBox(root: THREE.Object3D): THREE.Box3 {
	root.updateMatrixWorld(true);
	const box = new THREE.Box3();
	const v = new THREE.Vector3();
	root.traverse((child) => {
		if (!(child instanceof THREE.Mesh) || !child.geometry?.attributes.position) return;
		const pos = child.geometry.attributes.position;
		const index = child.geometry.index;
		if (index) {
			for (let i = 0; i < index.count; i++) {
				v.fromBufferAttribute(pos, index.getX(i)).applyMatrix4(child.matrixWorld);
				if (Number.isFinite(v.x) && Number.isFinite(v.y) && Number.isFinite(v.z)) {
					box.expandByPoint(v);
				}
			}
		} else {
			for (let i = 0; i < pos.count; i++) {
				v.fromBufferAttribute(pos, i).applyMatrix4(child.matrixWorld);
				if (Number.isFinite(v.x) && Number.isFinite(v.y) && Number.isFinite(v.z)) {
					box.expandByPoint(v);
				}
			}
		}
	});
	return box;
}

export interface RockSeamUniforms {
	uRockSeamTex: { value: THREE.DataTexture };
	uRockSeamBounds: { value: THREE.Vector4 };
	uRockYRange: { value: THREE.Vector2 };
}

const CARVE_GRID_SIZE = 64;
const CARVE_PAD_METERS = 12;
const CARVE_FLOOR_DROP = 0.8;

/**
 * Compute 2D Euclidean distance (in meters) from a boolean mask via 2-pass chamfer transform.
 * Matches Felslager's `tiles-3d.js` distance field so preview carving and seam alpha match production.
 */
function computeDistanceFieldMeters(
	mask: Uint8Array,
	cols: number,
	rows: number,
	cellW: number,
	cellH: number,
	targetValue: number
): Float32Array {
	const size = cols * rows;
	const dist = new Float32Array(size);
	const INF = 1e9;
	for (let i = 0; i < size; i++) {
		dist[i] = mask[i] === targetValue ? 0 : INF;
	}
	const diag = Math.hypot(cellW, cellH);

	for (let r = 0; r < rows; r++) {
		for (let c = 0; c < cols; c++) {
			const idx = r * cols + c;
			let d = dist[idx];
			if (c > 0) d = Math.min(d, dist[idx - 1] + cellW);
			if (r > 0) d = Math.min(d, dist[idx - cols] + cellH);
			if (r > 0 && c > 0) d = Math.min(d, dist[idx - cols - 1] + diag);
			if (r > 0 && c + 1 < cols) d = Math.min(d, dist[idx - cols + 1] + diag);
			dist[idx] = d;
		}
	}
	for (let r = rows - 1; r >= 0; r--) {
		for (let c = cols - 1; c >= 0; c--) {
			const idx = r * cols + c;
			let d = dist[idx];
			if (c + 1 < cols) d = Math.min(d, dist[idx + 1] + cellW);
			if (r + 1 < rows) d = Math.min(d, dist[idx + cols] + cellH);
			if (r + 1 < rows && c + 1 < cols) d = Math.min(d, dist[idx + cols + 1] + diag);
			if (r + 1 < rows && c > 0) d = Math.min(d, dist[idx + cols - 1] + diag);
			dist[idx] = d;
		}
	}
	return dist;
}

/**
 * Builds a TerrainCarveGrid directly from a transformed Three.js 3D object (in local meter space:
 * +X = East, +Y = Up, +Z = South) using the same 64x64 grid, morphological closing, floor diffusion,
 * and inner edge-alpha feathering as Felslager's `tiles-3d.js` so the editor preview matches Felsverzeichnis.
 */
export function buildTerrainCarveGridFromObject(
	root: THREE.Object3D,
	{
		gridSize = CARVE_GRID_SIZE,
		padMeters = CARVE_PAD_METERS,
		floorDropMeters = CARVE_FLOOR_DROP
	}: {
		gridSize?: number;
		padMeters?: number;
		floorDropMeters?: number;
	} = {}
): TerrainCarveGrid | null {
	root.updateMatrixWorld(true);
	const invParent = root.parent
		? new THREE.Matrix4().copy(root.parent.matrixWorld).invert()
		: new THREE.Matrix4();
	const relMatrix = new THREE.Matrix4();
	const v = new THREE.Vector3();

	let minX = Infinity;
	let maxX = -Infinity;
	let minY = Infinity;
	let maxY = -Infinity;
	let minZ = Infinity;
	let maxZ = -Infinity;

	const positions: number[] = [];
	const pushVertex = (
		pos: THREE.BufferAttribute | THREE.InterleavedBufferAttribute,
		idx: number,
		mat: THREE.Matrix4
	) => {
		v.fromBufferAttribute(pos, idx).applyMatrix4(mat);
		if (!Number.isFinite(v.x) || !Number.isFinite(v.y) || !Number.isFinite(v.z)) return;
		if (v.x < minX) minX = v.x;
		if (v.x > maxX) maxX = v.x;
		if (v.y < minY) minY = v.y;
		if (v.y > maxY) maxY = v.y;
		if (v.z < minZ) minZ = v.z;
		if (v.z > maxZ) maxZ = v.z;
		positions.push(v.x, v.y, v.z);
	};

	root.traverse((child) => {
		if (!(child instanceof THREE.Mesh) || !child.geometry?.attributes.position) return;
		const pos = child.geometry.attributes.position;
		const index = child.geometry.index;
		relMatrix.multiplyMatrices(invParent, child.matrixWorld);
		const mat = relMatrix.clone();
		if (index) {
			const seen = new Uint8Array(pos.count);
			for (let i = 0; i < index.count; i++) {
				const vi = index.getX(i);
				if (seen[vi]) continue;
				seen[vi] = 1;
				pushVertex(pos, vi, mat);
			}
		} else {
			for (let i = 0; i < pos.count; i++) {
				pushVertex(pos, i, mat);
			}
		}
	});

	if (positions.length === 0 || !Number.isFinite(minX)) return null;

	const cols = gridSize;
	const rows = gridSize;
	const size = cols * rows;

	const round3 = (n: number) => Math.round(n * 1000) / 1000;
	const padMinX = round3(minX - padMeters);
	const padMaxX = round3(maxX + padMeters);
	const padMinZ = round3(minZ - padMeters);
	const padMaxZ = round3(maxZ + padMeters);
	const gridMinY = round3(minY - floorDropMeters);
	const gridMaxY = round3(maxY);

	const spanX = Math.max(1e-3, padMaxX - padMinX);
	const spanZ = Math.max(1e-3, padMaxZ - padMinZ);
	const spanY = Math.max(1e-3, gridMaxY - gridMinY);
	const cellW = spanX / cols;
	const cellH = spanZ / rows;

	const rawFloor = new Float32Array(size).fill(Infinity);
	const rawOccupied = new Uint8Array(size);

	for (let i = 0; i < positions.length; i += 3) {
		const vx = positions[i];
		const vy = positions[i + 1];
		const vz = positions[i + 2];
		const c = Math.max(0, Math.min(cols - 1, Math.floor(((vx - padMinX) / spanX) * cols)));
		const r = Math.max(0, Math.min(rows - 1, Math.floor(((vz - padMinZ) / spanZ) * rows)));
		const idx = r * cols + c;
		rawOccupied[idx] = 1;
		if (vy < rawFloor[idx]) rawFloor[idx] = vy;
	}

	// Morphological 1-cell closing so tiny gaps inside the rock footprint are filled
	const dilated = new Uint8Array(size);
	for (let r = 0; r < rows; r++) {
		for (let c = 0; c < cols; c++) {
			const idx = r * cols + c;
			if (rawOccupied[idx]) {
				dilated[idx] = 1;
				continue;
			}
			let hit = 0;
			for (let dr = -1; dr <= 1 && !hit; dr++) {
				const nr = r + dr;
				if (nr < 0 || nr >= rows) continue;
				for (let dc = -1; dc <= 1; dc++) {
					const nc = c + dc;
					if (nc < 0 || nc >= cols) continue;
					if (rawOccupied[nr * cols + nc]) {
						hit = 1;
						break;
					}
				}
			}
			dilated[idx] = hit;
		}
	}
	const occupied = new Uint8Array(size);
	for (let r = 0; r < rows; r++) {
		for (let c = 0; c < cols; c++) {
			const idx = r * cols + c;
			if (rawOccupied[idx]) {
				occupied[idx] = 1;
				continue;
			}
			let allNeighbors = 1;
			for (let dr = -1; dr <= 1 && allNeighbors; dr++) {
				const nr = r + dr;
				if (nr < 0 || nr >= rows) {
					allNeighbors = 0;
					break;
				}
				for (let dc = -1; dc <= 1; dc++) {
					const nc = c + dc;
					if (nc < 0 || nc >= cols || !dilated[nr * cols + nc]) {
						allNeighbors = 0;
						break;
					}
				}
			}
			occupied[idx] = allNeighbors;
		}
	}

	// Initialize floor height grid and diffuse outward into unoccupied skirt cells
	const floorY = new Float32Array(size);
	const known = new Uint8Array(size);
	for (let i = 0; i < size; i++) {
		if (Number.isFinite(rawFloor[i])) {
			floorY[i] = Math.max(gridMinY, rawFloor[i] - 0.35);
			known[i] = 1;
		} else {
			floorY[i] = gridMinY;
		}
	}

	const nextFloor = new Float32Array(size);
	const nextKnown = new Uint8Array(size);
	const maxIters = Math.max(cols, rows);
	for (let iter = 0; iter < maxIters; iter++) {
		let changed = false;
		nextFloor.set(floorY);
		nextKnown.set(known);
		for (let r = 0; r < rows; r++) {
			for (let c = 0; c < cols; c++) {
				const idx = r * cols + c;
				if (known[idx]) continue;
				let sum = 0;
				let count = 0;
				if (c > 0 && known[idx - 1]) {
					sum += floorY[idx - 1];
					count++;
				}
				if (c + 1 < cols && known[idx + 1]) {
					sum += floorY[idx + 1];
					count++;
				}
				if (r > 0 && known[idx - cols]) {
					sum += floorY[idx - cols];
					count++;
				}
				if (r + 1 < rows && known[idx + cols]) {
					sum += floorY[idx + cols];
					count++;
				}
				if (count > 0) {
					nextFloor[idx] = sum / count;
					nextKnown[idx] = 1;
					changed = true;
				}
			}
		}
		floorY.set(nextFloor);
		known.set(nextKnown);
		if (!changed) break;
	}

	// Light 3-pass smoothing on outer skirt cells
	for (let pass = 0; pass < 3; pass++) {
		nextFloor.set(floorY);
		for (let r = 1; r < rows - 1; r++) {
			for (let c = 1; c < cols - 1; c++) {
				const idx = r * cols + c;
				if (rawOccupied[idx]) continue;
				nextFloor[idx] =
					(floorY[idx] * 2 +
						floorY[idx - 1] +
						floorY[idx + 1] +
						floorY[idx - cols] +
						floorY[idx + cols]) /
					6;
			}
		}
		floorY.set(nextFloor);
	}

	const distOutside = computeDistanceFieldMeters(occupied, cols, rows, cellW, cellH, 1);
	const distInside = computeDistanceFieldMeters(occupied, cols, rows, cellW, cellH, 0);

	const bytes = new Uint8Array(size * 3);
	const featherMeters = Math.max(2.0, Math.min(4.0, Math.min(cellW, cellH) * 2.5));
	for (let i = 0; i < size; i++) {
		const hNorm = Math.max(0, Math.min(1, (floorY[i] - gridMinY) / spanY));
		const hByte = Math.round(hNorm * 255);

		let modeByte = 128;
		let edgeAlphaByte = 0;
		if (occupied[i]) {
			const innerBlend = Math.min(1, distInside[i] / featherMeters);
			const conformStrength = 0.35 + 0.65 * innerBlend;
			modeByte = Math.max(0, Math.min(127, Math.round(128 - conformStrength * 128)));
			edgeAlphaByte = Math.max(0, Math.min(255, Math.round(innerBlend * 255)));
		} else if (distOutside[i] < padMeters) {
			const t = 1 - distOutside[i] / padMeters;
			const raiseStrength = t * t;
			modeByte = Math.max(128, Math.min(255, Math.round(128 + raiseStrength * 124)));
			edgeAlphaByte = 0;
		}

		bytes[i * 3] = hByte;
		bytes[i * 3 + 1] = modeByte;
		bytes[i * 3 + 2] = edgeAlphaByte;
	}

	return {
		cols,
		rows,
		minX: padMinX,
		maxX: padMaxX,
		minZ: padMinZ,
		maxZ: padMaxZ,
		minY: gridMinY,
		maxY: gridMaxY,
		data: encodeBase64Bytes(bytes)
	};
}

function createRockSeamTexture(grid: TerrainCarveGrid): THREE.DataTexture {
	const bytes = decodeBase64Bytes(grid.data);
	const pixelCount = grid.cols * grid.rows;
	const texData = new Uint8Array(pixelCount * 4);
	for (let i = 0; i < pixelCount; i++) {
		texData[i * 4] = bytes[i * 3];
		texData[i * 4 + 1] = bytes[i * 3 + 2];
		texData[i * 4 + 3] = 255;
	}
	const tex = new THREE.DataTexture(texData, grid.cols, grid.rows, THREE.RGBAFormat);
	tex.magFilter = THREE.LinearFilter;
	tex.minFilter = THREE.LinearFilter;
	tex.wrapS = THREE.ClampToEdgeWrapping;
	tex.wrapT = THREE.ClampToEdgeWrapping;
	tex.generateMipmaps = false;
	tex.needsUpdate = true;
	return tex;
}

export function buildRockSeamUniforms(grid: TerrainCarveGrid): RockSeamUniforms {
	return {
		uRockSeamTex: { value: createRockSeamTexture(grid) },
		uRockSeamBounds: {
			value: new THREE.Vector4(
				grid.minX,
				grid.minZ,
				1 / Math.max(1e-3, grid.maxX - grid.minX),
				1 / Math.max(1e-3, grid.maxZ - grid.minZ)
			)
		},
		uRockYRange: { value: new THREE.Vector2(grid.minY, grid.maxY) }
	};
}

export function updateRockSeamUniforms(uniforms: RockSeamUniforms, grid: TerrainCarveGrid): void {
	const prevTex = uniforms.uRockSeamTex.value;
	uniforms.uRockSeamTex.value = createRockSeamTexture(grid);
	prevTex.dispose();
	uniforms.uRockSeamBounds.value.set(
		grid.minX,
		grid.minZ,
		1 / Math.max(1e-3, grid.maxX - grid.minX),
		1 / Math.max(1e-3, grid.maxZ - grid.minZ)
	);
	uniforms.uRockYRange.value.set(grid.minY, grid.maxY);
}

export function applyGroundSeamBlendShader(
	mat: THREE.MeshStandardMaterial,
	uniforms: RockSeamUniforms
): void {
	mat.transparent = true;
	mat.depthWrite = true;
	mat.onBeforeCompile = (shader) => {
		shader.uniforms.uRockSeamTex = uniforms.uRockSeamTex;
		shader.uniforms.uRockSeamBounds = uniforms.uRockSeamBounds;
		shader.uniforms.uRockYRange = uniforms.uRockYRange;
		shader.vertexShader = shader.vertexShader
			.replace('#include <common>', '#include <common>\nvarying vec3 vRockLocalPos;')
			.replace(
				'#include <begin_vertex>',
				'#include <begin_vertex>\nvRockLocalPos = (modelMatrix * vec4(transformed, 1.0)).xyz;'
			);
		shader.fragmentShader = shader.fragmentShader
			.replace(
				'#include <common>',
				`#include <common>
varying vec3 vRockLocalPos;
uniform sampler2D uRockSeamTex;
uniform vec4 uRockSeamBounds;
uniform vec2 uRockYRange;`
			)
			.replace(
				'#include <opaque_fragment>',
				`vec2 seamUv = clamp((vRockLocalPos.xz - uRockSeamBounds.xy) * uRockSeamBounds.zw, 0.0, 1.0);
vec2 seamSample = texture2D(uRockSeamTex, seamUv).rg;
float heightAboveFloor = vRockLocalPos.y - mix(uRockYRange.x, uRockYRange.y, seamSample.r);
float edgeAlpha = mix(seamSample.g, 1.0, smoothstep(3.0, 7.5, heightAboveFloor));
if (edgeAlpha < 0.02) discard;
outgoingLight *= mix(0.84, 1.0, smoothstep(0.0, 2.5, heightAboveFloor));
diffuseColor.a *= edgeAlpha;
#include <opaque_fragment>`
			);
	};
	mat.customProgramCacheKey = () => 'fels-ground-seam-v1';
}

function entryOverlapsTile(entry: DemCarveEntry, tile: TileXYZ): boolean {
	const n = Math.pow(2, tile.z);
	const [originMercX, originMercY] = lngLatToMercator(entry.lng, entry.lat);
	const radiusMerc =
		entry.radiusMeters / (EARTH_CIRCUMFERENCE * Math.cos((entry.lat * Math.PI) / 180));
	return (
		originMercX + radiusMerc >= tile.x / n &&
		originMercX - radiusMerc <= (tile.x + 1) / n &&
		originMercY + radiusMerc >= tile.y / n &&
		originMercY - radiusMerc <= (tile.y + 1) / n
	);
}

export function sampleTerrainCarveGrid(
	grid: TerrainCarveGrid,
	bytes: Uint8Array,
	localX: number,
	localZ: number
): { targetLocalY: number; conformWeight: number; raiseWeight: number } | null {
	if (localX < grid.minX || localX > grid.maxX || localZ < grid.minZ || localZ > grid.maxZ) {
		return null;
	}
	const spanX = grid.maxX - grid.minX;
	const spanZ = grid.maxZ - grid.minZ;
	if (spanX <= 0 || spanZ <= 0) return null;

	const u = ((localX - grid.minX) / spanX) * grid.cols - 0.5;
	const v = ((localZ - grid.minZ) / spanZ) * grid.rows - 0.5;
	const c0 = Math.max(0, Math.min(grid.cols - 1, Math.floor(u)));
	const c1 = Math.max(0, Math.min(grid.cols - 1, c0 + 1));
	const r0 = Math.max(0, Math.min(grid.rows - 1, Math.floor(v)));
	const r1 = Math.max(0, Math.min(grid.rows - 1, r0 + 1));
	const fu = Math.max(0, Math.min(1, u - c0));
	const fv = Math.max(0, Math.min(1, v - r0));

	const corners: readonly [number, number][] = [
		[(r0 * grid.cols + c0) * 3, (1 - fu) * (1 - fv)],
		[(r0 * grid.cols + c1) * 3, fu * (1 - fv)],
		[(r1 * grid.cols + c0) * 3, (1 - fu) * fv],
		[(r1 * grid.cols + c1) * 3, fu * fv]
	];

	let conformWeight = 0;
	let raiseWeight = 0;
	let activeWeightSum = 0;
	let hWeightedSum = 0;

	for (const [idx, f] of corners) {
		const modeByte = bytes[idx + 1];
		if (modeByte === 128) continue;
		const hNorm = bytes[idx] / 255;
		if (modeByte < 128) {
			const w = ((128 - modeByte) / 128) * f;
			conformWeight += w;
			activeWeightSum += w;
			hWeightedSum += w * hNorm;
		} else {
			const w = ((modeByte - 128) / 127) * f;
			raiseWeight += w;
			activeWeightSum += w;
			hWeightedSum += w * hNorm;
		}
	}

	if (activeWeightSum <= 1e-4) return null;
	const targetLocalY = grid.minY + (hWeightedSum / activeWeightSum) * (grid.maxY - grid.minY);
	return { targetLocalY, conformWeight, raiseWeight };
}

export function carveTerrariumRgbaBuffer(
	rgba: Uint8ClampedArray,
	width: number,
	height: number,
	tile: TileXYZ,
	entries: DemCarveEntry[]
): boolean {
	const n = Math.pow(2, tile.z);
	const tileMinMercX = tile.x / n;
	const tileMinMercY = tile.y / n;
	const mercStepX = 1 / (n * width);
	const mercStepY = 1 / (n * height);
	let modified = false;

	for (const entry of entries) {
		const { grid, decodedBytes } = entry;
		if (!grid || !decodedBytes) continue;

		const [originMercX, originMercY] = lngLatToMercator(entry.lng, entry.lat);
		const invMeterScale = EARTH_CIRCUMFERENCE * Math.cos((entry.lat * Math.PI) / 180);
		const radiusMerc = entry.radiusMeters / invMeterScale;

		const pxMin = Math.max(0, Math.floor((originMercX - radiusMerc - tileMinMercX) / mercStepX));
		const pxMax = Math.min(
			width - 1,
			Math.ceil((originMercX + radiusMerc - tileMinMercX) / mercStepX)
		);
		const pyMin = Math.max(0, Math.floor((originMercY - radiusMerc - tileMinMercY) / mercStepY));
		const pyMax = Math.min(
			height - 1,
			Math.ceil((originMercY + radiusMerc - tileMinMercY) / mercStepY)
		);
		if (pxMin > pxMax || pyMin > pyMax) continue;

		for (let py = pyMin; py <= pyMax; py++) {
			const localZ = (tileMinMercY + (py + 0.5) * mercStepY - originMercY) * invMeterScale;
			const rowOffset = py * width;
			for (let px = pxMin; px <= pxMax; px++) {
				const localX = (tileMinMercX + (px + 0.5) * mercStepX - originMercX) * invMeterScale;
				const sample = sampleTerrainCarveGrid(grid, decodedBytes, localX, localZ);
				if (!sample) continue;

				const idx = (rowOffset + px) * 4;
				const origElev = decodeTerrariumElevation(rgba[idx], rgba[idx + 1], rgba[idx + 2]);
				const targetElev = entry.altitude + sample.targetLocalY;

				let finalElev = origElev;
				if (targetElev < origElev) {
					if (sample.conformWeight <= 1e-4) continue;
					finalElev = origElev + (targetElev - origElev) * Math.min(1, sample.conformWeight);
				} else if (targetElev > origElev) {
					const upWeight = Math.min(1, sample.conformWeight + sample.raiseWeight);
					if (upWeight <= 1e-4) continue;
					const maxLift = 6.5;
					finalElev = origElev + maxLift * Math.tanh((targetElev - origElev) / maxLift) * upWeight;
				} else {
					continue;
				}

				const [r, g, b] = encodeTerrariumElevation(finalElev);
				rgba[idx] = r;
				rgba[idx + 1] = g;
				rgba[idx + 2] = b;
				modified = true;
			}
		}
	}

	return modified;
}

async function decodeBufferToImageData(buffer: ArrayBuffer): Promise<ImageData | null> {
	if (typeof createImageBitmap !== 'function') return null;
	const bitmap = await createImageBitmap(new Blob([buffer]), { colorSpaceConversion: 'none' });
	try {
		const canvas =
			typeof OffscreenCanvas !== 'undefined'
				? new OffscreenCanvas(bitmap.width, bitmap.height)
				: typeof document !== 'undefined'
					? Object.assign(document.createElement('canvas'), {
							width: bitmap.width,
							height: bitmap.height
						})
					: null;
		const ctx = canvas?.getContext('2d', { willReadFrequently: true }) as
			CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;
		if (!ctx) return null;
		ctx.drawImage(bitmap, 0, 0);
		return ctx.getImageData(0, 0, bitmap.width, bitmap.height);
	} finally {
		bitmap.close?.();
	}
}

export function createCarvedDemProtocol(fetchFn: typeof fetch = fetch): AddProtocolAction {
	const rawTileCache = new Map<string, ArrayBuffer>();

	function cacheRawTile(url: string, buffer: ArrayBuffer) {
		rawTileCache.delete(url);
		rawTileCache.set(url, buffer);
		if (rawTileCache.size > MAX_RAW_TILE_CACHE) {
			const oldest = rawTileCache.keys().next().value;
			if (oldest) rawTileCache.delete(oldest);
		}
	}

	return async (params, abortController) => {
		const realUrl = params.url.startsWith(CARVED_DEM_PREFIX)
			? params.url.slice(CARVED_DEM_PREFIX.length)
			: params.url;
		const tile = parseDemTileXYZ(realUrl);
		const overlapping =
			tile && tile.z >= MIN_CARVE_ZOOM
				? [...carveRegistry.values()].filter((entry) => entryOverlapsTile(entry, tile))
				: [];

		const fetchRawTile = async (): Promise<ArrayBuffer | null> => {
			const cached = rawTileCache.get(realUrl);
			if (cached) return cached.slice(0);
			const resp = await fetchFn(realUrl, { signal: abortController?.signal });
			if (!resp.ok) {
				if (resp.status === 204 || resp.status === 404) return null;
				throw new Error(`Failed to fetch DEM tile ${realUrl}: ${resp.status}`);
			}
			const buffer = await resp.arrayBuffer();
			cacheRawTile(realUrl, buffer.slice(0));
			return buffer;
		};

		const rawBuffer = await fetchRawTile();
		if (!rawBuffer) return { data: new ArrayBuffer(0) };

		const activeEntries = overlapping.filter((entry) => entry.grid && entry.decodedBytes);
		if (activeEntries.length === 0 || !tile) return { data: rawBuffer };

		const imageData = await decodeBufferToImageData(rawBuffer);
		if (!imageData) return { data: rawBuffer };

		if (
			!carveTerrariumRgbaBuffer(
				imageData.data,
				imageData.width,
				imageData.height,
				tile,
				activeEntries
			)
		) {
			return { data: rawBuffer };
		}

		return {
			data: await createImageBitmap(imageData, { colorSpaceConversion: 'none' })
		};
	};
}
