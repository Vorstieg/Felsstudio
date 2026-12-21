import type {
	FixPoint,
	Pitch,
	Point2D,
	Route,
	TextLabel,
	Variant
} from '@vorstieg/fels-types/types';
import { getRouteLabelPosition } from '@vorstieg/topo-renderer';

export type LabelCanvasSize = { baseWidth?: number; baseHeight?: number };
type LabelOwner = Route | Pitch | Variant;

const DEFAULT_BASE_WIDTH = 1000;
const DEFAULT_BASE_HEIGHT = 667;
const DEFAULT_Y_OFFSET_PX = 10;
const MIN_DIST_X_PX = 28;
const MIN_DIST_Y_PX = 24;
const EDGE_MARGIN_NORM = 0.02;

function collectExistingLabelCenters(
	routes: Route[],
	exclude: LabelOwner | null | undefined,
	baseWidth: number,
	baseHeight: number
): Array<[number, number]> {
	const centers: Array<[number, number]> = [];
	const pushIfPresent = (item: LabelOwner | null | undefined, kind: string) => {
		if (!item || item === exclude || !item.points2D?.length) return;
		const pos = getRouteLabelPosition(
			{ points2D: item.points2D, kind, labelOffset2D: item.labelOffset2D },
			{ baseWidth, baseHeight }
		);
		centers.push([pos.x, pos.y]);
	};
	for (const route of routes) {
		const isMulti = Array.isArray(route.type)
			? route.type.includes('multi-pitch')
			: route.type === 'multi-pitch';
		if (isMulti && route.pitches?.length) {
			for (const pitch of route.pitches) pushIfPresent(pitch, 'pitch');
		} else {
			pushIfPresent(route, 'route');
		}
		for (const variant of route.variants || []) pushIfPresent(variant, 'variant');
	}
	return centers;
}

function collides(
	x: number,
	y: number,
	existing: Array<[number, number]>,
	minDistX: number,
	minDistY: number
): boolean {
	return existing.some(([ex, ey]) => Math.abs(x - ex) < minDistX && Math.abs(y - ey) < minDistY);
}

/**
 * Computes an initial `labelOffset2D` for a newly drawn route/pitch/variant so its label
 * does not overlap existing labels. Returns `undefined` when the default position is clear,
 * preserving manual `labelOffset2D` values on existing routes.
 */
export function computeDeconflictedLabelOffset(
	anchor: Point2D | null | undefined,
	routes: Route[],
	{
		baseWidth = DEFAULT_BASE_WIDTH,
		baseHeight = DEFAULT_BASE_HEIGHT,
		exclude = null
	}: LabelCanvasSize & { exclude?: LabelOwner | null } = {}
): Point2D | undefined {
	if (!anchor) return undefined;
	const width = baseWidth && baseWidth > 1 ? baseWidth : DEFAULT_BASE_WIDTH;
	const height = baseHeight && baseHeight > 1 ? baseHeight : DEFAULT_BASE_HEIGHT;
	const existing = collectExistingLabelCenters(routes, exclude, width, height);
	if (!existing.length) return undefined;

	const defaultX = anchor[0] * width;
	const defaultY = anchor[1] * height + DEFAULT_Y_OFFSET_PX;
	if (!collides(defaultX, defaultY, existing, MIN_DIST_X_PX, MIN_DIST_Y_PX)) {
		return undefined;
	}

	const minX = EDGE_MARGIN_NORM * width;
	const maxX = (1 - EDGE_MARGIN_NORM) * width;
	const minY = EDGE_MARGIN_NORM * height;
	const maxY = (1 - EDGE_MARGIN_NORM) * height;
	const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));

	let best: { x: number; y: number; distSq: number } | undefined;
	for (let ring = 1; ring <= 8; ring++) {
		const xSteps = [0];
		for (let step = 1; step <= ring; step++) {
			xSteps.push(step * MIN_DIST_X_PX, -step * MIN_DIST_X_PX);
		}
		const ySteps = [0];
		for (let step = 1; step <= Math.min(ring, 4); step++) {
			ySteps.push(step * MIN_DIST_Y_PX, -step * MIN_DIST_Y_PX);
		}
		for (const dy of ySteps) {
			for (const dx of xSteps) {
				if (dx === 0 && dy === 0) continue;
				const cx = clamp(defaultX + dx, minX, maxX);
				const cy = clamp(defaultY + dy, minY, maxY);
				if (collides(cx, cy, existing, MIN_DIST_X_PX, MIN_DIST_Y_PX)) continue;
				const distSq = (cx - defaultX) ** 2 + (cy - defaultY) ** 2 * 1.6;
				if (!best || distSq < best.distSq) {
					best = { x: cx, y: cy, distSq };
				}
			}
		}
		if (best) {
			return [(best.x - anchor[0] * width) / width, (best.y - anchor[1] * height) / height];
		}
	}

	return undefined;
}

