<script lang="ts">
	import ToolPalette2D from '$lib/components/editor/2d/ToolPalette2D.svelte';
	import {
		createTopo2DEditorState,
		provideTopo2DEditorState
	} from '$lib/state/topo-2d-editor-state.svelte.ts';
	import { useDraftEditor, topoDraftAdapter } from '$lib/components/editor/use-draft-editor.svelte';
	import Topo2DEditor from '$lib/components/editor/2d/Topo2DEditor.svelte';
	import OutlineToolOptions from '$lib/components/editor/tools/OutlineToolOptions.svelte';
	import SelectToolOptions from '$lib/components/editor/tools/SelectToolOptions.svelte';
	import PathDrawingOptions from '$lib/components/editor/tools/PathDrawingOptions.svelte';
	import {
		createOutlineGridOptionsLogic,
		createSelectedOutlineCurveLogic,
		createSelectedOutlineStyleLogic
	} from '$lib/components/editor/tools/outline-tool-options-logic.ts';
	import { createPathDrawingOptionsLogic } from '$lib/components/editor/tools/path-drawing-logic.ts';
	import TextToolOptions from '$lib/components/editor/tools/TextToolOptions.svelte';
	import type { TextTool } from '$lib/components/editor/tools/TextTool.svelte.ts';
	import ToolOptions from '$lib/components/editor/tools/ToolOptions.svelte';
	import TopoPropertiesPanel from '$lib/components/editor/TopoPropertiesPanel.svelte';
	import { authState } from '$lib/api/auth.svelte.ts';
	import { publishTopoDocument } from '$lib/assets/js/publish-draft-assets';
	import { resolveTopoSavePath } from '$lib/assets/js/topo-save-path.ts';
	import { topoSymbols } from '@vorstieg/topo-renderer';
	import { _ } from 'svelte-i18n';
	import { browser } from '$app/environment';
	import { untrack } from 'svelte';
	import { isMobileViewport } from '$lib/assets/js/mobile-utils.ts';
	import { RouteTool } from '$lib/components/editor/tools/RouteTool.svelte.ts';
	import { OutlineTool } from '$lib/components/editor/tools/OutlineTool.svelte.ts';
	import { loadImageFileAsDataUrl } from '$lib/components/editor/2d/background-image-utils.ts';

	let { entryPath = null }: { entryPath?: string | null } = $props();
	const initialEntryPath = untrack(() => entryPath);
	const editorState = provideTopo2DEditorState(createTopo2DEditorState());
	let customIconFileInput = $state<HTMLInputElement | null>(null);
	let toolOptionsOpen = $state(false);
	let showMapModal = $state(false);
	let editor2D = $state<ReturnType<typeof Topo2DEditor> | null>(null);
	let routeTool = $derived.by(() => {
		const tool = editor2D?.getCurrentTool();
		return tool instanceof RouteTool ? tool : null;
	});
	let outlineTool = $derived.by(() => {
		const tool = editor2D?.getCurrentTool();
		return tool instanceof OutlineTool ? tool : null;
	});
	let saveStatus = $state<'idle' | 'success' | 'error' | undefined>();
	let saveError = $state<string | undefined>();
	let outlineSimplifyTolerancePx = $state(2);
	let outlineSimplifySummary = $state('');
	let outlineEditTool = $derived(editor2D?.getOutlineEditTool?.() || null);
	let lastOpenedOutlineEditId = $state<string | number | null>(null);
	let isEditingSelectedPath = $derived.by(() => {
		if (editorState.ui.activeTool !== 'select') return false;

		const { selectedOutlineId, selectedRouteId, selectedPitchId, selectedVariantId } =
			editorState.ui;
		if (selectedOutlineId != null)
			return selectedRouteId == null && editorState.selectedItems.size === 1;
		if (selectedRouteId == null) return false;

		const hasNestedPath = (selectedPitchId != null) !== (selectedVariantId != null);
		return (
			editorState.selectedItems.size === (hasNestedPath ? 2 : 1) &&
			editorState.selectedItems.has(`route:${selectedRouteId}`)
		);
	});
	const outlineEditGridActions = createOutlineGridOptionsLogic(() => outlineEditTool, {
		maxGridSize: 0.25
	});
	let selectedOutline = $derived(
		editorState.topo.outlines.find(
			(outline) => String(outline.id) === String(editorState.ui.selectedOutlineId)
		) || null
	);
	let selectedRoute = $derived(
		editorState.topo.routes.find(
			(route) => String(route.id) === String(editorState.ui.selectedRouteId)
		) || null
	);
	let routeEditTool = $derived(editor2D?.getRouteEditTool?.() || null);
	const outlineCurveActions = createSelectedOutlineCurveLogic(
		() => outlineEditTool,
		() => editorState.ui.selectedOutlineId
	);
	const outlineStyleActions = createSelectedOutlineStyleLogic(
		() => outlineEditTool,
		() => editorState.ui.selectedOutlineId
	);
	const routeDrawingActions = createPathDrawingOptionsLogic({
		getGridTool: () => routeTool,
		getCurveTarget: () => routeTool,
		updateCurve: (tool, changes) => {
			if (changes.enabled !== undefined) tool.curveEnabled = changes.enabled;
			if (changes.tension !== undefined) tool.curveTension = changes.tension;
		}
	});

	$effect(() => {
		const selectionId = editorState.ui.selectedOutlineId || editorState.ui.selectedRouteId;
		if (!isEditingSelectedPath) {
			lastOpenedOutlineEditId = null;
			return;
		}
		// Selecting a route should keep the inspector open and must not replace it
		// with the route tool-options sheet. Route options remain available via the toolbar.
		if (editorState.ui.selectedRouteId != null) return;
		if (editorState.ui.selectedOutlineId != null && browser && isMobileViewport()) {
			lastOpenedOutlineEditId = null;
			return;
		}
		if (selectionId === lastOpenedOutlineEditId) return;
		toolOptionsOpen = true;
		lastOpenedOutlineEditId = selectionId;
	});
	let lastOpenedImageId = $state<string | number | null>(null);
	$effect(() => {
		const imageId = editorState.ui.selectedImageId;
		if (!imageId || editorState.ui.activeTool !== 'select' || (browser && isMobileViewport())) {
			lastOpenedImageId = null;
			return;
		}
		if (imageId === lastOpenedImageId) return;
		toolOptionsOpen = true;
		lastOpenedImageId = imageId;
	});

	let hasVisibleToolOptions = $derived.by(() => {
		if (editorState.ui.previewMode || !toolOptionsOpen) return false;
		if (editorState.ui.activeTool === 'select')
			return (
				isEditingSelectedPath ||
				Boolean(editorState.selectedSymbolInstance) ||
				Boolean(editorState.selectedImageInstance)
			);
		return ['outline', 'text', 'route', 'multipitch', 'symbol', 'fixpoint'].includes(
			editorState.ui.activeTool
		);
	});
	const FEATURE_GROUPS: Array<{ id: string; labelKey: string; ids: string[] }> = [
		{
			id: 'rock',
			labelKey: 'ui.symbol_group_rock',
			ids: [
				'crack',
				'corner',
				'chimney',
				'arete',
				'overhang',
				'roof',
				'slab',
				'cave',
				'chockstone',
				'ledge',
				'band',
				'ramp',
				'gully',
				'shoulder'
			]
		},
		{
			id: 'terrain',
			labelKey: 'ui.symbol_group_terrain',
			ids: [
				'tree',
				'leaf-tree',
				'needle-tree',
				'dwarf-pine',
				'grass',
				'rubble',
				'snow',
				'cornice',
				'water-streak'
			]
		},
		{
			id: 'route',
			labelKey: 'ui.symbol_group_route',
			ids: ['crux', 'fixed-cable', 'bivouac', 'variant', 'visible-route', 'hidden-route']
		}
	];
	let activeSymbols = $derived(
		topoSymbols.filter(
			(symbol) =>
				symbol.type === (editorState.ui.activeTool === 'fixpoint' ? 'fixpoint' : 'feature')
		)
	);
	let groupedActiveSymbols = $derived.by(() => {
		if (editorState.ui.activeTool === 'fixpoint') {
			return [{ id: 'fixpoints', labelKey: 'ui.symbol_group_fixpoints', symbols: activeSymbols }];
		}
		const byId = new Map(activeSymbols.map((s) => [s.id, s]));
		const used = new Set<string>();
		const groups = FEATURE_GROUPS.map((group) => {
			const symbols = group.ids
				.map((id) => {
					const found = byId.get(id);
					if (found) used.add(id);
					return found;
				})
				.filter((s): s is (typeof activeSymbols)[number] => Boolean(s));
			return { id: group.id, labelKey: group.labelKey, symbols };
		}).filter((g) => g.symbols.length > 0);
		const remaining = activeSymbols.filter((s) => !used.has(s.id));
		if (remaining.length > 0) {
			groups.push({ id: 'other', labelKey: 'ui.symbol_group_other', symbols: remaining });
		}
		return groups;
	});
	let selectedSymbolActions = $derived.by(() => {
		const sym = editorState.selectedSymbolInstance;
		if (!sym) return null;
		return {
			rotateBy: (degrees: number) =>
				editorState.updateFixpoint(sym.id, {
					rotation2D: (((sym.rotation2D || 0) + degrees) % 360 + 360) % 360
				}),
			flip: (axis: 'x' | 'y') => editorState.flipSymbol(sym.id, axis),
			reset: () => editorState.resetSymbolTransform(sym.id)
		};
	});
	let selectedImageActions = $derived.by(() => {
		const img = editorState.selectedImageInstance;
		if (!img) return null;
		return {
			update: (changes: Partial<typeof img>) => editorState.updateOverlayImage(img.id, changes),
			reorder: (direction: 'forward' | 'backward' | 'front' | 'back') =>
				editorState.reorderOverlayImage(img.id, direction),
			rotateBy: (degrees: number) =>
				editorState.updateOverlayImage(img.id, {
					rotation2D: (((img.rotation2D || 0) + degrees) % 360 + 360) % 360
				}),
			flip: (axis: 'x' | 'y') => editorState.flipOverlayImage(img.id, axis),
			reset: () => editorState.resetOverlayImageTransform(img.id),
			remove: () => editorState.removeOverlayImage(img.id)
		};
	});

	async function handleUploadCustomIcon(event: Event & { currentTarget: HTMLInputElement }) {
		const file = event.currentTarget.files?.[0];
		event.currentTarget.value = '';
		if (!file) return;
		try {
			const { dataUrl, aspectRatio } = await loadImageFileAsDataUrl(file);
			const ratio = Number.isFinite(aspectRatio) && aspectRatio > 0 ? aspectRatio : 1;
			const baseSize = 36;
			const width = ratio >= 1 ? baseSize : Math.max(16, Math.round(baseSize * ratio));
			const height = ratio >= 1 ? Math.max(16, Math.round(baseSize / ratio)) : baseSize;
			const name = file.name.replace(/\.[^.]+$/, '') || $_('ui.custom_icon_default_name');
			const id = editorState.addCustomIcon({ name, icon: dataUrl, width, height });
			if (id) editorState.ui.selectedSymbol = id;
		} catch {
			alert($_('ui.image_load_error'));
		}
	}

	useDraftEditor({
		mode: '2d',
		entryPath: initialEntryPath,
		adapter: topoDraftAdapter(editorState, '2d')
	});

	async function saveTopo() {
		// Require authentication
		if (!authState.requireAuth(() => saveTopo())) return;

		try {
			editorState.mutateDocument((topo) => {
				topo.date = topo.date || new Date().toISOString().split('T')[0];
				topo.updated = new Date().toISOString().split('T')[0];
			});

			let topoToSave = editorState.getSaveSnapshot();

			const fileName = resolveTopoSavePath(editorState.ui, initialEntryPath);
			if (typeof fileName !== 'string' || !fileName)
				throw new Error($_('editor.topo_file_path_is_unavailable'));
			editorState.ui.topoFileName = fileName;
			await publishTopoDocument(fileName, topoToSave);
			editorState.markSaved();

			saveStatus = 'success';
			setTimeout(() => {
				if (saveStatus === 'success') saveStatus = 'idle';
			}, 3000);
		} catch (err) {
			console.error('Save failed:', err);
			saveStatus = 'error';
			saveError = err instanceof Error ? err.message : String(err);
		}
	}

	function simplifySelectedOutline() {
		const result = editor2D?.simplifySelectedOutline(outlineSimplifyTolerancePx);
		if (!result) return;
		outlineSimplifySummary = result.changed
			? $_('editor.outline_simplified', {
					values: {
						before: result.previousPointCount,
						after: result.pointCount,
						tolerance: result.tolerance
					}
				})
			: $_('editor.outline_unchanged', { values: { tolerance: result.tolerance } });
	}
