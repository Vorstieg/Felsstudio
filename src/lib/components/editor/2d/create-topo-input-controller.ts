import type { NormalizedCanvasInput } from './create-canvas-input.svelte.ts';
import {
	createSelectionRegion,
	getRegionSelection,
	getRoutePointRegionSelection
} from './selection-geometry.ts';
import type { Route } from '@vorstieg/fels-types/types';
import type { OutlineCanvasSize } from '$lib/assets/js/outline-geometry.ts';
import type { Point2D } from '@vorstieg/fels-types/types';
import type { createTopo2DEditorState } from '$lib/state/topo-2d-editor-state.svelte.ts';
import type {
	EditablePathTarget,
	InteractionId,
	InteractionPoint,
	RoutePointTarget,
	Topo2DInteraction
} from '$lib/state/topo-2d-editor-interactions.ts';
import type { EditablePath } from './editable-path.ts';

type Editor = ReturnType<typeof createTopo2DEditorState>;
type InputSourceEvent = Event;
type NormalizedInput = NormalizedCanvasInput;
type PointerTool = {
	id: string;
	onMouseDown?: (event: InputSourceEvent, point: InteractionPoint) => unknown;
	onMouseMove?: (event: InputSourceEvent, point: InteractionPoint) => unknown;
	onMouseUp?: (event: InputSourceEvent, point: InteractionPoint) => unknown;
};
type PresetOutlineInteraction = Extract<Topo2DInteraction, { kind: 'transform-preset-outline' }>;
type TopoInputControllerOptions = {
	editor: Editor;
	getCurrentTool?: () => PointerTool | null | undefined;
	textTool?: { editingPosition?: Point2D | null; commitEdit: () => void } | null;
	getCanvasSize?: () => OutlineCanvasSize;
	getEditablePath?: (target: EditablePathTarget | RoutePointTarget) => EditablePath | null;
	snapRoutePoint?: (point: InteractionPoint) => {
		point: InteractionPoint;
		anchorId: InteractionId | null;
	};
	referenceFixpoint?: (route: Route, id: InteractionId | null) => void;
	editTools?: {
		route?: { snapPoint: (point: InteractionPoint) => InteractionPoint | null };
		outline?: {
			snapPoint: (point: InteractionPoint) => InteractionPoint | null;
			applySemanticTransform: (
				interaction: PresetOutlineInteraction,
				mouse: InteractionPoint
			) => void;
		};
		symbol?: { onMouseMove: (event: InputSourceEvent, mouse: InteractionPoint) => unknown };
	};
	onDoubleClickFinish?: () => boolean | void;
};

const EDIT_TOOLS = new Set(['symbolEdit', 'routeEdit', 'outlineEdit']);
const DUPLICATE_DOWN_MS = 700;
const DUPLICATE_DOWN_TOPO_DISTANCE = 0.003;
const DOUBLE_CLICK_MS = 380;
const DOUBLE_CLICK_TOPO_DISTANCE = 0.012;

