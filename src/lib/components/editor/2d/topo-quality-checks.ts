import type { FixPoint, Point2D, Route } from '@vorstieg/fels-types/types';
import { countOverlappingRouteLabels, type LabelCanvasSize } from './route-label-decollision.ts';

export type TopoQualityInput = {
	image2D?: unknown;
	routes?: Route[];
	outlines?: Array<{ points2D?: Point2D[] }>;
	fixPoints?: FixPoint[];
};

export type TopoQualityIssue = {
	id: string;
	level: 'warning' | 'info';
	messageKey: string;
	messageValues?: Record<string, string | number>;
	routeId?: string | number;
	action?: 'arrange-labels';
};

const DEFAULT_ROUTE_NAMES = new Set(['', 'new route', 'neue route', 'unnamed route']);
const ANCHOR_TYPES = new Set(['anchor', 'belay', 'station', 'ring', 'chain', 'abseil']);

function isMultiPitch(route: Route): boolean {
	return Array.isArray(route.type)
		? route.type.includes('multi-pitch')
		: route.type === 'multi-pitch';
}

function gradePresent(grade: unknown): boolean {
	if (typeof grade === 'string') return grade.trim().length > 0;
	if (grade && typeof grade === 'object' && 'value' in grade) {
		return String((grade as { value?: unknown }).value || '').trim().length > 0;
	}
	return false;
}

function hasGrade(route: Route): boolean {
	if (gradePresent(route.grade)) return true;
	if (isMultiPitch(route) && route.pitches?.length) {
		return route.pitches.some((p) => gradePresent(p.grade));
	}
	return false;
}

function routePoints(route: Route): Point2D[] {
	if (isMultiPitch(route) && route.pitches?.length) {
		return route.pitches.flatMap((p) => p.points2D || []);
	}
	return route.points2D || [];
}

function hasOutOfBoundsPoint(points: Point2D[] | undefined): boolean {
	if (!points?.length) return false;
	return points.some(([x, y]) => x < -0.01 || x > 1.01 || y < -0.01 || y > 1.01);
}

function hasAnchorNearTop(route: Route, anchors: FixPoint[]): boolean {
	const pts = routePoints(route);
	if (!pts.length) return true;
	// Top of route is the minimum Y point in normalized [0..1] screen coords.
	let top = pts[0];
	for (const pt of pts) {
		if (pt[1] < top[1]) top = pt;
	}
	const routeFixIds = Array.isArray(route.fixPointIds) ? route.fixPointIds : [];
	const pitchFixIds = (route.pitches || []).flatMap((p) =>
		Array.isArray(p.fixPointIds) ? p.fixPointIds : []
	);
	const referencedIds = new Set([...routeFixIds, ...pitchFixIds].map(String));
	for (const fp of anchors) {
		if (referencedIds.has(String(fp.id))) return true;
		if (!Array.isArray(fp.position2D) || fp.position2D.length < 2) continue;
		const dist = Math.hypot(fp.position2D[0] - top[0], fp.position2D[1] - top[1]);
		if (dist <= 0.08) return true;
	}
	return false;
}

/** Run lightweight pre-publish readability and completeness checks on a 2D topo document. */
export function checkTopoQuality(
	topo: TopoQualityInput | null | undefined,
	canvasSize: LabelCanvasSize = {}
): TopoQualityIssue[] {
	if (!topo) return [];
	const issues: TopoQualityIssue[] = [];
	const routes = topo.routes || [];
	const outlines = topo.outlines || [];
	const fixPoints = topo.fixPoints || [];

	if (routes.length > 0 && !topo.image2D) {
		issues.push({
			id: 'missing-background',
			level: 'warning',
			messageKey: 'quality.missingBackground'
		});
	}

	const unnamed = routes.filter((r) =>
		DEFAULT_ROUTE_NAMES.has(
			String(r.name || '')
				.trim()
				.toLowerCase()
		)
	);
	if (unnamed.length > 0) {
		issues.push({
			id: 'unnamed-routes',
			level: 'warning',
			messageKey: 'quality.unnamedRoutes',
			messageValues: { count: unnamed.length },
			routeId: unnamed[0].id
		});
	}

	const ungraded = routes.filter((r) => !hasGrade(r));
	if (ungraded.length > 0) {
		issues.push({
			id: 'missing-grades',
			level: 'warning',
			messageKey: 'quality.missingGrades',
			messageValues: { count: ungraded.length },
			routeId: ungraded[0].id
		});
	}

	const anchors = fixPoints.filter((fp) => ANCHOR_TYPES.has(String(fp.type || '').toLowerCase()));
	if (fixPoints.length > 0 && routes.length > 0) {
		const missingAnchors = routes.filter((r) => !hasAnchorNearTop(r, anchors));
		if (missingAnchors.length > 0) {
			issues.push({
				id: 'missing-anchors',
				level: 'info',
				messageKey: 'quality.missingAnchors',
				messageValues: { count: missingAnchors.length },
				routeId: missingAnchors[0].id
			});
		}
	}

	const overlapping = countOverlappingRouteLabels(routes, canvasSize);
	if (overlapping > 0) {
		issues.push({
			id: 'overlapping-labels',
			level: 'warning',
			messageKey: 'quality.overlappingLabels',
			messageValues: { count: overlapping },
			action: 'arrange-labels'
		});
	}

	const outOfBoundsRoutes = routes.filter((r) => hasOutOfBoundsPoint(routePoints(r)));
	const outOfBoundsOutlines = outlines.filter((o) => hasOutOfBoundsPoint(o.points2D));
	if (outOfBoundsRoutes.length > 0 || outOfBoundsOutlines.length > 0) {
		issues.push({
			id: 'out-of-bounds',
			level: 'warning',
			messageKey: 'quality.outOfBounds',
			messageValues: { count: outOfBoundsRoutes.length + outOfBoundsOutlines.length },
			routeId: outOfBoundsRoutes[0]?.id
		});
	}

	return issues;
}
