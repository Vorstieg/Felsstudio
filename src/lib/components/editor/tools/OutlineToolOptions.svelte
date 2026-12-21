<script lang="ts">
	import { onDestroy } from 'svelte';
	import { _ } from 'svelte-i18n';
	import {
		OUTLINE_FILL_COLORS,
		OUTLINE_MODES,
		OUTLINE_PRESETS,
		OUTLINE_STYLES
	} from '$lib/components/editor/tools/OutlineTool.svelte.ts';
	import ToolOptions from './ToolOptions.svelte';
	import PathDrawingOptions from './PathDrawingOptions.svelte';
	import { createOutlineToolOptionsLogic } from './outline-tool-options-logic.ts';
	import type { OutlineTool } from './OutlineTool.svelte.ts';
	import type { OutlinePresetId } from '$lib/assets/js/outline-geometry.ts';
	type OutlineStyle = (typeof OUTLINE_STYLES)[number]['id'];
	import PhotoTrace from '../2d/PhotoTrace.svelte';
	import PhotoOutline from '../2d/PhotoOutline.svelte';
	import PhotoStructures from '../2d/PhotoStructures.svelte';

	let {
		outlineTool = null,
		selectedOutlineStyle = $bindable('rock'),
		onClose = () => {}
	}: {
		outlineTool?: OutlineTool | null;
		selectedOutlineStyle?: OutlineStyle;
		onClose?: (() => void) | null;
	} = $props();

	let source = $derived(outlineTool?.state.topo.image2D);
	let mobileModesExpanded = $state(false);
	// On mobile, collapse the mode/style pickers automatically once a photo mode is chosen so the wall photo stays visible.
	$effect(() => {
		if (!outlineTool?.photoMode) mobileModesExpanded = true;
		else mobileModesExpanded = false;
	});
	// The preview overlay lives in this panel. Restore normal canvas input when it closes.
	onDestroy(() => {
		if (outlineTool?.photoMode) outlineTool.setMode('polyline');
	});
	const actions = createOutlineToolOptionsLogic(() => outlineTool);

	function fillSwatchStyle(color: (typeof OUTLINE_FILL_COLORS)[number]): string {
		if (color.value == null) {
			return 'background-color: #fff; background-image: linear-gradient(45deg, #d1d5db 25%, transparent 25%), linear-gradient(-45deg, #d1d5db 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #d1d5db 75%), linear-gradient(-45deg, transparent 75%, #d1d5db 75%); background-size: 8px 8px; background-position: 0 0, 0 4px, 4px -4px, -4px 0; border: 1px solid #9ca3af;';
		}
		return `background-color: ${color.value}; border: 1px solid #9ca3af;`;
	}
</script>

