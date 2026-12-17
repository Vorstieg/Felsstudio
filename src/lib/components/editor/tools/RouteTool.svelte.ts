import { generateId, generateRouteId } from '$lib/assets/js/id-utils.ts';
import { createGrade } from '$lib/assets/js/topo-utils.ts';
import { pointsToSmoothSvgPath } from '$lib/assets/js/outline-geometry.ts';
import type { Path2D, Pitch, Route } from '@vorstieg/fels-types/types';
import { isLinePath } from '$lib/assets/js/path-geometry.ts';
import type { createTopo2DEditorState } from '$lib/state/topo-2d-editor-state.svelte.ts';
import type { InteractionPoint, InteractionId } from '$lib/state/topo-2d-editor-interactions.ts';
import type { TopoDrawingTarget } from '$lib/state/topo-drawing-target.ts';
import { snapPointToGrid } from './path-drawing-logic.ts';
import { computeDeconflictedLabelOffset } from '../2d/route-label-decollision.ts';

type Editor = ReturnType<typeof createTopo2DEditorState>;
type DrawingTarget = TopoDrawingTarget | null;
type SnapResult = {
	point: InteractionPoint;
	anchorId: InteractionId | null;
	snappedKind?: 'anchor' | 'vertex' | null;
};
type RouteMode = 'route' | 'multipitch' | 'alpine-tour' | 'via-ferrata';
type Point2D = NonNullable<Route['points2D']>[number];
const asPath2D = (points: number[][]): Path2D => {
	const path = points.map(([x, y]): Point2D => [x, y]);
	if (!isLinePath(path)) throw new Error('Route needs at least 2 points');
	return path;
};
type RouteToolOptions = {
	snapPoint?: (point: InteractionPoint) => SnapResult;
	referenceFixpoint?: (route: Route, fixPointId: InteractionId | null) => void;
};
type Path = Route | Pitch | NonNullable<Route['variants']>[number];
type RenderSelection = {
	remove: () => void;
	data: (data: unknown[]) => RenderSelection;
	join: (tag: string) => RenderSelection;
	attr: (
		name: string,
		value: string | number | null | ((item: any, index?: number) => string | number | null)
	) => RenderSelection;
	style?: (name: string, value: string) => RenderSelection;
};
type RenderLayer = { selectAll: (selector: string) => RenderSelection };

export class RouteTool {
	draftPoints = $state<number[][]>([]);
	hoverPoint = $state<InteractionPoint | null>(null);
	hoverSnapKind = $state<'anchor' | 'vertex' | null>(null);
	snapToGrid = $state(false);
	gridSize = $state(0.01);
	curveEnabled = $state(false);
	curveTension = $state(0.45);
	draftFixPointIds = $state<Array<InteractionId | null>>([]);
	state: Editor;
	mode: RouteMode = 'route';
	id = 'route';
	getTopo: () => Editor['topo'];
	getDrawingTarget: () => DrawingTarget;
	setDrawingTarget: (target: DrawingTarget) => void;
	clearSelection: () => void;
	selectObject: (type: 'route', id: InteractionId) => void;
	getSelectedId: (type: 'route') => InteractionId | null;
	saveHistory: () => void;
	snapPoint: (point: InteractionPoint) => SnapResult;
	referenceFixpoint: (route: Route, fixPointId: InteractionId | null) => void;
	selectPath: (...args: Parameters<Editor['selectPath']>) => ReturnType<Editor['selectPath']>;
	addRoute: (...args: Parameters<Editor['addRoute']>) => ReturnType<Editor['addRoute']>;
	appendRoutePoint: (
		...args: Parameters<Editor['appendRoutePoint']>
	) => ReturnType<Editor['appendRoutePoint']>;
	addPitch: (...args: Parameters<Editor['addPitch']>) => ReturnType<Editor['addPitch']>;

