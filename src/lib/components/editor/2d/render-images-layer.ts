import { select, type BaseType, type Selection } from 'd3-selection';
import { getOverlayImageMetrics } from '@vorstieg/topo-renderer';
import type { TopoOverlayImage } from '$lib/state/topo-2d-editor-initial-state.ts';
import type {
	InteractionPoint,
	SelectionSnapshot,
	Topo2DInteraction
} from '$lib/state/topo-2d-editor-interactions.ts';
import type { TopoRenderContext } from './topo-render-context.ts';
import type { TopoLayer } from './create-topo-layer-stack.ts';

type ImageAction = 'move' | 'rotate' | 'scale' | 'scale-x' | 'scale-y';

type RenderImagesInput = Pick<
	TopoRenderContext,
	| 'layers'
	| 'topo'
	| 'activeTool'
	| 'baseWidth'
	| 'baseHeight'
	| 'isSelected'
	| 'canvasInput'
	| 'layerStates'
	| 'previewMode'
	| 'zoomScale'
> & {
	editor?: {
		ui: { isShiftPressed: boolean; mobileSelectionMode: boolean };
		selectedItems: ReadonlySet<string>;
		selectObject: (type: 'image', id: string | number, multi?: boolean) => void;
		startInteraction: (interaction: Topo2DInteraction) => void;
		removeOverlayImage: (id: string | number) => unknown;
	};
	beginSelectionMove?: (mouse: InteractionPoint) => SelectionSnapshot;
};

function getLocalPointerDelta(
	img: TopoOverlayImage,
	mouse: InteractionPoint,
	baseWidth: number,
	baseHeight: number
) {
	const dx = (mouse.x - img.position2D[0]) * baseWidth;
	const dy = (mouse.y - img.position2D[1]) * baseHeight;
	const angle = -((img.rotation2D || 0) * Math.PI) / 180;
	return {
		x: dx * Math.cos(angle) - dy * Math.sin(angle),
		y: dx * Math.sin(angle) + dy * Math.cos(angle)
	};
}

