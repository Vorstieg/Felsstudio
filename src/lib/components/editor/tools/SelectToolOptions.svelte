<script lang="ts">
	import ToolOptions from './ToolOptions.svelte';
	import PathDrawingOptions from './PathDrawingOptions.svelte';
	import { createPathDrawingOptionsLogic } from './path-drawing-logic.ts';
	import { OUTLINE_FILL_COLORS, OUTLINE_STYLES } from './OutlineTool.svelte.ts';
	import { _ } from 'svelte-i18n';
	import type { RouteEditTool } from './RouteEditTool.svelte.ts';
	import type { OutlineDraft } from '$lib/assets/js/outline-geometry.ts';
	import type { FixPoint } from '@vorstieg/fels-types/types';
	import type { TopoOverlayImage } from '$lib/state/topo-2d-editor-initial-state.ts';
	type Curve = { enabled?: boolean; tension?: number };
	type Route = {
		routeEditTool?: RouteEditTool | null;
		curve?: Curve | null;
		onCurveChange?: (_changes: Curve) => void;
		onReverse?: () => void;
		onAddBelay?: () => void;
	};
	type GridActions = { toggleSnapToGrid: () => void; setGridSize: (_value: unknown) => void };
	type CurveActions = {
		setCurveEnabled: (_enabled: boolean) => void;
		setCurveTension: (_value: unknown) => void;
	};
	type StyleActions = {
		setLineStyle: (_lineStyle: string) => void;
		setFillColor: (_color: string | null, _opacity?: number) => void;
	};
	type SymbolActions = {
		rotateBy: (_degrees: number) => void;
		flip: (_axis: 'x' | 'y') => void;
		reset: () => void;
	};
	type ImageActions = {
		update: (_changes: Partial<TopoOverlayImage>) => void;
		reorder: (_direction: 'forward' | 'backward' | 'front' | 'back') => void;
		rotateBy: (_degrees: number) => void;
		flip: (_axis: 'x' | 'y') => void;
		reset: () => void;
		remove: () => void;
	};

	let {
		selectedOutlineId = null,
		selectedRoute = null,
		selectedSymbol = null,
		symbolActions = null,
		selectedImage = null,
		imageActions = null,
		outlineEditTool = null,
		outlineGridActions,
		selectedOutline = null,
		outlineCurveActions,
		outlineStyleActions,
		onReorderOutline = null,
		simplifyTolerancePx = $bindable(2),
		simplifySummary = '',
		onSimplify = () => {},
		onClose = () => {}
	}: {
		selectedOutlineId?: string | number | null;
		selectedRoute?: Route | false | null;
		selectedSymbol?: FixPoint | null;
		symbolActions?: SymbolActions | null;
		selectedImage?: TopoOverlayImage | null;
		imageActions?: ImageActions | null;
		outlineEditTool?: { snapToGrid: boolean; gridSize: number } | null;
		outlineGridActions?: GridActions | null;
		selectedOutline?: OutlineDraft | null;
		outlineCurveActions?: CurveActions | null;
		outlineStyleActions?: StyleActions | null;
		onReorderOutline?: ((_direction: 'forward' | 'backward' | 'front' | 'back') => void) | null;
		simplifyTolerancePx?: number;
		simplifySummary?: string;
		onSimplify?: () => void;
		onClose?: (() => void) | null;
	} = $props();

	const routePathActions = createPathDrawingOptionsLogic<RouteEditTool, Route>({
		getGridTool: () => (selectedRoute && selectedRoute.routeEditTool) || null,
		getCurveTarget: () => selectedRoute || null,
		updateCurve: (route, changes) => route.onCurveChange?.(changes)
	});

	function fillSwatchStyle(color: (typeof OUTLINE_FILL_COLORS)[number]): string {
		if (color.value == null) {
			return 'background-color: #fff; background-image: linear-gradient(45deg, #d1d5db 25%, transparent 25%), linear-gradient(-45deg, #d1d5db 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #d1d5db 75%), linear-gradient(-45deg, transparent 75%, #d1d5db 75%); background-size: 8px 8px; background-position: 0 0, 0 4px, 4px -4px, -4px 0; border: 1px solid #9ca3af;';
		}
		return `background-color: ${color.value}; border: 1px solid #9ca3af;`;
	}