type LabelEntry = {
	owner: LabelOwner;
	kind: 'route' | 'pitch' | 'variant';
	points2D: Point2D[];
	anchorX: number;
	anchorY: number;
	defaultX: number;
	defaultY: number;
};

function collectLabelEntries(routes: Route[], baseWidth: number, baseHeight: number): LabelEntry[] {
	const entries: LabelEntry[] = [];
	const push = (owner: LabelOwner, kind: 'route' | 'pitch' | 'variant') => {
		if (!owner.points2D?.length) return;
		const def = getRouteLabelPosition(
			{ points2D: owner.points2D, kind, labelOffset2D: undefined },
			{ baseWidth, baseHeight }
		);
		// Anchor is the point getRouteLabelPosition adds labelOffset2D to:
		// for route/variant it's points2D[0]; for pitch it's the midpoint.
		const withZero = getRouteLabelPosition(
			{ points2D: owner.points2D, kind, labelOffset2D: [0, 0] },
			{ baseWidth, baseHeight }
		);
		entries.push({
			owner,
			kind,
			points2D: owner.points2D,
			anchorX: withZero.x,
			anchorY: withZero.y,
			defaultX: def.x,
			defaultY: def.y
		});
	};
	for (const route of routes) {
		const isMulti = Array.isArray(route.type)
			? route.type.includes('multi-pitch')
			: route.type === 'multi-pitch';
		if (isMulti && route.pitches?.length) {
			for (const pitch of route.pitches) push(pitch, 'pitch');
		} else {
			push(route, 'route');
		}
		for (const variant of route.variants || []) push(variant, 'variant');
	}
	return entries;
}

/** Count how many route/pitch/variant labels currently overlap at least one other label. */
export function countOverlappingRouteLabels(
	routes: Route[],
	{ baseWidth = DEFAULT_BASE_WIDTH, baseHeight = DEFAULT_BASE_HEIGHT }: LabelCanvasSize = {}
): number {
	const width = baseWidth && baseWidth > 1 ? baseWidth : DEFAULT_BASE_WIDTH;
	const height = baseHeight && baseHeight > 1 ? baseHeight : DEFAULT_BASE_HEIGHT;
	const centers = collectExistingLabelCenters(routes, null, width, height);
	let overlapping = 0;
	for (let i = 0; i < centers.length; i++) {
		const [x, y] = centers[i];
		for (let j = 0; j < centers.length; j++) {
			if (i === j) continue;
			if (
				Math.abs(x - centers[j][0]) < MIN_DIST_X_PX &&
				Math.abs(y - centers[j][1]) < MIN_DIST_Y_PX
			) {
				overlapping++;
				break;
			}
		}
	}
	return overlapping;
}

function pointToSegmentDistSq(
	px: number,
	py: number,
	ax: number,
	ay: number,
	bx: number,
	by: number
): number {
	const dx = bx - ax;
	const dy = by - ay;
	const lenSq = dx * dx + dy * dy;
	if (lenSq < 1e-6) return (px - ax) ** 2 + (py - ay) ** 2;
	const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq));
	const projX = ax + t * dx;
	const projY = ay + t * dy;
	return (px - projX) ** 2 + (py - projY) ** 2;
}

/**
 * Automatically arranges route/pitch/variant `labelOffset2D` values across the whole topo
 * to avoid overlapping other labels, fixpoints (bolts/anchors), and neighboring route lines.
 * Mutates the supplied `routes` (and optionally `textLabels`) in place and returns how many
 * labels changed position.
 */