{#if outlineTool?.id === 'outline'}
	<ToolOptions title={$_('ui.outline_tool_options')} open={true} {onClose}>
		{#if outlineTool.photoMode}
			<button
				type="button"
				class="flex items-center justify-between rounded-sm bg-black/5 px-2.5 py-1.5 text-xs font-semibold text-near-black md:hidden"
				onclick={() => (mobileModesExpanded = !mobileModesExpanded)}
			>
				<span>{$_('ui.drawing_mode')}: {$_(OUTLINE_MODES.find((m) => m.id === outlineTool.mode)?.labelKey ?? 'ui.outline_tool_options')}</span>
				<i class="fa-solid {mobileModesExpanded ? 'fa-chevron-down' : 'fa-chevron-up'} text-[10px]"></i>
			</button>
		{/if}

		<div class="flex flex-col gap-2 {outlineTool.photoMode && !mobileModesExpanded ? 'hidden md:flex' : ''}">
			<p class="text-xs font-medium text-warm-gray-600">{$_('ui.drawing_mode')}</p>
			<div class="grid grid-cols-4 gap-1">
				{#each OUTLINE_MODES as mode}
					<button
						type="button"
						class="flex flex-col items-center gap-1 p-2 rounded-sm transition-none disabled:opacity-40 {outlineTool.mode ===
						mode.id
							? 'bg-creator-blue text-white'
							: 'bg-black/5 text-warm-gray-500 hover:bg-black/10'}"
						data-testid={'outline-mode-' + mode.id}
						aria-pressed={outlineTool.mode === mode.id}
						disabled={(mode.id === 'trace' || mode.id === 'mask' || mode.id === 'structures') && !source}
						onclick={() => actions.setMode(mode.id)}
						title={!source && (mode.id === 'trace' || mode.id === 'mask' || mode.id === 'structures')
							? $_('trace.required')
							: $_(mode.labelKey)}
					>
						<i class="fas {mode.icon} text-sm"></i>
						<span class="text-[9px] font-medium leading-tight text-center max-w-full break-words"
							>{$_(mode.labelKey)}</span
						>
					</button>
				{/each}
			</div>
		</div>

		{#if !outlineTool.photoMode && selectedOutlineStyle === 'rock'}
			<div class="flex flex-col gap-2">
				<p class="text-xs font-medium text-warm-gray-600">{$_('ui.rock_presets')}</p>
				<div class="grid grid-cols-4 gap-1">
					{#each OUTLINE_PRESETS as preset}
						<button
							type="button"
							class="flex min-h-13 flex-col items-center justify-center gap-1 rounded-sm p-1.5 transition-none {outlineTool.mode ===
								'preset' && outlineTool.preset === preset.id
								? 'bg-creator-blue text-white'
								: 'bg-black/5 text-warm-gray-500 hover:bg-black/10'}"
							onclick={() => actions.setPreset(preset.id as OutlinePresetId)}
							title={$_(preset.labelKey)}
							aria-label={$_(preset.labelKey)}
						>
							<i class="fas {preset.icon} text-sm"></i>
							<span class="text-[9px] font-medium leading-tight">{$_(preset.labelKey)}</span>
						</button>
					{/each}
				</div>
				<p class="text-micro-data text-warm-gray-500">{$_('ui.rock_preset_hint')}</p>
			</div>
		{/if}

		<div class="flex flex-col gap-2 {outlineTool.photoMode && !mobileModesExpanded ? 'hidden md:flex' : ''}">
			<label for="outline-line-style" class="text-xs font-medium text-warm-gray-600"
				>{$_('ui.line_style')}</label
			>
			<select
				id="outline-line-style"
				value={selectedOutlineStyle}
				onchange={(event) => (selectedOutlineStyle = event.currentTarget.value)}
				class="h-8 rounded-sm border border-black/15 bg-white px-2 text-xs text-near-black outline-none"
			>
				{#each OUTLINE_STYLES as style}
					<option value={style.id}>{$_(style.labelKey)}</option>
				{/each}
			</select>
		</div>

		{#if outlineTool.mode !== 'trace' && outlineTool.mode !== 'structures'}
			<div class="flex flex-col gap-2">
				<p class="text-xs font-medium text-warm-gray-600">{$_('ui.fill_color')}</p>
				<div class="grid grid-cols-5 gap-1">
					{#each OUTLINE_FILL_COLORS as color}
						<button
							type="button"
							class="relative h-6 w-6 overflow-hidden rounded-sm transition-none {outlineTool.fillColor ===
							color.value
								? 'shadow-[inset_0_0_0_2px_var(--color-creator-blue)]'
								: ''}"
							style={fillSwatchStyle(color)}
							onclick={() => actions.setFill(color.value, color.opacity ?? undefined)}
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
		{/if}
		{#if outlineTool.photoMode}
			{#if typeof source === 'string' && source}
				{#key source}
					{#key outlineTool.state.topo.backgroundFit}
						{#if outlineTool.mode === 'trace'}
							<PhotoTrace tool={outlineTool} {source} />
						{:else if outlineTool.mode === 'structures'}
							<PhotoStructures tool={outlineTool} {source} />
						{:else}
							<PhotoOutline tool={outlineTool} {source} />
						{/if}
					{/key}
				{/key}
			{:else}
				<p class="text-xs">{$_('trace.required')}</p>
			{/if}
		{:else}
			<PathDrawingOptions
				snapToGrid={outlineTool.snapToGrid}
				gridSize={outlineTool.gridSize}
				curveEnabled={outlineTool.curveEnabled}
				curveTension={outlineTool.curveTension}
				onToggleSnapToGrid={actions.toggleSnapToGrid}
				onGridSizeChange={actions.setGridSize}
				onCurveEnabledChange={actions.setCurveEnabled}
				onCurveTensionChange={actions.setCurveTension}
			/>

			{#if outlineTool.mode === 'freehand'}
				<label class="flex items-center gap-2 text-xs font-medium text-warm-gray-600">
					<span class="w-20">{$_('ui.smoothing')}</span>
					<input
						type="range"
						min="0"
						max="8"
						step="0.5"
						value={outlineTool.freehandSmoothingPx}
						oninput={(event) => actions.setFreehandSmoothing(event.currentTarget.value)}
						class="min-w-0 flex-1"
					/>
					<span class="w-8 text-right">{outlineTool.freehandSmoothingPx}px</span>
				</label>
			{:else if outlineTool.mode === 'brush'}
				<div class="flex flex-col gap-2">
					<label class="flex items-center gap-2 text-xs font-medium text-warm-gray-600">
						<span class="w-20">{$_('ui.brush_size')}</span>
						<input
							type="range"
							min="8"
							max="120"
							step="2"
							value={outlineTool.brushSizePx}
							oninput={(event) => actions.setBrushSize(event.currentTarget.value)}
							class="min-w-0 flex-1"
						/>
						<span class="w-10 text-right">{outlineTool.brushSizePx}px</span>
					</label>
					<p class="text-micro-data text-warm-gray-500">{$_('ui.brush_outline_hint')}</p>
				</div>
			{/if}

			{#if outlineTool.mode === 'polyline'}
				<div class="hidden flex-col gap-2 border-t border-black/10 pt-2 md:flex">
					<div class="flex items-center gap-1.5 text-micro-data">
						<span>{$_('ui.set_vertex')}</span><kbd
							class="px-1.5 py-0.5 bg-black/5 border border-black/15 rounded-sm text-[9px] font-mono text-near-black font-bold shadow-sm"
							>{$_('ui.click')}</kbd
						>
					</div>
					<div class="flex items-center gap-1.5 text-micro-data">
						<span>{$_('ui.close_shape')}</span><kbd
							class="px-1.5 py-0.5 bg-black/5 border border-black/15 rounded-sm text-[9px] font-mono text-near-black font-bold shadow-sm"
							>C</kbd
						>
					</div>
					<div class="flex items-center gap-1.5 text-micro-data">
						<span>{$_('ui.undo_vertex')}</span><kbd
							class="px-1.5 py-0.5 bg-black/5 border border-black/15 rounded-sm text-[9px] font-mono text-near-black font-bold shadow-sm"
							>Backspace</kbd
						>
					</div>
					<div class="flex items-center gap-1.5 text-micro-data">
						<span>{$_('ui.finalize')}</span><kbd
							class="px-1.5 py-0.5 bg-black/5 border border-black/15 rounded-sm text-[9px] font-mono text-near-black font-bold shadow-sm"
							>Enter / N</kbd
						>
					</div>
				</div>
			{/if}
		{/if}
	</ToolOptions>
{/if}