/** Renders additional overlay images on the behind-routes and above-routes layers, with transform gizmos. */
export function renderImagesLayer({
	layers,
	topo,
	activeTool,
	baseWidth,
	baseHeight,
	isSelected,
	canvasInput,
	layerStates,
	previewMode = false,
	zoomScale = 1,
	editor,
	beginSelectionMove
}: RenderImagesInput): void {
	const imageLayerState = layerStates?.images ?? { visible: true, locked: false };
	const allImages = (topo.overlayImages || []).filter((img) => img.visible !== false);
	const behindImages = allImages.filter((img) => img.placement === 'behind');
	const aboveImages = allImages.filter((img) => img.placement !== 'behind');

	const renderBucket = (layer: TopoLayer, bucket: TopoOverlayImage[]) => {
		layer.style('display', imageLayerState.visible ? '' : 'none');
		if (!imageLayerState.visible) return;

		const invZoom = 1 / Math.max(0.65, Math.min(10, Number(zoomScale) || 1));
		const gizmoSize = Math.max(2.2, 4 * invZoom);
		const controlStroke = Math.max(1, 2 * invZoom);
		const stalkLen = Math.max(10, 22 * invZoom);
		const boxPad = Math.max(2, 5 * invZoom);

		const startImageAction = (
			event: MouseEvent | TouchEvent,
			img: TopoOverlayImage,
			action: ImageAction,
			touch: Touch | null = null
		) => {
			if (previewMode || imageLayerState.locked || img.locked || !editor) return;
			if ('stopPropagation' in event) event.stopPropagation();
			if (activeTool === 'eraser' && action === 'move') {
				editor.removeOverlayImage(img.id);
				return;
			}
			if (activeTool !== 'select') return;
			const mouse = canvasInput.normalizeEvent(event, touch)?.point;
			if (!mouse) return;

			if (action === 'move') {
				if (touch && editor.ui.mobileSelectionMode) {
					editor.selectObject('image', img.id, true);
					return;
				}
				if (editor.ui.isShiftPressed) {
					editor.selectObject('image', img.id, true);
					return;
				}
				if (!isSelected('image', img.id)) {
					editor.selectObject('image', img.id, false);
				}
				if (editor.selectedItems.size > 1 && beginSelectionMove) {
					editor.startInteraction({ kind: 'move-selection', ...beginSelectionMove(mouse) });
				} else {
					editor.startInteraction({
						kind: 'move-image',
						id: img.id,
						startMouse: mouse,
						startPosition: [img.position2D[0], img.position2D[1]]
					});
				}
				return;
			}

			if (action === 'rotate') {
				editor.startInteraction({ kind: 'rotate-image', id: img.id });
				return;
			}

			const axis = action === 'scale-x' ? 'x' : action === 'scale-y' ? 'y' : null;
			const { x: dx, y: dy } = getLocalPointerDelta(img, mouse, baseWidth, baseHeight);
			const startDist =
				axis === 'x' ? Math.abs(dx) : axis === 'y' ? Math.abs(dy) : Math.hypot(dx, dy);
			const startScale =
				axis === 'x'
					? typeof img.scaleX2D === 'number'
						? img.scaleX2D
						: 1
					: axis === 'y'
						? typeof img.scaleY2D === 'number'
							? img.scaleY2D
							: 1
						: typeof img.scale2D === 'number'
							? img.scale2D
							: 1;
			editor.startInteraction({
				kind: axis ? `scale-image-${axis}` : 'scale-image',
				id: img.id,
				axis,
				startDist,
				startScale
			});
		};

		const groups = layer
			.selectAll<SVGGElement, TopoOverlayImage>('g.overlay-image-group')
			.data(bucket, (img) => img.id)
			.join('g')
			.attr('class', 'overlay-image-group')
			.attr('data-testid', (img) => `topo-object-image-${img.id}`)
			.style('touch-action', 'none')
			.attr(
				'transform',
				(img) =>
					`translate(${(img.position2D?.[0] || 0.5) * baseWidth}, ${(img.position2D?.[1] || 0.5) * baseHeight}) rotate(${img.rotation2D || 0})`
			);

		groups.each(function (img) {
			const group = select<SVGGElement, TopoOverlayImage>(this as SVGGElement);
			const canInteract =
				!previewMode &&
				!imageLayerState.locked &&
				!img.locked &&
				(activeTool === 'select' || activeTool === 'eraser');
			const selected =
				!previewMode && !imageLayerState.locked && !img.locked && isSelected('image', img.id);
			const showControls = selected && activeTool === 'select';

			const { width, height, scaleX, scaleY, opacity } = getOverlayImageMetrics(img);
			const absW = Math.max(8, width * Math.abs(scaleX));
			const absH = Math.max(8, height * Math.abs(scaleY));
			const boxX = -(absW / 2 + boxPad);
			const boxY = -(absH / 2 + boxPad);
			const boxW = absW + boxPad * 2;
			const boxH = absH + boxPad * 2;

			group
				.style('pointer-events', canInteract ? 'auto' : 'none')
				.classed('cursor-move', canInteract && activeTool === 'select')
				.classed('cursor-cell', canInteract && activeTool === 'eraser');

			group
				.selectAll<SVGImageElement, TopoOverlayImage>('image.overlay-image-asset')
				.data([img])
				.join('image')
				.attr('class', 'overlay-image-asset')
				.attr('href', img.src)
				.attr('width', width)
				.attr('height', height)
				.attr('x', -width / 2)
				.attr('y', -height / 2)
				.attr('opacity', opacity)
				.attr('preserveAspectRatio', 'xMidYMid meet')
				.attr('transform', `scale(${scaleX}, ${scaleY})`)
				.style('pointer-events', canInteract ? 'all' : 'none')
				.on('mousedown', (event) => startImageAction(event, img, 'move'))
				.on('touchstart', (event) => {
					if (event.touches.length !== 1) return;
					event.preventDefault();
					event.stopPropagation();
					canvasInput.trackTouch(event.touches[0]);
					startImageAction(event, img, 'move', event.touches[0]);
				})
				.on('click', (event) => event.stopPropagation());

			group
				.selectAll('rect.bounding-box')
				.data(showControls ? [img] : [])
				.join('rect')
				.attr('class', 'bounding-box')
				.attr('fill', 'none')
				.attr('stroke', '#0075de')
				.attr('stroke-width', Math.max(1, 1.5 * invZoom))
				.attr('stroke-dasharray', `${4 * invZoom},${3 * invZoom}`)
				.attr('x', boxX)
				.attr('y', boxY)
				.attr('width', boxW)
				.attr('height', boxH)
				.style('pointer-events', 'none');

			group
				.selectAll('line.rotation-stalk')
				.data(showControls ? [img] : [])
				.join('line')
				.attr('class', 'rotation-stalk')
				.attr('stroke', '#0075de')
				.attr('stroke-width', Math.max(1, 1.2 * invZoom))
				.attr('x1', 0)
				.attr('y1', boxY)
				.attr('x2', 0)
				.attr('y2', boxY - stalkLen)
				.style('pointer-events', 'none');

			const bindGizmo = <T extends BaseType>(
				sel: Selection<T, TopoOverlayImage, SVGGElement, TopoOverlayImage>,
				action: ImageAction
			) =>
				sel
					.on('mousedown', (event) => startImageAction(event as MouseEvent, img, action))
					.on('touchstart', (event) => {
						const te = event as TouchEvent;
						if (te.touches.length !== 1) return;
						te.preventDefault();
						te.stopPropagation();
						canvasInput.trackTouch(te.touches[0]);
						startImageAction(te, img, action, te.touches[0]);
					})
					.on('click', (event) => (event as Event).stopPropagation());

			bindGizmo(
				group
					.selectAll('circle.rotate-gizmo')
					.data(showControls ? [img] : [])
					.join('circle')
					.attr('class', 'gizmo rotate-gizmo cursor-alias')
					.attr('fill', '#f59e0b')
					.attr('stroke', 'white')
					.attr('cx', 0)
					.attr('cy', boxY - stalkLen)
					.attr('r', gizmoSize)
					.attr('stroke-width', controlStroke),
				'rotate'
			);

			bindGizmo(
				group
					.selectAll('circle.scale-x-gizmo')
					.data(showControls ? [img] : [])
					.join('circle')
					.attr('class', 'gizmo scale-x-gizmo cursor-ew-resize')
					.attr('fill', '#0075de')
					.attr('stroke', 'white')
					.attr('cx', boxX + boxW)
					.attr('cy', 0)
					.attr('r', gizmoSize)
					.attr('stroke-width', controlStroke),
				'scale-x'
			);

			bindGizmo(
				group
					.selectAll('circle.scale-y-gizmo')
					.data(showControls ? [img] : [])
					.join('circle')
					.attr('class', 'gizmo scale-y-gizmo cursor-ns-resize')
					.attr('fill', '#0075de')
					.attr('stroke', 'white')
					.attr('cx', 0)
					.attr('cy', boxY + boxH)
					.attr('r', gizmoSize)
					.attr('stroke-width', controlStroke),
				'scale-y'
			);

			bindGizmo(
				group
					.selectAll('circle.scale-gizmo')
					.data(showControls ? [img] : [])
					.join('circle')
					.attr('class', 'gizmo scale-gizmo cursor-nwse-resize')
					.attr('fill', '#0075de')
					.attr('stroke', 'white')
					.attr('cx', boxX + boxW)
					.attr('cy', boxY + boxH)
					.attr('r', gizmoSize)
					.attr('stroke-width', controlStroke),
				'scale'
			);
		});
	};

	renderBucket(layers.imagesBehind, behindImages);
	renderBucket(layers.imagesAbove, aboveImages);
}