	constructor(editor: Editor, { snapPoint, referenceFixpoint }: RouteToolOptions = {}) {
		this.state = editor;
		this.mode = 'route';
		this.id = 'route';
		this.getTopo = () => this.state.topo;
		if (editor?.drafts) {
			const draft = () => editor.drafts[this.mode === 'multipitch' ? 'multipitch' : 'route'];
			Object.defineProperties(this, {
				draftPoints: {
					configurable: true,
					get: () => draft().points,
					set: (value) => {
						draft().points = value;
						editor.refreshPendingChanges();
					}
				},
				draftFixPointIds: {
					configurable: true,
					get: () => draft().fixPointIds,
					set: (value) => {
						draft().fixPointIds = value;
					}
				}
			});
		}
		this.getDrawingTarget = () => this.state.ui.drawingTarget;
		this.setDrawingTarget = (target) => this.state.setDrawingTarget(target);
		this.clearSelection = () => this.state.clearSelection();
		this.selectObject = (type, id) => this.state.selectObject(type, id);
		this.getSelectedId = (type) => this.state.selectedId(type);
		this.saveHistory = () => this.state.saveHistory();
		this.snapPoint = snapPoint || ((point) => ({ point, anchorId: null }));
		this.referenceFixpoint = referenceFixpoint || (() => {});
		this.selectPath = (...args) => this.state.selectPath(...args);
		this.addRoute = (...args) => this.state.addRoute(...args);
		this.appendRoutePoint = (...args) => this.state.appendRoutePoint(...args);
		this.addPitch = (...args) => this.state.addPitch(...args);
	}

	appendPoint(mode: RouteMode, point: InteractionPoint): void {
		const gridOptions = { enabled: this.snapToGrid, gridSize: this.gridSize };
		point = snapPointToGrid(point, gridOptions) || point;
		const snapped = this.snapPoint(point);
		point = snapped.point;
		const target = this.getDrawingTarget();
		const route = target?.routeId != null ? this.findRoute(target.routeId) : undefined;
		const path = this.getTargetPath(route, target);
		if (path && route && target && target.type !== 'newPitch') {
			const routeTarget =
				target.type === 'pitch'
					? { type: 'pitch' as const, pitchId: target.pitchId }
					: target.type === 'variant'
						? { type: 'variant' as const, variantId: target.variantId }
						: null;
			this.appendRoutePoint(route.id, routeTarget, point, { recordHistory: false });
			this.referenceFixpoint(route, snapped.anchorId);
		} else {
			const selectedRoute = mode === 'route' ? this.appendToSelectedRoute(point) : null;
			if (selectedRoute) this.referenceFixpoint(selectedRoute, snapped.anchorId);
			else {
				this.draftPoints = [...this.draftPoints, [point.x, point.y]];
				this.draftFixPointIds = [...this.draftFixPointIds, snapped.anchorId];
			}
		}
		this.saveHistory();
	}

	finish(mode: RouteMode): void {
		const target = this.getDrawingTarget();
		const draftPointCount = this.draftPoints.length;
		if (draftPointCount > 0 && draftPointCount < 2) return;
		if (mode === 'multipitch' && target?.type === 'newPitch' && draftPointCount === 0) {
			this.setDrawingTarget(null);
			this.clearSelection();
			return;
		}
		const route = this.commitDraft(mode, target);
		if (!route && target && (target.type === 'pitch' || target.type === 'variant')) {
			const targetRoute = this.findRoute(target.routeId);
			const targetPath = this.getTargetPath(targetRoute, target);
			if (targetPath && targetPath.points2D?.length && !targetPath.labelOffset2D) {
				const offset = computeDeconflictedLabelOffset(
					targetPath.points2D[0],
					this.getTopo().routes,
					{ ...this.state.viewport, exclude: targetPath }
				);
				if (offset) {
					targetPath.labelOffset2D = offset;
					this.saveHistory();
				}
			}
		}
		if (mode === 'route' || target?.type === 'variant') {
			this.setDrawingTarget(null);
			this.clearSelection();
			return;
		}
		if (!target && draftPointCount < 2) return;
		this.selectNextPitch(route || this.findRoute(target?.routeId));
	}