</script>

<Topo2DEditor {editorState} bind:this={editor2D}>
	{#if hasVisibleToolOptions && editorState.ui.activeTool === 'outline'}
		<OutlineToolOptions
			{outlineTool}
			bind:selectedOutlineStyle={editorState.ui.selectedOutlineStyle}
			onClose={() => (toolOptionsOpen = false)}
		/>
	{/if}
</Topo2DEditor>

{#if editorState.ui.previewMode}
	<div
		data-testid="topo-preview-bar"
		class="fixed top-3 right-3 z-50 flex items-center gap-1.5 rounded-sm border border-black/15 bg-white px-2.5 py-1.5 shadow-panel"
	>
		<span class="mr-1 text-xs font-bold text-near-black">{$_('ui.preview_mode_badge')}</span>
		<button
			type="button"
			onclick={() => editorState.toggleLayerVisible('background')}
			class="rounded-sm border border-black/15 bg-warm-white px-2 py-1 text-[11px] font-semibold text-near-black hover:border-creator-blue/40 hover:text-creator-blue"
		>
			<i
				class={`fa-solid ${editorState.ui.layers.background.visible ? 'fa-eye' : 'fa-eye-slash'} mr-1 opacity-70`}
			></i>
			{$_('ui.photo')}
		</button>
		<button
			type="button"
			onclick={() => editor2D?.exportSvg(editorState.ui.layers.background.visible)}
			class="rounded-sm border border-black/15 bg-warm-white px-2 py-1 text-[11px] font-semibold text-near-black hover:border-creator-blue/40 hover:text-creator-blue"
		>
			SVG
		</button>
		<button
			type="button"
			onclick={() => editor2D?.exportPng(editorState.ui.layers.background.visible)}
			class="rounded-sm border border-black/15 bg-warm-white px-2 py-1 text-[11px] font-semibold text-near-black hover:border-creator-blue/40 hover:text-creator-blue"
		>
			PNG
		</button>
		<button
			type="button"
			onclick={() => editor2D?.exportPdf(editorState.ui.layers.background.visible)}
			class="rounded-sm border border-black/15 bg-warm-white px-2 py-1 text-[11px] font-semibold text-near-black hover:border-creator-blue/40 hover:text-creator-blue"
		>
			PDF
		</button>
		<button
			type="button"
			data-testid="topo-preview-toggle"
			onclick={() => editorState.setPreviewMode(false)}
			class="rounded-sm bg-creator-blue px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-creator-blue-active"
		>
			{$_('ui.exit_preview')}
		</button>
	</div>
{:else}
<ToolPalette2D
	bind:activeTool={editorState.ui.activeTool}
	bind:toolOptionsOpen
	bind:selectedSymbol={editorState.ui.selectedSymbol}
	hasPendingChanges={editorState.hasPendingChanges}
	onFinishRoute={() => editor2D?.finalize()}
	onCancelAction={() => editor2D?.cancel()}
	onUndo={() => editor2D?.undo()}
	onRedo={() => editor2D?.redo()}
	onExport={saveTopo}
	status={saveStatus}
	errorMessage={saveError}
/>
{#if hasVisibleToolOptions}
	{#if editorState.ui.activeTool === 'text'}
		<TextToolOptions
			textTool={editor2D?.getCurrentTool?.() as TextTool | undefined}
			open={toolOptionsOpen}
			onClose={() => (toolOptionsOpen = false)}
		/>
	{:else if ['route', 'multipitch'].includes(editorState.ui.activeTool)}
		<ToolOptions
			title={$_(`ui.${editorState.ui.activeTool === 'multipitch' ? 'multipitch' : 'route'}`)}
			open={toolOptionsOpen}
			onClose={() => (toolOptionsOpen = false)}
		>
			<PathDrawingOptions
				snapToGrid={routeTool?.snapToGrid}
				gridSize={routeTool?.gridSize}
				curveEnabled={routeTool?.curveEnabled}
				curveTension={routeTool?.curveTension}
				curveLabel={$_('ui.curved_path')}
				onToggleSnapToGrid={routeDrawingActions.toggleSnapToGrid}
				onGridSizeChange={routeDrawingActions.setGridSize}
				onCurveEnabledChange={routeDrawingActions.setCurveEnabled}
				onCurveTensionChange={routeDrawingActions.setCurveTension}
			/>
			<label class="flex cursor-pointer items-center justify-between gap-3 text-xs font-medium text-near-black">
				<span>{$_('ui.snap_routes_to_anchors')}</span>
				<input
					type="checkbox"
					bind:checked={editorState.ui.snapRoutesToAnchors}
					class="accent-creator-blue"
				/>
			</label>
			<label class="flex cursor-pointer items-center justify-between gap-3 text-xs font-medium text-near-black">
				<span>{$_('ui.snap_routes_to_vertices')}</span>
				<input
					type="checkbox"
					bind:checked={editorState.ui.snapRoutesToVertices}
					class="accent-creator-blue"
				/>
			</label>
			<p class="text-[10px] leading-snug text-warm-gray-500">
				{$_('ui.route_drawing_shortcuts_hint')}
			</p>
		</ToolOptions>
	{:else if ['symbol', 'fixpoint'].includes(editorState.ui.activeTool)}
		<ToolOptions
			title={$_(`ui.${editorState.ui.activeTool}`)}
			open={toolOptionsOpen}
			onClose={() => (toolOptionsOpen = false)}
		>
			<div class="max-h-[60vh] space-y-3 overflow-y-auto pr-0.5 custom-scrollbar">
				{#if editorState.ui.activeTool === 'symbol'}
					<div class="space-y-1.5 border-b border-black/10 pb-2.5" data-testid="custom-icons-section">
						<div class="flex items-center justify-between gap-2">
							<p class="text-[10px] font-bold uppercase tracking-wider text-warm-gray-500">
								{$_('ui.custom_icons')}
							</p>
							<button
								type="button"
								data-testid="upload-custom-icon-btn"
								onclick={() => customIconFileInput?.click()}
								class="flex items-center gap-1 rounded-sm border border-creator-blue/30 bg-creator-blue/5 px-1.5 py-0.5 text-[10px] font-semibold text-creator-blue hover:bg-creator-blue hover:text-white transition-none"
							>
								<i class="fa-solid fa-plus text-[9px]"></i>
								<span>{$_('ui.upload_icon')}</span>
							</button>
						</div>
						{#if (editorState.topo.customIcons || []).length > 0}
							<div class="grid grid-cols-3 gap-1">
								{#each editorState.topo.customIcons || [] as custom (custom.id)}
									{@const isChosen = editorState.ui.selectedSymbol === custom.id}
									<div class="relative group">
										<button
											type="button"
											data-testid={`custom-icon-tile-${custom.id}`}
											class={`flex w-full flex-col items-center justify-center gap-1 rounded-sm border px-1 py-1.5 transition-none ${
												isChosen
													? 'border-creator-blue bg-creator-blue text-white'
													: 'border-black/10 bg-warm-white text-near-black hover:border-creator-blue/40 hover:bg-white'
											}`}
											onclick={() => (editorState.ui.selectedSymbol = custom.id)}
											title={custom.name}
											aria-label={custom.name}
										>
											<img src={custom.icon} alt="" class="h-5 w-5 object-contain" />
											<span class="w-full truncate text-center text-[9px] leading-tight font-medium">
												{custom.name}
											</span>
										</button>
										<button
											type="button"
											onclick={(event) => {
												event.stopPropagation();
												editorState.removeCustomIcon(custom.id);
											}}
											title={$_('ui.remove')}
											aria-label={`${$_('ui.remove')} ${custom.name}`}
											class="absolute -top-1 -right-1 hidden h-4 w-4 items-center justify-center rounded-full bg-near-black text-[8px] text-white hover:bg-rose-600 group-hover:flex"
										>
											<i class="fa-solid fa-xmark"></i>
										</button>
									</div>
								{/each}
							</div>
						{:else}
							<p class="text-[10px] text-warm-gray-400">{$_('ui.custom_icons_empty_hint')}</p>
						{/if}
					</div>
				{/if}

				{#each groupedActiveSymbols as group (group.id)}
					<div class="space-y-1.5">
						<p class="text-[10px] font-bold uppercase tracking-wider text-warm-gray-500">
							{$_(group.labelKey)}
						</p>
						<div class="grid grid-cols-3 gap-1">
							{#each group.symbols as symbol}
								{@const isChosen = editorState.ui.selectedSymbol === symbol.id}
								<button
									type="button"
									class={`flex flex-col items-center justify-center gap-1 rounded-sm border px-1 py-1.5 transition-none ${
										isChosen
											? 'border-creator-blue bg-creator-blue text-white'
											: 'border-black/10 bg-warm-white text-near-black hover:border-creator-blue/40 hover:bg-white'
									}`}
									onclick={() => (editorState.ui.selectedSymbol = symbol.id)}
									title={$_(`topo.fixpoints.${symbol.id}`)}
									aria-label={$_(`topo.fixpoints.${symbol.id}`)}
								>
									<img
										src={symbol.icon}
										alt=""
										class={`h-5 w-5 object-contain ${isChosen ? 'brightness-0 invert' : ''}`}
									/>
									<span class="w-full truncate text-center text-[9px] leading-tight font-medium">
										{$_(`topo.fixpoints.${symbol.id}`)}
									</span>
								</button>
							{/each}
						</div>
					</div>
				{/each}
			</div>
		</ToolOptions>
	{:else if editorState.ui.activeTool === 'select'}
		<SelectToolOptions
			selectedOutlineId={isEditingSelectedPath ? editorState.ui.selectedOutlineId : null}
			selectedRoute={isEditingSelectedPath &&
				selectedRoute && {
					...selectedRoute,
					routeEditTool,
					onCurveChange: (changes) =>
						editorState.updateRoute(selectedRoute.id, {
							curve: { enabled: false, tension: 0.45, ...(selectedRoute.curve || {}), ...changes }
						}),
					onReverse: () => editorState.reverseRoute(selectedRoute.id),
					onAddBelay: () => editorState.addBelayAtRouteTop(selectedRoute.id)
				}}
			selectedSymbol={!isEditingSelectedPath ? editorState.selectedSymbolInstance : null}
			symbolActions={selectedSymbolActions}
			selectedImage={!isEditingSelectedPath && !editorState.selectedSymbolInstance
				? editorState.selectedImageInstance
				: null}
			imageActions={selectedImageActions}
			{selectedOutline}
			{outlineEditTool}
			outlineGridActions={outlineEditGridActions}
			{outlineCurveActions}
			{outlineStyleActions}
			onReorderOutline={selectedOutline
				? (direction) => editorState.reorderOutline(selectedOutline.id, direction)
				: null}
			bind:simplifyTolerancePx={outlineSimplifyTolerancePx}
			simplifySummary={outlineSimplifySummary}
			onSimplify={simplifySelectedOutline}
			onClose={() => (toolOptionsOpen = false)}
		/>
	{/if}
{/if}

<TopoPropertiesPanel
	bind:showMapModal
	bind:drawingTarget={editorState.ui.drawingTarget}
	bind:activeTool={editorState.ui.activeTool}
	bind:toolOptionsOpen
	onExportSvg={(includeBg) => editor2D?.exportSvg(includeBg)}
	onExportPng={(includeBg) => editor2D?.exportPng(includeBg)}
	onExportPdf={(includeBg) => editor2D?.exportPdf(includeBg)}
/>
{/if}

<input
	type="file"
	bind:this={customIconFileInput}
	onchange={handleUploadCustomIcon}
	accept="image/svg+xml,image/png,image/webp,image/jpeg"
	hidden
/>