/** Owns the normalized pointer lifecycle and editing interactions for the 2D editor. */
export function createTopoInputController({
	editor,
	getCurrentTool,
	textTool,
	getCanvasSize,
	getEditablePath,
	snapRoutePoint,
	referenceFixpoint,
	editTools,
	onDoubleClickFinish
}: TopoInputControllerOptions) {
	let lastCanvasDown: {
		time: number;
		activeTool: string;
		point: InteractionPoint;
		isTouch: boolean;
	} | null = null;

	function isDesktopDoubleClickFinish(input: NormalizedInput) {
		if (input.isTouch || !onDoubleClickFinish) return false;
		const activeTool = editor.ui.activeTool;
		if (!['route', 'multipitch', 'outline'].includes(activeTool)) return false;
		const last = lastCanvasDown;
		const now = Date.now();
		if (
			!last ||
			last.isTouch ||
			now - last.time > DOUBLE_CLICK_MS ||
			last.activeTool !== activeTool
		)
			return false;
		const dx = input.point.x - last.point.x;
		const dy = input.point.y - last.point.y;
		return Math.hypot(dx, dy) < DOUBLE_CLICK_TOPO_DISTANCE;
	}

	function isRapidDuplicateDown(input: NormalizedInput) {
		const activeTool = editor.ui.activeTool;
		const last = lastCanvasDown;
		const now = Date.now();
		if (!last || now - last.time > DUPLICATE_DOWN_MS || last.activeTool !== activeTool)
			return false;
		const dx = input.point.x - last.point.x;
		const dy = input.point.y - last.point.y;
		return Math.hypot(dx, dy) < DUPLICATE_DOWN_TOPO_DISTANCE;
	}

	function markCanvasDown(input: NormalizedInput) {
		lastCanvasDown = {
			time: Date.now(),
			activeTool: editor.ui.activeTool,
			point: input.point,
			isTouch: input.isTouch
		};
	}

	function down(input: NormalizedInput | null) {
		if (!input || (input.button !== 0 && !input.isTouch)) return;
		const { point, sourceEvent: event } = input;
		if (isDesktopDoubleClickFinish(input)) {
			const finished = onDoubleClickFinish?.();
			if (finished !== false) {
				event.preventDefault?.();
				event.stopPropagation?.();
				lastCanvasDown = null;
				return;
			}
		}
		if (isRapidDuplicateDown(input)) {
			event.preventDefault?.();
			event.stopPropagation?.();
			return;
		}
		markCanvasDown(input);
		if (textTool?.editingPosition) {
			textTool.commitEdit();
			event.stopPropagation?.();
			return;
		}

		if (EDIT_TOOLS.has(editor.ui.activeTool)) {
			editor.clearSelection();
			editor.setDrawingTarget(null);
			editor.setActiveTool('select');
			return;
		}

		if (editor.ui.activeTool === 'select') {
			editor.startInteraction({
				kind: 'selection-region',
				start: point,
				end: point,
				mode:
					input.isTouch && editor.ui.mobileSelectionMode
						? 'add'
						: 'altKey' in event && event.altKey
							? 'subtract'
							: input.shiftKey
								? 'add'
								: 'replace'
			});
			return;
		}

		getCurrentTool?.()?.onMouseDown?.(event, point);
	}

	function move(input: NormalizedInput | null) {
		if (!input) return;
		const { point: mouse, sourceEvent: event } = input;
		getCurrentTool?.()?.onMouseMove?.(event, mouse);

		const interaction = editor.interaction;
		if (!interaction) return;

		if (interaction.kind === 'selection-region') {
			interaction.end = mouse;
			return;
		}

		if (interaction.kind === 'move-selection') {
			const deltaX = mouse.x - interaction.startMouse.x;
			const deltaY = mouse.y - interaction.startMouse.y;
			editor.mutateDocument(() => {
				interaction.items.paths.forEach(({ target, snapshot }) => {
					getEditablePath?.(target)?.translateFrom(snapshot, [deltaX, deltaY]);
				});
				interaction.items.symbols.forEach(({ symbolId, startPos }) => {
					const symbol = editor.topo.fixPoints.find((item) => item.id === symbolId);
					if (symbol) symbol.position2D = [startPos[0] + deltaX, startPos[1] + deltaY];
				});
				interaction.items.texts?.forEach(({ textId, startPos }) => {
					const label = (editor.topo.textLabels || []).find((item) => item.id === textId);
					if (label) label.position2D = [startPos[0] + deltaX, startPos[1] + deltaY];
				});
				interaction.items.images?.forEach(({ imageId, startPos }) => {
					const img = (editor.topo.overlayImages || []).find(
						(item) => String(item.id) === String(imageId)
					);
					if (img) img.position2D = [startPos[0] + deltaX, startPos[1] + deltaY];
				});
			});
			return;
		}

		if (interaction.kind === 'move-point') {
			const gridSnappedRoutePoint = editTools?.route?.snapPoint(mouse);
			const snapped = interaction.outlineId
				? { point: editTools?.outline?.snapPoint(mouse) || mouse, anchorId: null }
				: gridSnappedRoutePoint
					? { point: gridSnappedRoutePoint, anchorId: null }
					: (snapRoutePoint?.(mouse) ?? { point: mouse, anchorId: null });
			const route = interaction.routeId
				? editor.topo.routes.find(
						(candidate) => String(candidate.id) === String(interaction.routeId)
					)
				: null;
			editor.mutateDocument(() => {
				if (route) referenceFixpoint?.(route, snapped.anchorId);
				getEditablePath?.(interaction)?.movePoint(interaction.pointIndex, [
					snapped.point.x,
					snapped.point.y
				]);
			});
			return;
		}

		if (interaction.kind === 'move-points') {
			const dx = mouse.x - interaction.startMouse.x;
			const dy = mouse.y - interaction.startMouse.y;
			editor.mutateDocument(() => {
				for (const { target, start } of interaction.points) {
					getEditablePath?.(target)?.movePoint(target.index, [start[0] + dx, start[1] + dy]);
				}
			});
			return;
		}

		if (interaction.kind === 'transform-preset-outline') {
			editTools?.outline?.applySemanticTransform(interaction, mouse);
			return;
		}

		if (
			['move-symbol', 'rotate-symbol', 'scale-symbol', 'scale-symbol-x', 'scale-symbol-y'].includes(
				interaction.kind
			)
		) {
			editTools?.symbol?.onMouseMove(event, mouse);
			return;
		}

		if (
			interaction.kind === 'move-image' ||
			interaction.kind === 'rotate-image' ||
			interaction.kind === 'scale-image' ||
			interaction.kind === 'scale-image-x' ||
			interaction.kind === 'scale-image-y'
		) {
			const img = (editor.topo.overlayImages || []).find(
				(item) => String(item.id) === String(interaction.id)
			);
			if (!img?.position2D) return;
			const { baseWidth = 1000, baseHeight = 667 } = getCanvasSize?.() ?? {};
			if (interaction.kind === 'move-image') {
				editor.mutateDocument(() => {
					img.position2D = [
						interaction.startPosition[0] + mouse.x - interaction.startMouse.x,
						interaction.startPosition[1] + mouse.y - interaction.startMouse.y
					];
				});
				return;
			}
			const dx = (mouse.x - img.position2D[0]) * baseWidth;
			const dy = (mouse.y - img.position2D[1]) * baseHeight;
			if (interaction.kind === 'rotate-image') {
				let angle = (((Math.atan2(dy, dx) * (180 / Math.PI) + 90) % 360) + 360) % 360;
				if (editor.ui.isShiftPressed) angle = Math.round(angle / 15) * 15;
				editor.mutateDocument(() => {
					img.rotation2D = angle;
				});
				return;
			}
			const rad = -((img.rotation2D || 0) * Math.PI) / 180;
			const lx = dx * Math.cos(rad) - dy * Math.sin(rad);
			const ly = dx * Math.sin(rad) + dy * Math.cos(rad);
			if (interaction.startDist > 0) {
				const dist =
					interaction.axis === 'x'
						? Math.abs(lx)
						: interaction.axis === 'y'
							? Math.abs(ly)
							: Math.hypot(lx, ly);
				const sign = interaction.startScale < 0 ? -1 : 1;
				const nextMag = Math.max(
					0.1,
					Math.min(8, Math.abs(interaction.startScale) * (dist / interaction.startDist))
				);
				editor.mutateDocument(() => {
					if (interaction.axis === 'x') img.scaleX2D = sign * nextMag;
					else if (interaction.axis === 'y') img.scaleY2D = sign * nextMag;
					else img.scale2D = nextMag;
				});
			}
			return;
		}

		if (interaction.kind === 'move-route-label') {
			editor.moveRouteLabel(interaction.routeId, interaction, mouse);
		}
	}

	function up(input: NormalizedInput | null) {
		if (!input) return;
		const { point, sourceEvent: event } = input;
		getCurrentTool?.()?.onMouseUp?.(event, point);

		const interaction = editor.endInteraction();
		if (interaction?.kind === 'selection-region') {
			const region = createSelectionRegion(interaction.start, interaction.end);
			const moved = Math.hypot(region.right - region.left, region.bottom - region.top) > 0.005;
			if (moved) {
				const selectedRouteId = editor.ui.selectedRouteId;
				const routePoints = selectedRouteId
					? getRoutePointRegionSelection(
							editor.topo,
							selectedRouteId,
							region,
							editor.ui.drawingTarget
						)
					: [];
				if (routePoints.length) editor.selectRoutePoints(routePoints, interaction.mode);
				else {
					editor.selectRoutePoints([], 'replace');
					const layers = editor.ui.layers;
					const filtered = getRegionSelection(editor.topo, region, getCanvasSize?.() ?? {}).filter(
						(item) => {
							if (!layers) return true;
							if (item.type === 'route') return layers.routes.visible && !layers.routes.locked;
							if (item.type === 'outline')
								return layers.outlines.visible && !layers.outlines.locked;
							if (item.type === 'symbol') return layers.symbols.visible && !layers.symbols.locked;
							if (item.type === 'text') return layers.text.visible && !layers.text.locked;
							if (item.type === 'image') return layers.images.visible && !layers.images.locked;
							return true;
						}
					);
					editor.selectItems(filtered, interaction.mode);
				}
			} else if (interaction.mode === 'replace') {
				editor.clearSelection();
			}
		} else if (interaction) {
			editor.saveHistory();
		}
	}

	function emptyTouchTap() {
		const activeTool = editor.ui.activeTool;
		if (activeTool !== 'select' && !EDIT_TOOLS.has(activeTool)) return;
		editor.clearSelection();
		editor.setDrawingTarget(null);
		if (activeTool !== 'select') editor.setActiveTool('select');
	}

	function getGesturePolicy() {
		const activeTool = editor.ui.activeTool;
		const isEditTool = EDIT_TOOLS.has(activeTool);
		const isMobileSelection = activeTool === 'select' && editor.ui.mobileSelectionMode;
		return {
			panSingleTouch: isEditTool || (activeTool === 'select' && !isMobileSelection),
			routeSingleTouchToInput: activeTool !== 'select' || isMobileSelection,
			trackEmptyTouch: isEditTool || (activeTool === 'select' && !isMobileSelection)
		};
	}

	return { down, move, up, emptyTouchTap, getGesturePolicy };
}