	findRoute(id: InteractionId | null | undefined): Route | undefined {
		return this.getTopo().routes.find((route) => route.id === id);
	}

	isMultiPitch(route: Route | null | undefined): boolean {
		return Array.isArray(route?.type)
			? route.type.includes('multi-pitch')
			: route?.type === 'multi-pitch';
	}

	getTargetPath(route: Route | null | undefined, target: DrawingTarget): Path | undefined | null {
		if (!route || target?.type === 'newPitch') return null;
		if (target?.type === 'pitch')
			return route.pitches?.find((pitch) => pitch.id === target.pitchId);
		if (target?.type === 'variant')
			return route.variants?.find((variant) => variant.id === target.variantId);
		return null;
	}

	appendToSelectedRoute(point: InteractionPoint): Route | null {
		const route = this.findRoute(this.getSelectedId('route'));
		if (!route || this.isMultiPitch(route)) return null;
		this.appendRoutePoint(route.id, null, point, { recordHistory: false });
		return route;
	}

	commitDraft(mode: RouteMode, target: DrawingTarget): Route | null {
		if (this.draftPoints.length < 2) {
			if (this.draftPoints.length) console.warn('Route needs at least 2 points');
			return null;
		}
		if (mode === 'multipitch' && target?.type === 'newPitch') {
			const route = this.findRoute(target.routeId);
			if (!route || !this.isMultiPitch(route)) return null;
		}
		const points2D = $state.snapshot(this.draftPoints);
		const fixPointIds = $state.snapshot(this.draftFixPointIds);
		this.draftPoints = [];
		this.draftFixPointIds = [];
		if (mode === 'multipitch' && target?.type === 'newPitch') {
			const route = this.findRoute(target.routeId);
			if (!route || !this.isMultiPitch(route)) return null;
			const pitch = this.createPitch((route.pitches?.length || 0) + 1, asPath2D(points2D));
			this.addPitch(route.id, pitch, { recordHistory: false });
			fixPointIds.forEach((id) => this.referenceFixpoint(route, id));
			this.selectObject('route', route.id);
			this.saveHistory();
			return route;
		}
		const route = this.createRoute(mode, asPath2D(points2D));
		fixPointIds.forEach((id) => this.referenceFixpoint(route, id));
		this.addRoute(route);
		this.selectObject('route', route.id);
		return route;
	}

	selectNextPitch(route: Route | null | undefined): void {
		if (!route || !this.isMultiPitch(route) || !route.pitches?.length) return;
		const target = this.getDrawingTarget();
		const selectedIndex =
			target?.type === 'pitch'
				? route.pitches.findIndex((pitch) => pitch.id === target.pitchId)
				: -1;
		const index = selectedIndex >= 0 ? selectedIndex : route.pitches.length - 1;
		const pitch = route.pitches[index];
		const nextPitch = (pitch.points2D?.length || 0) < 2 ? pitch : route.pitches[index + 1];
		this.selectObject('route', route.id);
		this.setDrawingTarget(
			nextPitch
				? { type: 'pitch', routeId: route.id, pitchId: nextPitch.id }
				: { type: 'newPitch', routeId: route.id }
		);
	}

	createPitch(pitchNumber: number, points2D: Path2D): Pitch {
		const labelOffset2D = computeDeconflictedLabelOffset(
			points2D[0],
			this.getTopo().routes,
			this.state.viewport
		);
		return {
			id: generateId('pitch'),
			pitchNumber,
			points2D,
			points: [],
			grade: pitchNumber === 1 ? createGrade('5a') : null,
			lineStyle: '',
			type: 'pitch',
			...(labelOffset2D ? { labelOffset2D } : {})
		};
	}

