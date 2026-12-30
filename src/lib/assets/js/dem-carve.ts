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

/**
 * Builds a TerrainCarveGrid directly from a transformed Three.js 3D object (in local meter space:
 * +X = East, +Y = Up, +Z = South) so live GLBs carve the MapLibre 3D DEM just like published 3D tiles.
 */
export function buildTerrainCarveGridFromObject(
	root: THREE.Object3D,
	{
		maxResolution = 48,
		featherMeters = 4,
		carveMarginMeters = 0.8
	}: {
		maxResolution?: number;
		featherMeters?: number;
		carveMarginMeters?: number;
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
	let vertexCount = 0;

	const meshes: Array<{
		pos: THREE.BufferAttribute | THREE.InterleavedBufferAttribute;
		index: THREE.BufferAttribute | null;
		mat: THREE.Matrix4;
	}> = [];
	const expandVertex = (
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
		vertexCount++;
	};
	root.traverse((child) => {
		if (!(child instanceof THREE.Mesh) || !child.geometry?.attributes.position) return;
		const pos = child.geometry.attributes.position;
		const index = child.geometry.index;
		relMatrix.multiplyMatrices(invParent, child.matrixWorld);
		const mat = relMatrix.clone();
		meshes.push({ pos, index, mat });
		if (index) {
			for (let i = 0; i < index.count; i++) {
				expandVertex(pos, index.getX(i), mat);
			}
		} else {
			for (let i = 0; i < pos.count; i++) {
				expandVertex(pos, i, mat);
			}
		}
	});

	if (vertexCount === 0 || !Number.isFinite(minX)) return null;

	const padMinX = minX - featherMeters;
	const padMaxX = maxX + featherMeters;
	const padMinZ = minZ - featherMeters;
	const padMaxZ = maxZ + featherMeters;
	const spanX = Math.max(0.5, padMaxX - padMinX);
	const spanZ = Math.max(0.5, padMaxZ - padMinZ);
	const maxSpan = Math.max(spanX, spanZ);

	const cols = Math.max(8, Math.min(maxResolution, Math.round((spanX / maxSpan) * maxResolution)));
	const rows = Math.max(8, Math.min(maxResolution, Math.round((spanZ / maxSpan) * maxResolution)));
	const total = cols * rows;

	const cellMinY = new Float32Array(total).fill(Infinity);
	const occupied = new Uint8Array(total);
	const cellW = spanX / cols;
	const cellH = spanZ / rows;

	const stampCell = (c: number, r: number, y: number) => {
		const idx = r * cols + c;
		const targetY = y - carveMarginMeters;
		if (targetY < cellMinY[idx]) cellMinY[idx] = targetY;
		occupied[idx] = 1;
	};

	const a = new THREE.Vector3();
	const b = new THREE.Vector3();
	const p = new THREE.Vector3();

	for (const { pos, index, mat } of meshes) {
		const triCount = index ? Math.floor(index.count / 3) : Math.floor(pos.count / 3);
		for (let t = 0; t < triCount; t++) {
			const i0 = index ? index.getX(t * 3) : t * 3;
			const i1 = index ? index.getX(t * 3 + 1) : t * 3 + 1;
			const i2 = index ? index.getX(t * 3 + 2) : t * 3 + 2;
			a.fromBufferAttribute(pos, i0).applyMatrix4(mat);
			b.fromBufferAttribute(pos, i1).applyMatrix4(mat);
			p.fromBufferAttribute(pos, i2).applyMatrix4(mat);

			// Always stamp triangle vertices so vertical/degenerate XZ triangles still mark their cells
			for (const pt of [a, b, p]) {
				const c = Math.max(0, Math.min(cols - 1, Math.floor(((pt.x - padMinX) / spanX) * cols)));
				const r = Math.max(0, Math.min(rows - 1, Math.floor(((pt.z - padMinZ) / spanZ) * rows)));
				stampCell(c, r, pt.y);
			}

			// Rasterize triangle interior in XZ so large triangles leave no holes
			const denom = (b.z - p.z) * (a.x - p.x) + (p.x - b.x) * (a.z - p.z);
			if (Math.abs(denom) < 1e-6) continue;
			const tMinX = Math.min(a.x, b.x, p.x);
			const tMaxX = Math.max(a.x, b.x, p.x);
			const tMinZ = Math.min(a.z, b.z, p.z);
			const tMaxZ = Math.max(a.z, b.z, p.z);
			const cMin = Math.max(0, Math.floor(((tMinX - padMinX) / spanX) * cols));
			const cMax = Math.min(cols - 1, Math.floor(((tMaxX - padMinX) / spanX) * cols));
			const rMin = Math.max(0, Math.floor(((tMinZ - padMinZ) / spanZ) * rows));
			const rMax = Math.min(rows - 1, Math.floor(((tMaxZ - padMinZ) / spanZ) * rows));
			for (let r = rMin; r <= rMax; r++) {
				const cz = padMinZ + (r + 0.5) * cellH;
				for (let c = cMin; c <= cMax; c++) {
					const cx = padMinX + (c + 0.5) * cellW;
					const w0 = ((b.z - p.z) * (cx - p.x) + (p.x - b.x) * (cz - p.z)) / denom;
					const w1 = ((p.z - a.z) * (cx - p.x) + (a.x - p.x) * (cz - p.z)) / denom;
					const w2 = 1 - w0 - w1;
					if (w0 >= -1e-4 && w1 >= -1e-4 && w2 >= -1e-4) {
						stampCell(c, r, w0 * a.y + w1 * b.y + w2 * p.y);
					}
				}
			}
		}
	}

	// Flood-fill from the grid border to separate true exterior apron from interior scan holes.
	const exterior = new Uint8Array(total);
	const extQueue = new Int32Array(total);
	let extHead = 0;
	let extTail = 0;
	const markExterior = (c: number, r: number) => {
		const idx = r * cols + c;
		if (occupied[idx] || exterior[idx]) return;
		exterior[idx] = 1;
		extQueue[extTail++] = idx;
	};
	for (let c = 0; c < cols; c++) {
		markExterior(c, 0);
		markExterior(c, rows - 1);
	}
	for (let r = 1; r < rows - 1; r++) {
		markExterior(0, r);
		markExterior(cols - 1, r);
	}
	while (extHead < extTail) {
		const idx = extQueue[extHead++];
		const r = Math.floor(idx / cols);
		const c = idx - r * cols;
		if (c > 0) markExterior(c - 1, r);
		if (c < cols - 1) markExterior(c + 1, r);
		if (r > 0) markExterior(c, r - 1);
		if (r < rows - 1) markExterior(c, r + 1);
	}

	// Propagate height & compute cell distance to footprint (also fills interior holes with nearest rock floor).
	const cellSize = Math.min(spanX / cols, spanZ / rows);
	const featherCells = Math.max(1, Math.ceil(featherMeters / Math.max(cellSize, 0.25)));
	const distField = new Float32Array(total).fill(Infinity);
	const resolvedY = new Float32Array(cellMinY);
	const queue = new Int32Array(total);
	let head = 0;
	let tail = 0;

	for (let i = 0; i < total; i++) {
		if (occupied[i]) {
			distField[i] = 0;
			queue[tail++] = i;
		}
	}

	const dirs = [
		[-1, 0, 1],
		[1, 0, 1],
		[0, -1, 1],
		[0, 1, 1],
		[-1, -1, Math.SQRT2],
		[1, -1, Math.SQRT2],
		[-1, 1, Math.SQRT2],
		[1, 1, Math.SQRT2]
	] as const;

	while (head < tail) {
		const idx = queue[head++];
		const curDist = distField[idx];
		if (exterior[idx] && curDist >= featherCells) continue;
		const r = Math.floor(idx / cols);
		const c = idx - r * cols;
		for (const [dc, dr, step] of dirs) {
			const nc = c + dc;
			const nr = r + dr;
			if (nc < 0 || nc >= cols || nr < 0 || nr >= rows) continue;
			const nIdx = nr * cols + nc;
			const nextDist = curDist + step;
			if (exterior[nIdx] && nextDist > featherCells) continue;
			if (nextDist < distField[nIdx]) {
				distField[nIdx] = nextDist;
				if (!occupied[nIdx]) resolvedY[nIdx] = resolvedY[idx];
				queue[tail++] = nIdx;
			}
		}
	}

	const gridMinY = minY - carveMarginMeters;
	const gridMaxY = Math.max(gridMinY + 0.1, maxY);
	const spanY = gridMaxY - gridMinY;
	const bytes = new Uint8Array(total * 3);

	for (let i = 0; i < total; i++) {
		const base = i * 3;
		const isInterior = !exterior[i];
		const d = distField[i];
		if (
			(!isInterior && (!Number.isFinite(d) || d > featherCells)) ||
			!Number.isFinite(resolvedY[i])
		) {
			bytes[base] = 0;
			bytes[base + 1] = 128; // neutral / untouched
			bytes[base + 2] = 0;
			continue;
		}
		const hNorm = Math.max(0, Math.min(1, (resolvedY[i] - gridMinY) / spanY));
		const weight = isInterior ? 1 : Math.max(0, 1 - d / featherCells);
		bytes[base] = Math.round(hNorm * 255);
		// Interior (occupied + interior scan holes): modeByte = 0 (conform: carves protruding terrain & lifts gaps).
		// Exterior apron: modeByte > 128 (raise-only: lifts terrain up to meet the rock skirt without carving a moat).
		bytes[base + 1] = isInterior ? 0 : Math.max(128, Math.min(255, 128 + Math.round(127 * weight)));
		bytes[base + 2] = Math.round(weight * 255);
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
