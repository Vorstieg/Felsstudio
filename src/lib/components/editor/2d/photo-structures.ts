import type { Point2D } from '@vorstieg/fels-types/types';
import type { PhotoStructureGuide, PhotoStructuresResult } from '$lib/api/processing.ts';
import { photoPlacement } from './photo-geometry.ts';

export type DecodedStructureGuide = { width: number; height: number; data: Uint8Array };
export type StructureProposal = { id: number; points: Point2D[] };
export type CachedPhotoStructures = {
	photoSize: { width: number; height: number };
	guide: DecodedStructureGuide | null;
	proposals: StructureProposal[];
	nextId: number;
	fit: 'cover' | 'contain';
};

const MAX_CACHE_ENTRIES = 6;
const structuresCache = new Map<string, CachedPhotoStructures>();

export function getCachedPhotoStructures(
	source: string,
	fit: 'cover' | 'contain' = 'contain'
): CachedPhotoStructures | null {
	const entry = structuresCache.get(source);
	if (!entry || entry.fit !== fit) return null;
	return {
		...entry,
		proposals: entry.proposals.map((p) => ({
			id: p.id,
			points: p.points.map(([x, y]): Point2D => [x, y])
		}))
	};
}

export function setCachedPhotoStructures(source: string, entry: CachedPhotoStructures): void {
	if (structuresCache.has(source)) structuresCache.delete(source);
	structuresCache.set(source, {
		...entry,
		proposals: entry.proposals.map((p) => ({
			id: p.id,
			points: p.points.map(([x, y]): Point2D => [x, y])
		}))
	});
	while (structuresCache.size > MAX_CACHE_ENTRIES) {
		const oldest = structuresCache.keys().next().value;
		if (oldest !== undefined) structuresCache.delete(oldest);
	}
}

export function clearCachedPhotoStructures(source?: string): void {
	if (source === undefined) structuresCache.clear();
	else structuresCache.delete(source);
}

type Viewport = { baseWidth: number; baseHeight: number };
type PlacementRect = { x: number; y: number; width: number; height: number };

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));

export function structureLines(
	result: Pick<PhotoStructuresResult, 'width' | 'height' | 'lines'>,
	viewport: Viewport,
	fit?: 'cover' | 'contain'
): Point2D[][] {
	const { width, height, lines } = result;
	if (!(width > 0 && height > 0) || !Array.isArray(lines)) return [];
	const rect = photoPlacement({ width, height }, viewport, fit);
	const out: Point2D[][] = [];
	for (const line of lines) {
		if (!Array.isArray(line) || line.length < 2) continue;
		const mapped: Point2D[] = [];
		let valid = true;
		for (const pt of line) {
			if (!Array.isArray(pt) || pt.length < 2) {
				valid = false;
				break;
			}
			const [px, py] = pt;
			if (!(px >= 0 && px <= width && py >= 0 && py <= height)) {
				valid = false;
				break;
			}
			mapped.push([
				clamp01((rect.x + (px * rect.width) / width) / viewport.baseWidth),
				clamp01((rect.y + (py * rect.height) / height) / viewport.baseHeight)
			]);
		}
		if (valid && mapped.length >= 2) out.push(mapped);
	}
	return out;
}

export function decodeStructureGuide(guide?: PhotoStructureGuide): DecodedStructureGuide | null {
	if (!guide || !(guide.width > 0 && guide.height > 0) || typeof guide.data !== 'string') {
		return null;
	}
	const binary = atob(guide.data);
	if (binary.length !== guide.width * guide.height) return null;
	const data = new Uint8Array(binary.length);
	for (let i = 0; i < binary.length; i++) data[i] = binary.charCodeAt(i);
	return { width: guide.width, height: guide.height, data };
}

function simplifyDP(pts: Point2D[], eps: number): Point2D[] {
	if (pts.length <= 2) return pts;
	let maxD = 0;
	let idx = 0;
	const [x1, y1] = pts[0];
	const [x2, y2] = pts[pts.length - 1];
	const dx = x2 - x1;
	const dy = y2 - y1;
	const len = Math.hypot(dx, dy) || 1;
	for (let i = 1; i < pts.length - 1; i++) {
		const d = Math.abs(dy * pts[i][0] - dx * pts[i][1] + x2 * y1 - y2 * x1) / len;
		if (d > maxD) {
			maxD = d;
			idx = i;
		}
	}
	if (maxD > eps) {
		const left = simplifyDP(pts.slice(0, idx + 1), eps);
		const right = simplifyDP(pts.slice(idx), eps);
		return left.slice(0, -1).concat(right);
	}
	return [pts[0], pts[pts.length - 1]];
}

