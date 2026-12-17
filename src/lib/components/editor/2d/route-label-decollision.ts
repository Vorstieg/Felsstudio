import type { Pitch, Point2D, Route, Variant } from '@vorstieg/fels-types/types';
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

	let best: { x: number; y: number; distSq: number } | null = null;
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
		if (best) break;
	}

	if (!best) return undefined;
	return [(best.x - anchor[0] * width) / width, (best.y - anchor[1] * height) / height];
}
