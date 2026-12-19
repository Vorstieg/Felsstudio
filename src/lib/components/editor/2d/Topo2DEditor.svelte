<script lang="ts">
	import { _ } from 'svelte-i18n';
	import PhotoTools from './PhotoTools.svelte';
	import {
		createTopo2DEditorState,
		getTopo2DEditorState
	} from '$lib/state/topo-2d-editor-state.svelte.ts';
	import { base } from '$app/paths';
	import { onMount, type Snippet } from 'svelte';
	import { untrack } from 'svelte';
	import { initializeIdCounters } from '$lib/assets/js/id-utils.ts';
	import { createEditablePathResolver } from './editable-path.ts';
	import { createCanvasInput } from './create-canvas-input.svelte.ts';
	import { referenceFixpoint, snapRoutePointWithContext } from './route-fixpoint-snap.ts';
	import { createTopoKeyboardController } from './create-topo-keyboard-controller.ts';
	import { createTopoInputController } from './create-topo-input-controller.ts';
	import { createTopoSelectionSnapshot } from './create-topo-selection-snapshot.ts';
	import { createTopoObjectInteractionController } from './create-topo-object-interaction-controller.ts';
	import { trackTopoRenderDependencies } from './track-topo-render-dependencies.svelte.ts';
	import { createTopoToolRegistry } from './create-topo-tool-registry.ts';
	import { renderTopo2D } from './render-topo-2d.ts';
	import { createTopoEditorActions } from './create-topo-editor-actions.ts';
	import { syncTopoToolLifecycle } from './sync-topo-tool-lifecycle.ts';
	import { applyBackgroundImageToEditor, loadImageFileAsDataUrl } from './background-image-utils.ts';
	import { exportTopoAsPng, exportTopoAsSvg, exportTopoGuidebookPdf } from './export-topo-2d.ts';
	import type { Route } from '@vorstieg/fels-types/types';
	import type { InteractionId, InteractionPoint } from '$lib/state/topo-2d-editor-interactions.ts';
	import type { Point2D } from '@vorstieg/fels-types/types';
	import type { createTopo2DEditorState as createEditorState } from '$lib/state/topo-2d-editor-state.svelte.ts';

	type Editor = ReturnType<typeof createEditorState>;
	function aspectRatio(value: unknown): number | null {
		return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null;
	}

	let {
		editorState: providedEditorState = null,
		children
	}: { editorState?: Editor | null; children?: Snippet } = $props();

	// svelte-ignore state_referenced_locally
	const editor = providedEditorState || getTopo2DEditorState() || createTopo2DEditorState();
	let drawingTarget = $derived(editor.ui.drawingTarget);
	const referenceFixpointInStore = (route: Route, fixPointId: InteractionId | null) =>
		editor.mutateDocument(() => referenceFixpoint(route, fixPointId));
	const clipboard = {
		copy: () => editor.copySelection(),
		paste: ({ canvasSize }: { canvasSize?: { baseWidth: number; baseHeight: number } } = {}) =>
			editor.pasteSelection(canvasSize),
		clear: editor.clearClipboard
	};
	let svgElement = $state<SVGSVGElement | null>(null);
	let gElement = $state<SVGGElement | null>(null);
	let isFileDragOver = $state(false);

	function snapRoutePoint(point: InteractionPoint) {
		return snapRoutePointWithContext(point, editor.topo.fixPoints, {
			enabled: editor.ui.snapRoutesToAnchors,
			snapToVertices: editor.ui.snapRoutesToVertices,
			routes: editor.topo.routes,
			excludeRouteId: editor.ui.selectedRouteId,
			canvasSize: editor.viewport
		});
	}
	const editablePaths = createEditablePathResolver(editor);
	const tools = createTopoToolRegistry({
		editor,
		getCanvasSize: () => editor.viewport,
		getEditablePath: (target) => editablePaths.resolve(target),
		beginSelectionMove: collectDraggingSelection,
		snapRoutePoint,
		referenceFixpoint: referenceFixpointInStore
	});
	// Track previous tool for lifecycle
	let previousTool = $state<(typeof tools)[keyof typeof tools] | null>(null);

	// `select` is the editor's idle tool. Normalize bound values as well, so
	// consumers never have to handle a null active tool.
	$effect(() => {
		if (editor.ui.activeTool == null) editor.setActiveTool('select');
	});

	const inputToolIds = [
		'route',
		'multipitch',
		'outline',
		'symbol',
		'fixpoint',
		'text',
		'eraser',
		'select'
	] as const;
	const draftToolIds = ['route', 'multipitch', 'outline'] as const;
	function getTool<K extends keyof typeof tools>(id: K) {
		return tools[id];
	}
	function getActiveTool() {
		return getTool(editor.ui.activeTool as keyof typeof tools) ?? tools.select;
	}
	function getAllowedTool<K extends keyof typeof tools>(ids: readonly K[]) {
		const id = editor.ui.activeTool as K;
		return ids.includes(id) ? getTool(id) : null;
	}
	let currentTool = $derived(getActiveTool());
	const getInputTool = () => getAllowedTool(inputToolIds);
	const getDraftTool = () => getAllowedTool(draftToolIds);

	// Sync selected options to their configured tool.
	$effect(() => {
		tools.symbol.selectedType = editor.ui.selectedSymbol;
		tools.fixpoint.selectedType = editor.ui.selectedSymbol;
		if (tools.outline) {
			tools.outline.selectedStyle = editor.ui.selectedOutlineStyle;
		}
	});

	// Tool lifecycle management
	$effect(() => {
		const nextTool = currentTool;
		previousTool = untrack(() =>
			syncTopoToolLifecycle({
				previousTool,
				currentTool: nextTool,
				drawingTools: [
					tools.route,
					tools.multipitch,
					tools.outline,
					tools.symbol,
					tools.fixpoint,
					tools.text
				],
				clearSelection: editor.clearSelection
			})
		);
	});

	// Derived state for rendering
	let currentRoutePoints = $derived(
		(currentTool === tools.route
			? tools.route.draftPoints
			: currentTool === tools.multipitch
				? tools.multipitch.draftPoints
				: []
		).map(([x, y]): Point2D => [x, y])
	);
	let currentOutlinePoints = $derived(
		currentTool === tools.outline ? tools.outline.getPreviewPoints() : []
	);
	let brushPreview = $derived(
		currentTool === tools.outline ? tools.outline.getBrushPreview() : null
	);
	$effect(() => {
		editor.setDraftPending(
			currentRoutePoints.length > 0 ||
				currentOutlinePoints.length > 0 ||
				Boolean(brushPreview?.points?.length) ||
				(editor.ui.activeTool === 'multipitch' && drawingTarget?.type === 'newPitch')
		);
	});

	// Symbol tool manages symbol creation directly into topoSession, so no "currentSymbolPoints" needed for preview distinct from cursor?
	// RouteTool owns route draft points, target transitions, and previews.

	const saveHistory = () => editor.saveHistory();
	const inputController = createTopoInputController({
		editor,
		getCurrentTool: getInputTool,
		textTool: tools.text,
		getCanvasSize: () => editor.viewport,
		getEditablePath: (target) => editablePaths.resolve(target),
		snapRoutePoint,
		referenceFixpoint: referenceFixpointInStore,
		editTools: {
			outline: tools.outlineEdit,
			route: tools.routeEdit,
			symbol: tools.symbolEdit
		},
		onDoubleClickFinish: () => {
			if (editor.ui.activeTool === 'route' && tools.route.draftPoints.length >= 2) {
				actions.finalize();
				return true;
			}
			if (editor.ui.activeTool === 'multipitch' && tools.multipitch.draftPoints.length >= 2) {
				actions.finalize();
				return true;
			}
			if (
				editor.ui.activeTool === 'outline' &&
				tools.outline.mode === 'polyline' &&
				tools.outline.currentPoints.length >= 2
			) {
				actions.finalize();
				return true;
			}
			return false;
		}
	});
	const canvasInput = createCanvasInput({
		getAspectRatio: () => aspectRatio(editor.ui.canvasAspectRatio) ?? 1.5,
		getGesturePolicy: inputController.getGesturePolicy,
		onInput: inputController
	});
	$effect(() => {
		editor.viewport.baseWidth = canvasInput.baseWidth;
		editor.viewport.baseHeight = canvasInput.baseHeight;
		editor.viewport.transform = canvasInput.transform;
	});
	const objectInteractionController = createTopoObjectInteractionController({
		editor,
		canvasInput,
		createSelectionSnapshot: (mouse) => collectDraggingSelection(mouse)
	});

	const actions = createTopoEditorActions({
		editor,
		getCurrentTool: getDraftTool,
		outlineEditTool: tools.outlineEdit
	});

	export const undo = actions.undo;
	export const redo = actions.redo;

	/* Canvas setup and input lifecycle live in createCanvasInput. */
	onMount(() => {
		if (!svgElement || !gElement) return;
		if (!editor.topo.backgroundFit) editor.topo.backgroundFit = 'contain';
		canvasInput.setElements({ svg: svgElement, content: gElement });

		// Initialize ID counters from existing data to avoid collisions
		initializeIdCounters(editor.topo);

		// Initialize first history state
		saveHistory();

		return () => canvasInput.destroy();
	});

	// Canvas dimensions change only when its explicit logical aspect ratio changes.
	$effect(() => {
		if (editor.ui.canvasAspectRatio) {
			canvasInput.refreshDimensions();
		}
	});

	function collectDraggingSelection(mouse: InteractionPoint) {
		return createTopoSelectionSnapshot({
			getTopo: () => editor.topo,
			selectedItems: editor.selectedItems,
			drawingTarget,
			getEditablePath: (target) => editablePaths.resolve(target),
			startMouse: mouse
		});
	}

	export const finalize = actions.finalize;
	export const cancel = actions.cancel;

	export function getCurrentTool() {
		return currentTool;
	}

	export function getOutlineEditTool() {
		return tools.outlineEdit;
	}

	export function getRouteEditTool() {
		return tools.routeEdit;
	}

	export const simplifySelectedOutline = actions.simplifySelectedOutline;

	export async function exportSvg(includeBackground = true) {
		if (!svgElement) return;
		const slug = (editor.ui.name || 'topo').toLowerCase().replace(/[^a-z0-9]+/gi, '-');
		await exportTopoAsSvg(svgElement, {
			baseWidth: editor.viewport.baseWidth,
			baseHeight: editor.viewport.baseHeight,
			filename: `${slug || 'topo'}.svg`,
			includeBackground
		});
	}

	export async function exportPng(includeBackground = true) {
		if (!svgElement) return;
		const slug = (editor.ui.name || 'topo').toLowerCase().replace(/[^a-z0-9]+/gi, '-');
		await exportTopoAsPng(svgElement, {
			baseWidth: editor.viewport.baseWidth,
			baseHeight: editor.viewport.baseHeight,
			filename: `${slug || 'topo'}.png`,
			includeBackground
		});
	}

	export async function exportPdf(includeBackground = true) {
		if (!svgElement) return;
		await exportTopoGuidebookPdf(svgElement, {
			topo: { ...editor.topo, outlines: undefined },
			title: editor.ui.name || 'Topo',
			baseWidth: editor.viewport.baseWidth,
			baseHeight: editor.viewport.baseHeight,
			includeBackground
		});
	}

	async function handleDroppedOrPastedImage(file: File) {
		if (!file.type.startsWith('image/')) return;
		try {
			const { dataUrl, aspectRatio } = await loadImageFileAsDataUrl(file);
			applyBackgroundImageToEditor(editor, dataUrl, aspectRatio, {
				commitLabel: $_('editor.update_background_image')
			});
		} catch (error) {
			console.error('Failed to load dropped/pasted image:', error);
		}
	}

	function handleCanvasDragOver(event: DragEvent) {
		const hasImage = Array.from(event.dataTransfer?.items ?? []).some((item) =>
			item.type.startsWith('image/')
		);
		if (!hasImage && !(event.dataTransfer?.types || []).includes('Files')) return;
		event.preventDefault();
		isFileDragOver = true;
	}

	function handleCanvasDragLeave(event: DragEvent) {
		if (event.currentTarget === event.target) isFileDragOver = false;
	}

	function handleCanvasDrop(event: DragEvent) {
		isFileDragOver = false;
		const file = Array.from(event.dataTransfer?.files ?? []).find((f) =>
			f.type.startsWith('image/')
		);
		if (!file) return;
		event.preventDefault();
		void handleDroppedOrPastedImage(file);
	}

	const keyboard = createTopoKeyboardController({
		getCurrentTool: () => currentTool,
		finalize: actions.finalize,
		cancel: actions.cancel,
		getCanvasSize: () => editor.viewport,
		clipboard,
		selection: editor,
		setActiveTool: (tool) => editor.setActiveTool(tool),
		setDrawingTarget: editor.setDrawingTarget,
		clearSelection: editor.clearSelection,
		deleteSelection: editor.deleteSelection,
		selectAll: editor.selectAll,
		duplicateSelection: editor.duplicateSelection,
		nudgeSelection: editor.nudgeSelection,
		recordHistory: saveHistory,
		undo,
		redo,
		setShiftPressed: (pressed) => editor.setShiftPressed(pressed),
		setSpacePanActive: (active) => canvasInput.setSpacePanActive(active),
		onResetZoom: () => canvasInput.resetZoom(),
		onToggleBackground: () => editor.toggleLayerVisible('background'),
		onTogglePreview: () => editor.setPreviewMode(!editor.ui.previewMode),
		onEditSelectedText: () => {
			const id = editor.selectedId('text');
			return id ? tools.text.beginEdit(id) : false;
		}
	});

	onMount(() => {
		const handleKeyUp = (event: KeyboardEvent) => {
			if (event.key === 'Shift') editor.setShiftPressed(false);
			if (event.code === 'Space' || event.key === ' ') canvasInput.setSpacePanActive(false);
		};
		const handleBlur = () => {
			editor.setShiftPressed(false);
			canvasInput.setSpacePanActive(false);
		};
		const handlePaste = (event: ClipboardEvent) => {
			const target = event.target;
			if (
				target instanceof Element &&
				target.closest('input, textarea, select, [contenteditable="true"]')
			) {
				return;
			}
			const imageItem = Array.from(event.clipboardData?.items ?? []).find((item) =>
				item.type.startsWith('image/')
			);
			const file = imageItem?.getAsFile();
			if (!file) return;
			event.preventDefault();
			void handleDroppedOrPastedImage(file);
		};
		window.addEventListener('keydown', keyboard.handleKeyDown);
		window.addEventListener('keyup', handleKeyUp);
		window.addEventListener('blur', handleBlur);
		window.addEventListener('paste', handlePaste);
		return () => {
			window.removeEventListener('keydown', keyboard.handleKeyDown);
			window.removeEventListener('keyup', handleKeyUp);
			window.removeEventListener('blur', handleBlur);
			window.removeEventListener('paste', handlePaste);
		};
	});

	// D3 Render groups (Managed imperatively)

	function updateD3Rendering() {
		renderTopo2D({
			svgElement,
			gElement,
			editor,
			baseWidth: editor.viewport.baseWidth,
			baseHeight: editor.viewport.baseHeight,
			currentRoutePoints,
			currentOutlinePoints,
			outlinePreview: {
				baseWidth: editor.viewport.baseWidth,
				baseHeight: editor.viewport.baseHeight,
				mode: currentTool === tools.outline ? tools.outline.mode : null,
				fillColor: currentTool === tools.outline ? tools.outline.fillColor : null,
				fillOpacity: currentTool === tools.outline ? tools.outline.fillOpacity : null
			},
			brushPreview,
			canvasInput,
			editTools: {
				route: tools.routeEdit,
				outline: tools.outlineEdit,
				symbol: tools.symbolEdit
			},
			draftTools: { route: tools.route, multipitch: tools.multipitch },
			textTool: tools.text,
			basePath: base,
			onObjectMouseDown: objectInteractionController.objectMouseDown,
			onObjectClick: objectInteractionController.objectClick,
			onTextMouseDown: objectInteractionController.textMouseDown,
			beginSelectionMove: collectDraggingSelection
		});
	}

	// Trigger D3 render on state changes
	$effect(() => {
		trackTopoRenderDependencies({
			topo: editor.topo,
			currentRoutePoints,
			currentOutlinePoints,
			brushPreview,
			baseWidth: editor.viewport.baseWidth,
			baseHeight: editor.viewport.baseHeight
		});

		// Map these as dependencies too
		void {
			active: editor.ui.activeTool,
			selectedRoute: editor.ui.selectedRouteId,
			selectedPitch: editor.ui.selectedPitchId,
			selectedVariant: editor.ui.selectedVariantId,
			drawingTarget,
			selectedOutline: editor.ui.selectedOutlineId,
			selectedFixpoint: editor.ui.selectedFixpointId,
			selectedText: editor.ui.selectedTextLabelId,
			selectedImage: editor.ui.selectedImageId,
			textDraft: tools.text.editingValue,
			textDraftPosition: tools.text.editingPosition,
			textDraftStyle: [
				tools.text.fontSize2D,
				tools.text.color,
				tools.text.fontWeight,
				tools.text.textAlign2D
			],
			selectedItems: editor.selectedItems.size,
			selectedRoutePoints: editor.selectedRoutePoints.size,
			selectionInteraction: editor.interaction?.kind,
			transform: editor.viewport.transform,
			base: editor.viewport,
			routeHover: tools.route.hoverPoint,
			routeSnapKind: tools.route.hoverSnapKind,
			routeCurve: [tools.route.curveEnabled, tools.route.curveTension],
			multipitchHover: tools.multipitch.hoverPoint,
			multipitchSnapKind: tools.multipitch.hoverSnapKind,
			backgroundOpacity: editor.ui.backgroundOpacity,
			previewMode: editor.ui.previewMode,
			layers: [
				editor.ui.layers.background.visible,
				editor.ui.layers.images.visible,
				editor.ui.layers.images.locked,
				editor.ui.layers.outlines.visible,
				editor.ui.layers.outlines.locked,
				editor.ui.layers.routes.visible,
				editor.ui.layers.routes.locked,
				editor.ui.layers.symbols.visible,
				editor.ui.layers.symbols.locked,
				editor.ui.layers.text.visible,
				editor.ui.layers.text.locked
			]
		};

		updateD3Rendering();
	});

	let canvasCursorClass = $derived(
		canvasInput.isPanning
			? 'cursor-grabbing'
			: canvasInput.spacePanActive
				? 'cursor-grab'
				: editor.ui.previewMode
					? 'cursor-default'
					: editor.ui.activeTool === 'select'
						? 'cursor-default'
						: editor.ui.activeTool === 'text'
							? 'cursor-text'
							: editor.ui.activeTool === 'eraser'
								? 'cursor-cell'
								: 'cursor-crosshair'
	);