	createRoute(mode: RouteMode, points2D: Path2D): Route {
		const baseRoute = {
			id: generateRouteId(),
			points: [],
			fixPoints: [],
			tags: [],
			name: `Route ${this.state.topo.routes.length + 1}`,
			lineStyle: 'red',
			curve: { enabled: this.curveEnabled, tension: this.curveTension }
		};
		if (mode === 'multipitch')
			return {
				...baseRoute,
				fixPoints: [],
				type: 'multi-pitch',
				pitches: [this.createPitch(1, points2D)]
			};
		const labelOffset2D = computeDeconflictedLabelOffset(
			points2D[0],
			this.getTopo().routes,
			this.state.viewport
		);
		const withOffset = labelOffset2D ? { labelOffset2D } : {};
		if (mode === 'alpine-tour')
			return { ...baseRoute, ...withOffset, points2D, hochtourGrade: 'PD', type: 'alpine-tour' };
		if (mode === 'via-ferrata')
			return { ...baseRoute, ...withOffset, points2D, viaFerrataGrade: 'K3', type: 'via-ferrata' };
		return {
			...baseRoute,
			...withOffset,
			points2D,
			grade: createGrade('5a'),
			type: 'sports-climbing'
		};
	}

	onMouseDown(event: { stopPropagation: () => void }, point: InteractionPoint): void {
		event.stopPropagation();
		this.appendPoint(this.mode, point);
	}

	onMouseMove(_event: Event, point: InteractionPoint): void {
		if (!point) return;
		const gridOptions = { enabled: this.snapToGrid, gridSize: this.gridSize };
		const gridPoint = snapPointToGrid(point, gridOptions) || point;
		const snapped = this.snapPoint(gridPoint);
		this.hoverPoint = snapped.point;
		this.hoverSnapKind = snapped.snappedKind ?? (snapped.anchorId != null ? 'anchor' : null);
	}

	onMouseUp(): void {}

	onKeyDown(event: { key: string }): void {
		if (event.key === 'n' || event.key === 'N' || event.key === 'Enter') this.finalize();
		else if (event.key === 'Escape') this.cancel();
		else if (event.key === 'Delete' || event.key === 'Backspace') this.undoLastPoint();
	}

	onActivate(): void {}

	onDeactivate(): void {
		this.cancel();
	}

	finalize(): void {
		this.finish(this.mode);
		this.hoverPoint = null;
		this.hoverSnapKind = null;
	}

	cancel(): void {
		this.draftPoints = [];
		this.draftFixPointIds = [];
		this.hoverPoint = null;
		this.hoverSnapKind = null;
	}

	undoLastPoint(): void {
		if (!this.draftPoints.length) return;
		this.draftPoints = this.draftPoints.slice(0, -1);
		this.draftFixPointIds = this.draftFixPointIds.slice(0, -1);
		this.saveHistory();
	}