export function layoutAllTopoLabels(
	topo: { routes: Route[]; fixPoints?: FixPoint[]; textLabels?: TextLabel[] },
	{ baseWidth = DEFAULT_BASE_WIDTH, baseHeight = DEFAULT_BASE_HEIGHT }: LabelCanvasSize = {}
): { moved: number } {
	const width = baseWidth && baseWidth > 1 ? baseWidth : DEFAULT_BASE_WIDTH;
	const height = baseHeight && baseHeight > 1 ? baseHeight : DEFAULT_BASE_HEIGHT;
	const entries = collectLabelEntries(topo.routes || [], width, height);
	if (!entries.length && !(topo.textLabels?.length ?? 0)) return { moved: 0 };

	// Place left-to-right, then top-to-bottom for predictable, tidy ordering.
	entries.sort((a, b) => a.anchorX - b.anchorX || a.anchorY - b.anchorY);

	const fixPts: Array<[number, number]> = (topo.fixPoints || [])
		.filter((fp) => Array.isArray(fp.position2D) && fp.position2D.length >= 2)
		.map((fp) => [fp.position2D![0] * width, fp.position2D![1] * height]);

	const segmentsByOwner = new Map<LabelOwner, Array<[number, number, number, number]>>();
	for (const entry of entries) {
		const segs: Array<[number, number, number, number]> = [];
		for (let i = 1; i < entry.points2D.length; i++) {
			segs.push([
				entry.points2D[i - 1][0] * width,
				entry.points2D[i - 1][1] * height,
				entry.points2D[i][0] * width,
				entry.points2D[i][1] * height
			]);
		}
		segmentsByOwner.set(entry.owner, segs);
	}

	const minX = EDGE_MARGIN_NORM * width;
	const maxX = (1 - EDGE_MARGIN_NORM) * width;
	const minY = EDGE_MARGIN_NORM * height;
	const maxY = (1 - EDGE_MARGIN_NORM) * height;
	const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));

	const placed: Array<[number, number]> = [];
	let moved = 0;

	const obstaclePenalty = (cx: number, cy: number, owner: LabelOwner): number => {
		let penalty = 0;
		for (const [fx, fy] of fixPts) {
			const dSq = (cx - fx) ** 2 + (cy - fy) ** 2;
			if (dSq < 18 * 18) penalty += 1600 * (1 - Math.sqrt(dSq) / 18);
		}
		for (const [otherOwner, segs] of segmentsByOwner) {
			if (otherOwner === owner) continue;
			for (const [ax, ay, bx, by] of segs) {
				const dSq = pointToSegmentDistSq(cx, cy, ax, ay, bx, by);
				if (dSq < 14 * 14) {
					penalty += 900 * (1 - Math.sqrt(dSq) / 14);
					break;
				}
			}
		}
		return penalty;
	};

	for (const entry of entries) {
		const prevOffset = entry.owner.labelOffset2D
			? ([entry.owner.labelOffset2D[0], entry.owner.labelOffset2D[1]] as Point2D)
			: undefined;

		let bestX = clamp(entry.defaultX, minX, maxX);
		let bestY = clamp(entry.defaultY, minY, maxY);
		let bestScore = Infinity;

		const tryCandidate = (cx: number, cy: number, isDefault: boolean) => {
			if (collides(cx, cy, placed, MIN_DIST_X_PX, MIN_DIST_Y_PX)) return;
			const distCost = (cx - entry.defaultX) ** 2 + (cy - entry.defaultY) ** 2 * 1.5;
			const score = distCost + obstaclePenalty(cx, cy, entry.owner) - (isDefault ? 1 : 0);
			if (score < bestScore) {
				bestScore = score;
				bestX = cx;
				bestY = cy;
			}
		};

		tryCandidate(clamp(entry.defaultX, minX, maxX), clamp(entry.defaultY, minY, maxY), true);

		for (let ring = 1; ring <= 6; ring++) {
			const xSteps = [0];
			for (let s = 1; s <= ring; s++) xSteps.push(s * MIN_DIST_X_PX, -s * MIN_DIST_X_PX);
			const ySteps = [0];
			for (let s = 1; s <= Math.min(ring, 4); s++)
				ySteps.push(s * MIN_DIST_Y_PX, -s * MIN_DIST_Y_PX);
			for (const dy of ySteps) {
				for (const dx of xSteps) {
					if (dx === 0 && dy === 0) continue;
					tryCandidate(
						clamp(entry.defaultX + dx, minX, maxX),
						clamp(entry.defaultY + dy, minY, maxY),
						false
					);
				}
			}
			if (bestScore < 500) break;
		}

		placed.push([bestX, bestY]);

		const isNearDefault =
			Math.abs(bestX - entry.defaultX) < 1 && Math.abs(bestY - entry.defaultY) < 1;
		const nextOffset: Point2D | undefined = isNearDefault
			? undefined
			: [(bestX - entry.anchorX) / width, (bestY - entry.anchorY) / height];

		const changed =
			(prevOffset === undefined) !== (nextOffset === undefined) ||
			(prevOffset !== undefined &&
				nextOffset !== undefined &&
				(Math.abs(prevOffset[0] - nextOffset[0]) > 1e-4 ||
					Math.abs(prevOffset[1] - nextOffset[1]) > 1e-4));

		if (changed) {
			if (nextOffset) entry.owner.labelOffset2D = nextOffset;
			else delete entry.owner.labelOffset2D;
			moved++;
		}
	}

	// Gently separate any directly overlapping text labels.
	const placedText: Array<[number, number]> = [];
	for (const label of topo.textLabels || []) {
		if (!Array.isArray(label.position2D) || label.position2D.length < 2) continue;
		const lx = clamp(label.position2D[0] * width, minX, maxX);
		let ly = clamp(label.position2D[1] * height, minY, maxY);
		const origX = lx;
		const origY = ly;
		let step = 0;
		while (collides(lx, ly, [...placed, ...placedText], MIN_DIST_X_PX, MIN_DIST_Y_PX) && step < 8) {
			step++;
			ly = clamp(origY + step * MIN_DIST_Y_PX, minY, maxY);
			if (ly === maxY) ly = clamp(origY - step * MIN_DIST_Y_PX, minY, maxY);
		}
		placedText.push([lx, ly]);
		if (Math.abs(lx - origX) > 1 || Math.abs(ly - origY) > 1) {
			label.position2D = [lx / width, ly / height];
			moved++;
		}
	}

	return { moved };
}