</script>

<div
	data-testid="topo-2d-editor"
	data-photo-viewport
	class="relative h-full w-full overflow-hidden bg-warm-white"
	style="touch-action: none;"
	ondragover={handleCanvasDragOver}
	ondragleave={handleCanvasDragLeave}
	ondrop={handleCanvasDrop}
	role="region"
	aria-label={$_('editor.topo_editor')}
>
	<svg
		data-testid="topo-2d-canvas"
		bind:this={svgElement}
		viewBox="0 0 {editor.viewport.baseWidth} {editor.viewport.baseHeight}"
		preserveAspectRatio="xMidYMid meet"
		class={`h-full w-full ${canvasCursorClass}`}
		style="touch-action: none;"
		role="application"
		aria-label={$_('editor.topo_editor')}
	>
		<g bind:this={gElement}></g>
	</svg>
	{@render children?.()}
	{#if editor.ui.activeTool === 'photo' && !editor.ui.previewMode}
		<PhotoTools {editor} />
	{/if}
	{#if isFileDragOver}
		<div
			class="pointer-events-none absolute inset-4 z-40 flex items-center justify-center rounded-sm border-2 border-dashed border-creator-blue bg-creator-blue/10 backdrop-blur-[1px]"
		>
			<div class="panel flex items-center gap-2.5 bg-white px-4 py-3 shadow-panel">
				<i class="fa-solid fa-image text-lg text-creator-blue" aria-hidden="true"></i>
				<span class="text-sm font-semibold text-near-black">{$_('ui.drop_image_on_canvas')}</span>
			</div>
		</div>
	{/if}
</div>