	render({
		layers,
		activeTool,
		baseWidth,
		baseHeight
	}: {
		layers: { current: RenderLayer };
		activeTool: string;
		baseWidth: number;
		baseHeight: number;
	}): void {
		const isActive = activeTool === this.mode;
		const points = isActive ? this.draftPoints : [];
		const hover = isActive ? this.hoverPoint : null;
		const snapKind = isActive ? this.hoverSnapKind : null;
		const layer = layers.current;
		const previewClass = `current-${this.mode}-path`;
		const rubberClass = `current-${this.mode}-rubber`;
		const pointClass = `current-${this.mode}-point`;
		const snapClass = `current-${this.mode}-snap`;

		const toPathD = (pts: number[][]) => {
			if (pts.length < 2) return '';
			if (this.curveEnabled && pts.length >= 3) {
				const pairs = pts.map(([x, y]): [number, number] => [x, y]);
				const smooth = pointsToSmoothSvgPath(pairs, {
					tension: this.curveTension,
					baseWidth,
					baseHeight
				});
				if (smooth) return smooth;
			}
			return `M ${pts.map(([x, y]) => `${x * baseWidth},${y * baseHeight}`).join(' L ')}`;
		};

		// Remove legacy polyline if present
		layer.selectAll(`polyline.${previewClass}`).remove();

		// Committed draft segments (solid route-red with crisp white halo)
		layer
			.selectAll(`path.${previewClass}-halo`)
			.data(points.length > 1 ? [points] : [])
			.join('path')
			.attr('class', `${previewClass}-halo`)
			.attr('fill', 'none')
			.attr('stroke', 'rgba(255, 255, 255, 0.85)')
			.attr('stroke-width', 5.5)
			.attr('stroke-linecap', 'round')
			.attr('stroke-linejoin', 'round')
			.attr('d', (path: number[][]) => toPathD(path));

		layer
			.selectAll(`path.${previewClass}`)
			.data(points.length > 1 ? [points] : [])
			.join('path')
			.attr('class', previewClass)
			.attr('fill', 'none')
			.attr('stroke', '#dc2626')
			.attr('stroke-width', 3)
			.attr('stroke-linecap', 'round')
			.attr('stroke-linejoin', 'round')
			.attr('d', (path: number[][]) => toPathD(path));

		// Live rubber-band preview from last placed vertex to cursor
		const rubberSegment =
			points.length >= 1 && hover ? [points[points.length - 1], [hover.x, hover.y]] : [];

		layer
			.selectAll(`path.${rubberClass}`)
			.data(rubberSegment.length > 1 ? [rubberSegment] : [])
			.join('path')
			.attr('class', rubberClass)
			.attr('fill', 'none')
			.attr('stroke', snapKind ? '#0075de' : '#dc2626')
			.attr('stroke-opacity', 0.8)
			.attr('stroke-width', 2.4)
			.attr('stroke-dasharray', '6 5')
			.attr('stroke-linecap', 'round')
			.attr(
				'd',
				(path: number[][]) =>
					`M ${path.map(([x, y]) => `${x * baseWidth},${y * baseHeight}`).join(' L ')}`
			);

		// Placed draft vertices (including visible 1st click dot)
		layer
			.selectAll(`circle.${pointClass}`)
			.data(points)
			.join('circle')
			.attr('class', pointClass)
			.attr('cx', (pt: number[]) => pt[0] * baseWidth)
			.attr('cy', (pt: number[]) => pt[1] * baseHeight)
			.attr('r', (_pt: number[], index?: number) => (index === 0 ? 5.5 : 4))
			.attr('fill', (_pt: number[], index?: number) => (index === 0 ? '#0075de' : '#ffffff'))
			.attr('stroke', (_pt: number[], index?: number) => (index === 0 ? '#ffffff' : '#dc2626'))
			.attr('stroke-width', 2);

		// Snap target halo around belay anchor or existing route vertex
		const snapData = hover && snapKind ? [{ x: hover.x, y: hover.y, kind: snapKind }] : [];
		layer
			.selectAll(`circle.${snapClass}`)
			.data(snapData)
			.join('circle')
			.attr('class', snapClass)
			.attr('cx', (item: { x: number }) => item.x * baseWidth)
			.attr('cy', (item: { y: number }) => item.y * baseHeight)
			.attr('r', (item: { kind: string }) => (item.kind === 'anchor' ? 14 : 10))
			.attr('fill', (item: { kind: string }) =>
				item.kind === 'anchor' ? 'rgba(0, 117, 222, 0.14)' : 'rgba(42, 157, 153, 0.16)'
			)
			.attr('stroke', (item: { kind: string }) => (item.kind === 'anchor' ? '#0075de' : '#2a9d99'))
			.attr('stroke-width', 2)
			.attr('stroke-dasharray', '4 3');
	}
}