const DIRS: readonly [number, number, number][] = [
	[-1, 0, 1],
	[1, 0, 1],
	[0, -1, 1],
	[0, 1, 1],
	[-1, -1, Math.SQRT2],
	[1, -1, Math.SQRT2],
	[-1, 1, Math.SQRT2],
	[1, 1, Math.SQRT2]
];

export function traceGuidedSpan(
	guide: DecodedStructureGuide,
	start: Point2D,
	end: Point2D,
	viewport: Viewport,
	rect: PlacementRect
): Point2D[] {
	const toPhoto = ([cx, cy]: Point2D): Point2D => [
		clamp01((cx * viewport.baseWidth - rect.x) / rect.width),
		clamp01((cy * viewport.baseHeight - rect.y) / rect.height)
	];
	const toCanvas = ([px, py]: Point2D): Point2D => [
		clamp01((rect.x + px * rect.width) / viewport.baseWidth),
		clamp01((rect.y + py * rect.height) / viewport.baseHeight)
	];

	const p0 = toPhoto(start);
	const p1 = toPhoto(end);
	const { width: w, height: h, data: ridge } = guide;
	const sx = Math.max(0, Math.min(w - 1, Math.round(p0[0] * (w - 1))));
	const sy = Math.max(0, Math.min(h - 1, Math.round(p0[1] * (h - 1))));
	const tx = Math.max(0, Math.min(w - 1, Math.round(p1[0] * (w - 1))));
	const ty = Math.max(0, Math.min(h - 1, Math.round(p1[1] * (h - 1))));

	const n = w * h;
	const dist = new Float32Array(n).fill(Infinity);
	const prev = new Int32Array(n).fill(-1);
	const startIdx = sy * w + sx;
	const goalIdx = ty * w + tx;
	dist[startIdx] = 0;

	const heapP = [0];
	const heapN = [startIdx];
	const push = (pr: number, nd: number) => {
		let i = heapP.length;
		heapP.push(pr);
		heapN.push(nd);
		while (i > 0) {
			const p = (i - 1) >> 1;
			if (heapP[p] <= pr) break;
			heapP[i] = heapP[p];
			heapN[i] = heapN[p];
			i = p;
		}
		heapP[i] = pr;
		heapN[i] = nd;
	};
	const pop = () => {
		const top = heapN[0];
		const lastP = heapP.pop()!;
		const lastN = heapN.pop()!;
		if (heapP.length) {
			heapP[0] = lastP;
			heapN[0] = lastN;
			let i = 0;
			const len = heapP.length;
			for (let l = (i << 1) + 1; l < len; l = (i << 1) + 1) {
				const r = l + 1;
				let m = i;
				if (heapP[l] < heapP[m]) m = l;
				if (r < len && heapP[r] < heapP[m]) m = r;
				if (m === i) break;
				[heapP[i], heapP[m]] = [heapP[m], heapP[i]];
				[heapN[i], heapN[m]] = [heapN[m], heapN[i]];
				i = m;
			}
		}
		return top;
	};

	while (heapN.length) {
		const u = pop();
		if (u === goalIdx) break;
		const du = dist[u];
		const ux = u % w;
		const uy = (u / w) | 0;
		for (const [dx, dy, step] of DIRS) {
			const vx = ux + dx;
			const vy = uy + dy;
			if (vx < 0 || vx >= w || vy < 0 || vy >= h) continue;
			const v = vy * w + vx;
			const r = ridge[v] / 255;
			const cost = step * (0.1 + Math.pow(1 - r, 2.2));
			const nd = du + cost;
			if (nd < dist[v]) {
				dist[v] = nd;
				prev[v] = u;
				push(nd + Math.hypot(tx - vx, ty - vy) * 0.1, v);
			}
		}
	}

	const raw: Point2D[] = [];
	for (let cur = goalIdx; cur !== -1; cur = prev[cur]) {
		raw.push(toCanvas([(cur % w) / Math.max(1, w - 1), ((cur / w) | 0) / Math.max(1, h - 1)]));
		if (cur === startIdx) break;
	}
	raw.reverse();
	if (raw.length < 2) return [start, end];
	raw[0] = start;
	raw[raw.length - 1] = end;
	return simplifyDP(raw, 0.008);
}