</script>

{#if selectedOutlineId != null}
	<ToolOptions title={$_('editor.outline_tools')} open={true} {onClose}>
		<div class="flex flex-col gap-2">
			<label for="selected-outline-type" class="text-xs font-medium text-warm-gray-600"
				>{$_('ui.outline_type')}</label
			>
			<select
				id="selected-outline-type"
				value={selectedOutline?.lineStyle || 'rock'}
				onchange={(event) => outlineStyleActions?.setLineStyle(event.currentTarget.value)}
				class="h-8 rounded-sm border border-black/15 bg-white px-2 text-xs text-near-black outline-none"
			>
				{#each OUTLINE_STYLES as style}
					<option value={style.id}>{$_(style.labelKey)}</option>
				{/each}
			</select>
		</div>
		<div class="flex flex-col gap-2">
			<p class="text-xs font-medium text-warm-gray-600">{$_('ui.fill_color')}</p>
			<div class="grid grid-cols-5 gap-1">
				{#each OUTLINE_FILL_COLORS as color}
					<button
						type="button"
						class="relative h-6 w-6 overflow-hidden rounded-sm transition-none {selectedOutline?.fillColor ===
						color.value
							? 'shadow-[inset_0_0_0_2px_var(--color-creator-blue)]'
							: ''}"
						style={fillSwatchStyle(color)}
						onclick={() =>
							outlineStyleActions?.setFillColor(color.value, color.opacity ?? undefined)}
						title={$_(color.labelKey)}
						aria-label={$_(color.labelKey)}
					>
						{#if color.value == null}<span
								class="absolute left-1/2 top-0 h-full w-0.5 -rotate-45 bg-red-500"
							></span>{/if}
					</button>
				{/each}
			</div>
		</div>
		<div class="flex flex-col gap-2">
			<PathDrawingOptions
				snapToGrid={outlineEditTool?.snapToGrid}
				gridSize={outlineEditTool?.gridSize}
				gridSizeMax={0.25}
				gridSizeStep={0.005}
				curveEnabled={selectedOutline?.curve?.enabled || false}
				curveTension={selectedOutline?.curve?.tension ?? 0.5}
				onToggleSnapToGrid={outlineGridActions?.toggleSnapToGrid}
				onGridSizeChange={outlineGridActions?.setGridSize}
				onCurveEnabledChange={outlineCurveActions?.setCurveEnabled}
				onCurveTensionChange={outlineCurveActions?.setCurveTension}
			/>
			<label class="text-xs font-medium text-warm-gray-600" for="outline-simplify-tolerance">
				{$_('editor.simplify_selected_outline')}
			</label>
			<div class="grid grid-cols-[1fr_auto] gap-1 items-center">
				<input
					id="outline-simplify-tolerance"
					bind:value={simplifyTolerancePx}
					type="number"
					min="0.5"
					step="0.5"
					class="input-studio w-full"
					aria-label={$_('editor.simplification_tolerance_in_pixels')}
				/>
				<button
					type="button"
					class="px-2 py-1 rounded-sm border border-black/15 bg-white text-ui-label text-warm-gray-500"
					onclick={onSimplify}>{$_('editor.simplify')}</button
				>
			</div>
			<p class="text-[10px] text-warm-gray-400">
				{$_('editor.outline_simplify_hint')}
			</p>
			{#if onReorderOutline}
				<div class="flex flex-col gap-1.5 border-t border-black/10 pt-2">
					<p class="text-xs font-medium text-warm-gray-600">{$_('ui.layer_order')}</p>
					<div class="grid grid-cols-4 gap-1">
						<button
							type="button"
							class="rounded-sm border border-black/15 bg-white px-1.5 py-1 text-[10px] font-semibold text-near-black hover:border-creator-blue/40 hover:text-creator-blue"
							onclick={() => onReorderOutline('back')}
							title={$_('ui.send_to_back')}
						>
							<i class="fa-solid fa-angles-down"></i>
						</button>
						<button
							type="button"
							class="rounded-sm border border-black/15 bg-white px-1.5 py-1 text-[10px] font-semibold text-near-black hover:border-creator-blue/40 hover:text-creator-blue"
							onclick={() => onReorderOutline('backward')}
							title={$_('ui.send_backward')}
						>
							<i class="fa-solid fa-angle-down"></i>
						</button>
						<button
							type="button"
							class="rounded-sm border border-black/15 bg-white px-1.5 py-1 text-[10px] font-semibold text-near-black hover:border-creator-blue/40 hover:text-creator-blue"
							onclick={() => onReorderOutline('forward')}
							title={$_('ui.bring_forward')}
						>
							<i class="fa-solid fa-angle-up"></i>
						</button>
						<button
							type="button"
							class="rounded-sm border border-black/15 bg-white px-1.5 py-1 text-[10px] font-semibold text-near-black hover:border-creator-blue/40 hover:text-creator-blue"
							onclick={() => onReorderOutline('front')}
							title={$_('ui.bring_to_front')}
						>
							<i class="fa-solid fa-angles-up"></i>
						</button>
					</div>
				</div>
			{/if}
			{#if simplifySummary}
				<p class="text-[10px] text-warm-gray-500">{simplifySummary}</p>
			{/if}
		</div>
	</ToolOptions>
{:else if selectedRoute}
	<ToolOptions title={$_('editor.route_tools')} open={true} {onClose}>
		<PathDrawingOptions
			snapToGrid={selectedRoute.routeEditTool?.snapToGrid}
			gridSize={selectedRoute.routeEditTool?.gridSize}
			onToggleSnapToGrid={routePathActions.toggleSnapToGrid}
			onGridSizeChange={routePathActions.setGridSize}
			curveEnabled={selectedRoute.curve?.enabled || false}
			curveTension={selectedRoute.curve?.tension ?? 0.45}
			curveLabel={$_('ui.curved_path')}
			onCurveEnabledChange={routePathActions.setCurveEnabled}
			onCurveTensionChange={routePathActions.setCurveTension}
		/>
		{#if selectedRoute.onReverse || selectedRoute.onAddBelay}
			<div class="flex flex-wrap gap-1.5 border-t border-black/10 pt-2">
				{#if selectedRoute.onReverse}
					<button
						type="button"
						class="flex-1 rounded-sm border border-black/15 bg-white px-2 py-1 text-[10px] font-semibold text-near-black hover:border-creator-blue/40 hover:text-creator-blue"
						onclick={selectedRoute.onReverse}
					>
						<i class="fa-solid fa-arrows-up-down mr-1 opacity-70"></i>{$_('ui.reverse_route')}
					</button>
				{/if}
				{#if selectedRoute.onAddBelay}
					<button
						type="button"
						class="flex-1 rounded-sm border border-black/15 bg-white px-2 py-1 text-[10px] font-semibold text-near-black hover:border-creator-blue/40 hover:text-creator-blue"
						onclick={selectedRoute.onAddBelay}
					>
						<i class="fa-solid fa-circle-dot mr-1 opacity-70"></i>{$_('ui.add_belay_top')}
					</button>
				{/if}
			</div>
		{/if}
	</ToolOptions>
{:else if selectedSymbol && symbolActions}
	<ToolOptions title={$_('ui.symbol_transform')} open={true} {onClose}>
		<div class="grid grid-cols-2 gap-1.5">
			<button
				type="button"
				class="rounded-sm border border-black/15 bg-white px-2 py-1.5 text-xs font-semibold text-near-black hover:border-creator-blue/40 hover:text-creator-blue"
				onclick={() => symbolActions.rotateBy(-90)}
			>
				<i class="fa-solid fa-rotate-left mr-1 opacity-65"></i>-90°
			</button>
			<button
				type="button"
				class="rounded-sm border border-black/15 bg-white px-2 py-1.5 text-xs font-semibold text-near-black hover:border-creator-blue/40 hover:text-creator-blue"
				onclick={() => symbolActions.rotateBy(90)}
			>
				<i class="fa-solid fa-rotate-right mr-1 opacity-65"></i>+90°
			</button>
			<button
				type="button"
				class="rounded-sm border border-black/15 bg-white px-2 py-1.5 text-xs font-semibold text-near-black hover:border-creator-blue/40 hover:text-creator-blue"
				onclick={() => symbolActions.flip('x')}
			>
				<i class="fa-solid fa-left-right mr-1 opacity-65"></i>{$_('ui.flip_horizontal')}
			</button>
			<button
				type="button"
				class="rounded-sm border border-black/15 bg-white px-2 py-1.5 text-xs font-semibold text-near-black hover:border-creator-blue/40 hover:text-creator-blue"
				onclick={() => symbolActions.flip('y')}
			>
				<i class="fa-solid fa-up-down mr-1 opacity-65"></i>{$_('ui.flip_vertical')}
			</button>
		</div>
		<button
			type="button"
			class="w-full rounded-sm border border-black/15 bg-warm-white px-2 py-1 text-[11px] font-semibold text-warm-gray-600 hover:border-creator-blue/40 hover:text-near-black"
			onclick={symbolActions.reset}
		>
			{$_('ui.reset_transform')}
		</button>
		<p class="text-[10px] text-warm-gray-400">{$_('ui.symbol_rotate_snap_hint')}</p>
	</ToolOptions>
{:else if selectedImage && imageActions}
	<ToolOptions title={$_('ui.image_layer_options')} open={true} {onClose}>
		<div class="space-y-1">
			<label for="overlay-image-name" class="text-xs font-medium text-warm-gray-600"
				>{$_('ui.name')}</label
			>
			<input
				id="overlay-image-name"
				type="text"
				value={selectedImage.name}
				oninput={(event) => imageActions.update({ name: event.currentTarget.value })}
				class="input-studio w-full"
			/>
		</div>

		<div class="space-y-1">
			<div class="flex items-center justify-between text-xs font-medium text-warm-gray-600">
				<label for="overlay-image-opacity">{$_('ui.opacity')}</label>
				<span class="font-mono text-[11px]">{Math.round((selectedImage.opacity ?? 1) * 100)}%</span>
			</div>
			<input
				id="overlay-image-opacity"
				data-testid="overlay-image-opacity-slider"
				type="range"
				min="0.05"
				max="1"
				step="0.05"
				value={selectedImage.opacity ?? 1}
				oninput={(event) => imageActions.update({ opacity: Number(event.currentTarget.value) })}
				class="w-full accent-creator-blue"
			/>
		</div>

		<div class="space-y-1">
			<p class="text-xs font-medium text-warm-gray-600">{$_('ui.image_placement')}</p>
			<div class="grid grid-cols-2 gap-1">
				<button
					type="button"
					data-testid="image-placement-behind"
					onclick={() => imageActions.update({ placement: 'behind' })}
					class={`rounded-sm border px-2 py-1 text-[11px] font-semibold transition-none ${
						selectedImage.placement === 'behind'
							? 'border-creator-blue bg-creator-blue text-white'
							: 'border-black/15 bg-white text-near-black hover:border-creator-blue/40'
					}`}
				>
					{$_('ui.image_behind_routes')}
				</button>
				<button
					type="button"
					data-testid="image-placement-above"
					onclick={() => imageActions.update({ placement: 'above' })}
					class={`rounded-sm border px-2 py-1 text-[11px] font-semibold transition-none ${
						selectedImage.placement !== 'behind'
							? 'border-creator-blue bg-creator-blue text-white'
							: 'border-black/15 bg-white text-near-black hover:border-creator-blue/40'
					}`}
				>
					{$_('ui.image_above_routes')}
				</button>
			</div>
		</div>

		<div class="space-y-1.5 border-t border-black/10 pt-2">
			<p class="text-xs font-medium text-warm-gray-600">{$_('ui.layer_order')}</p>
			<div class="grid grid-cols-4 gap-1">
				<button
					type="button"
					class="rounded-sm border border-black/15 bg-white px-1.5 py-1 text-[10px] font-semibold text-near-black hover:border-creator-blue/40 hover:text-creator-blue"
					onclick={() => imageActions.reorder('back')}
					title={$_('ui.send_to_back')}
				>
					<i class="fa-solid fa-angles-down"></i>
				</button>
				<button
					type="button"
					class="rounded-sm border border-black/15 bg-white px-1.5 py-1 text-[10px] font-semibold text-near-black hover:border-creator-blue/40 hover:text-creator-blue"
					onclick={() => imageActions.reorder('backward')}
					title={$_('ui.send_backward')}
				>
					<i class="fa-solid fa-angle-down"></i>
				</button>
				<button
					type="button"
					class="rounded-sm border border-black/15 bg-white px-1.5 py-1 text-[10px] font-semibold text-near-black hover:border-creator-blue/40 hover:text-creator-blue"
					onclick={() => imageActions.reorder('forward')}
					title={$_('ui.bring_forward')}
				>
					<i class="fa-solid fa-angle-up"></i>
				</button>
				<button
					type="button"
					class="rounded-sm border border-black/15 bg-white px-1.5 py-1 text-[10px] font-semibold text-near-black hover:border-creator-blue/40 hover:text-creator-blue"
					onclick={() => imageActions.reorder('front')}
					title={$_('ui.bring_to_front')}
				>
					<i class="fa-solid fa-angles-up"></i>
				</button>
			</div>
		</div>

		<div class="grid grid-cols-2 gap-1.5 border-t border-black/10 pt-2">
			<button
				type="button"
				class="rounded-sm border border-black/15 bg-white px-2 py-1 text-xs font-semibold text-near-black hover:border-creator-blue/40 hover:text-creator-blue"
				onclick={() => imageActions.rotateBy(-90)}
			>
				<i class="fa-solid fa-rotate-left mr-1 opacity-65"></i>-90°
			</button>
			<button
				type="button"
				class="rounded-sm border border-black/15 bg-white px-2 py-1 text-xs font-semibold text-near-black hover:border-creator-blue/40 hover:text-creator-blue"
				onclick={() => imageActions.rotateBy(90)}
			>
				<i class="fa-solid fa-rotate-right mr-1 opacity-65"></i>+90°
			</button>
			<button
				type="button"
				class="rounded-sm border border-black/15 bg-white px-2 py-1 text-xs font-semibold text-near-black hover:border-creator-blue/40 hover:text-creator-blue"
				onclick={() => imageActions.flip('x')}
			>
				<i class="fa-solid fa-left-right mr-1 opacity-65"></i>{$_('ui.flip_horizontal')}
			</button>
			<button
				type="button"
				class="rounded-sm border border-black/15 bg-white px-2 py-1 text-xs font-semibold text-near-black hover:border-creator-blue/40 hover:text-creator-blue"
				onclick={() => imageActions.flip('y')}
			>
				<i class="fa-solid fa-up-down mr-1 opacity-65"></i>{$_('ui.flip_vertical')}
			</button>
		</div>

		<div class="flex gap-1.5">
			<button
				type="button"
				class="flex-1 rounded-sm border border-black/15 bg-warm-white px-2 py-1 text-[11px] font-semibold text-warm-gray-600 hover:border-creator-blue/40 hover:text-near-black"
				onclick={imageActions.reset}
			>
				{$_('ui.reset_transform')}
			</button>
			<button
				type="button"
				aria-label={$_('ui.remove')}
				title={$_('ui.remove')}
				class="rounded-sm border border-rose-200 bg-rose-50 px-2.5 py-1 text-[11px] font-semibold text-rose-700 hover:bg-rose-100"
				onclick={imageActions.remove}
			>
				<i class="fa-solid fa-trash-can"></i>
			</button>
		</div>
	</ToolOptions>
{/if}
