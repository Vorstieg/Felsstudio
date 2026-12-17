import type { FixPoint, Route } from '@vorstieg/fels-types/types';
import type { InteractionId, InteractionPoint } from '$lib/state/topo-2d-editor-interactions.ts';

const ROUTE_ANCHOR_TYPES = new Set(['belay', 'abseil', 'abseil-left', 'abseil-right']);

type CanvasSize = { baseWidth: number; baseHeight: number };
type SnapOptions = {
	enabled?: boolean;
	snapToVertices?: boolean;
	routes?: readonly Route[];
	excludeRouteId?: InteractionId | null;
	thresholdPx?: number;
	canvasSize?: CanvasSize;
};
export type RouteSnapResult = {
	point: InteractionPoint;
	anchorId: InteractionId | null;
	snappedKind: 'anchor' | 'vertex' | null;
};

/**
 * Finds the closest placed belay/abseil anchor, or (when enabled) the closest
 * existing route vertex for shared starts / branch points.
 */
export function snapRoutePointWithContext(
	point: InteractionPoint,
	anchors: readonly FixPoint[] = [],
	{
		enabled = false,
		snapToVertices = false,
		routes = [],
		excludeRouteId = null,
		thresholdPx = 18,
		canvasSize
	}: SnapOptions = {}
): RouteSnapResult {
	if (!canvasSize?.baseWidth || !canvasSize?.baseHeight) {
		return { point, anchorId: null, snappedKind: null };
	}

	const thresholdX = thresholdPx / canvasSize.baseWidth;
	const thresholdY = thresholdPx / canvasSize.baseHeight;

	if (enabled) {
		let closest: FixPoint | null = null;
		let closestDistance = Infinity;

		for (const anchor of anchors) {
			if (!ROUTE_ANCHOR_TYPES.has(anchor.type)) continue;
			const position = anchor.position2D;
			if (!position) continue;
			const [x, y] = position;
			if (
				typeof x !== 'number' ||
				typeof y !== 'number' ||
				!Number.isFinite(x) ||
				!Number.isFinite(y)
			)
				continue;
			const distance = Math.hypot((point.x - x) / thresholdX, (point.y - y) / thresholdY);
			if (distance <= 1 && distance < closestDistance) {
				closest = anchor;
				closestDistance = distance;
			}
		}

		if (closest?.position2D) {
			return {
				point: { x: closest.position2D[0], y: closest.position2D[1] },
				anchorId: closest.id,
				snappedKind: 'anchor'
			};
		}
	}

	if (snapToVertices && routes.length > 0) {
		const vertexThresholdX = (thresholdPx * 0.78) / canvasSize.baseWidth;
		const vertexThresholdY = (thresholdPx * 0.78) / canvasSize.baseHeight;
		let closestVertex: InteractionPoint | null = null;
		let closestDist = Infinity;

		const inspectPoints = (pts?: readonly [number, number][]) => {
			if (!Array.isArray(pts)) return;
			for (const [x, y] of pts) {
				if (
					typeof x !== 'number' ||
					typeof y !== 'number' ||
					!Number.isFinite(x) ||
					!Number.isFinite(y)
				)
					continue;
				const distance = Math.hypot(
					(point.x - x) / vertexThresholdX,
					(point.y - y) / vertexThresholdY
				);
				if (distance <= 1 && distance < closestDist) {
					closestDist = distance;
					closestVertex = { x, y };
				}
			}
		};

		for (const route of routes) {
			if (excludeRouteId != null && String(route.id) === String(excludeRouteId)) continue;
			inspectPoints(route.points2D);
			for (const pitch of route.pitches || []) inspectPoints(pitch.points2D);
			for (const variant of route.variants || []) inspectPoints(variant.points2D);
		}

		if (closestVertex) {
			return { point: closestVertex, anchorId: null, snappedKind: 'vertex' };
		}
	}

	return { point, anchorId: null, snappedKind: null };
}

/** Finds the closest placed belay or abseil anchor within the route snapping radius. */
export function snapRoutePointToAnchor(
	point: InteractionPoint,
	anchors: readonly FixPoint[] = [],
	options: SnapOptions = {}
): { point: InteractionPoint; anchorId: InteractionId | null } {
	const result = snapRoutePointWithContext(point, anchors, options);
	return { point: result.point, anchorId: result.anchorId };
}

/** Adds a fixed-point reference once. */
export function referenceFixpoint(route: Route, fixPointId: InteractionId | null): void {
	if (fixPointId == null) return;
	const fixPoints = route.fixPoints || [];
	if (!fixPoints.includes(fixPointId)) route.fixPoints = [...fixPoints, fixPointId];
}
