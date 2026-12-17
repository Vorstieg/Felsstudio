<script lang="ts">
	import type { Pitch, Route, Variant } from '@vorstieg/fels-types/types';
	import { getTopo2DEditorState } from '$lib/state/topo-2d-editor-state.svelte.ts';
	import { cragTypes } from '$lib/components/editor/crag/crag-editor-options.ts';
	import { availableRouteTags, convertRouteType } from '$lib/assets/js/topo-utils.ts';
	import { snapToSmallestHeight } from '$lib/assets/js/resize.ts';
	import TagSelector from '$lib/components/ui/TagSelector.svelte';
	import PitchComponent from './PitchComponent.svelte';
	import {
		addPathAsset,
		createVariant,
		removePathAsset,
		routeLineStyles
	} from '../topo-properties-utils.ts';
	import { _ } from 'svelte-i18n';

	type RouteId = Route['id'];
	type EditablePitch = Pitch | Route;
	type Props = {
		route: Route;
		mobile?: boolean;
		onPathSelect?: ((_route: Route, _pathId: RouteId) => void) | null;
	};

	const editorState = getTopo2DEditorState();

	let { route = $bindable(), mobile = false, onPathSelect = null }: Props = $props();

	function hasRouteType(route: Pick<Route, 'type'>, type: string) {
		return Array.isArray(route.type) ? route.type.includes(type) : route.type === type;
	}

	function updateRoute(changes: Partial<Route>) {
		editorState.updateRoute(route.id, changes);
	}

	function updatePitch(pitchId: Pitch['id'], changes: Partial<Pitch>) {
		editorState.updatePitch(route.id, pitchId, changes);
	}

	function updateVariant(variantId: Variant['id'], changes: Partial<Variant>) {
		editorState.updateVariant(route.id, variantId, changes);
	}

	function updateRouteType(value: string) {
		editorState.commit($_('editor.change_route_type'), () => {
			convertRouteType(route, value);
			return true;
		});
	}

	function selectPathAsset(route: Route, pathId: RouteId) {
		editorState.selectPath('path', route.id, pathId);
		editorState.ui.drawingTarget = null;
		onPathSelect?.(route, pathId);
	}

	function pathRefs() {
		return route?.pathRefs || [];
	}

	function pathDocument() {
		return editorState.topo as NonNullable<Parameters<typeof addPathAsset>[1]>;
	}

	function addPitch(route: Route) {
		const pitches = route.pitches || [];
		if (!route.pitches) editorState.updateRoute(route.id, { pitches });
		const lastPitch = pitches.at(-1);
		if (lastPitch && (lastPitch.points2D?.length || 0) < 2) {
			drawPitch(route, lastPitch);
			return;
		}

		editorState.selectObject('route', route.id);
		editorState.ui.drawingTarget = { type: 'newPitch', routeId: route.id };
		editorState.ui.activeTool = 'multipitch';
		if (mobile) snapToSmallestHeight?.();
	}

	function drawPitch(route: Route, pitch: EditablePitch) {
		editorState.selectObject('route', route.id);
		editorState.ui.drawingTarget = { type: 'pitch', routeId: route.id, pitchId: pitch.id };
		editorState.ui.activeTool = 'multipitch';
		if (mobile) snapToSmallestHeight?.();
	}

	function addVariant(route: Route) {
		const variant = createVariant(route);
		editorState.commit($_('editor.add_route_variant'), () => {
			route.variants = [...(route.variants || []), variant];
			return true;
		});
		drawVariant(route, variant);
	}

	function drawVariant(route: Route, variant: Variant) {
		editorState.selectObject('route', route.id);
		editorState.ui.drawingTarget = { type: 'variant', routeId: route.id, variantId: variant.id };
		editorState.ui.activeTool = 'multipitch';
		if (mobile) snapToSmallestHeight?.();
	}

	function duplicatePitch(route: Route, pitch: EditablePitch, targetRouteId: RouteId) {
		editorState.duplicatePitch(route.id, pitch.id, targetRouteId);
	}

	function duplicatePitchTargets(route: Route) {
		return (editorState.topo.routes || []).filter(
			(target) => String(target.id) !== String(route.id)
		);
	}

	function movePitch(route: Route, pitch: EditablePitch, direction: number) {
		editorState.movePitch(route.id, pitch.id, direction);
	}

	function removePitch(route: Route, pitch: EditablePitch) {
		editorState.removePitch(route.id, pitch.id);
		const target = editorState.ui.drawingTarget;
		if (target?.type === 'pitch' && target.pitchId === pitch.id) {
			editorState.ui.drawingTarget = null;
		}
	}

	function removeVariant(route: Route, variant: Variant) {
		editorState.removeVariant(route.id, variant.id);
		const target = editorState.ui.drawingTarget;
		if (target?.type === 'variant' && target.variantId === variant.id) {
			editorState.ui.drawingTarget = null;
		}
	}

	function toggleRouteFixpoint(route: Route, fixpointId: RouteId) {
		const fixPoints = route.fixPoints || [];
		const nextFixPoints = fixPoints.includes(fixpointId)
			? fixPoints.filter((id) => id !== fixpointId)
			: [...fixPoints, fixpointId];
		editorState.updateRoute(route.id, { fixPoints: nextFixPoints });
	}
</script>

<div class={mobile ? 'mt-3 space-y-3 border-t border-black/10 pt-3' : 'space-y-2'}>
	<div class={mobile ? 'grid grid-cols-[1fr_6.5rem] gap-2' : 'flex gap-1.5'}>
		<div class={mobile ? 'space-y-1' : 'flex-1 space-y-0.5'}>
			<label for={'route-name-' + route.id} class="text-ui-label block">{$_('ui.name')}</label>
			<input
				id={'route-name-' + route.id}
				type="text"
				value={route.name || ''}
				oninput={(event) => updateRoute({ name: event.currentTarget.value })}
				class="input-studio w-full"
			/>
		</div>
		<div class={mobile ? 'space-y-1' : 'w-1/3 space-y-0.5'}>
			<label for={'route-type-' + route.id} class="text-ui-label block">{$_('ui.type')}</label>
			<select
				id={'route-type-' + route.id}
				value={Array.isArray(route.type) ? route.type[0] : route.type}
				onchange={(event) => updateRouteType(event.currentTarget.value)}
				class="input-studio w-full appearance-none"
			>
				{#each cragTypes as cragType}
					<option value={cragType}>{$_(`types.${cragType}`)}</option>
				{/each}
			</select>
		</div>
	</div>

	{#if hasRouteType(route, 'multi-pitch')}
		<div class={mobile ? 'space-y-1' : 'space-y-0.5'}>
			<label for={'route-line-style-' + route.id} class="text-ui-label block"
				>{$_('editor.line_style')}</label
			>
			<select
				id={'route-line-style-' + route.id}
				value={route.lineStyle || 'red'}
				onchange={(event) => updateRoute({ lineStyle: event.currentTarget.value })}
				class="input-studio w-full appearance-none"
			>
				{#each routeLineStyles as style}
					<option value={style.id}>{$_(style.labelKey)}</option>
				{/each}
			</select>
		</div>
	{:else}
		<PitchComponent
			pitch={route}
			kind="single"
			topoScale={editorState.ui.scale}
			fixPoints={editorState.topo.fixPoints}
			onFieldChange={(field, value) => updateRoute({ [field]: value })}
		/>
	{/if}

	{#if editorState.ui.editorMode === '2d'}
		<div class="flex flex-wrap items-center gap-1.5 border-b border-black/10 pb-2">
			<button
				type="button"
				data-testid="route-reverse-btn"
				onclick={() => editorState.reverseRoute(route.id)}
				class="flex items-center gap-1 rounded-sm border border-black/15 bg-warm-white px-2 py-1 text-[10px] font-semibold text-near-black hover:border-creator-blue/40 hover:text-creator-blue transition-none"
				title={$_('ui.reverse_route_hint')}
			>
				<i class="fa-solid fa-arrows-up-down text-[9px] opacity-70"></i>
				<span>{$_('ui.reverse_route')}</span>
			</button>
			<button
				type="button"
				data-testid="route-add-belay-btn"
				onclick={() => editorState.addBelayAtRouteTop(route.id)}
				class="flex items-center gap-1 rounded-sm border border-black/15 bg-warm-white px-2 py-1 text-[10px] font-semibold text-near-black hover:border-creator-blue/40 hover:text-creator-blue transition-none"
				title={$_('ui.add_belay_top_hint')}
			>
				<i class="fa-solid fa-circle-dot text-[9px] opacity-70"></i>
				<span>{$_('ui.add_belay_top')}</span>
			</button>
		</div>
	{/if}

	{#if editorState.ui.editorMode !== '2d' || pathRefs().length > 0}
	<div class="space-y-1">
		<div class="flex items-center justify-between gap-2">
			<p class="text-ui-label block">{$_('editor.paths')}</p>
			<div class="flex items-center gap-1">
				<button
					class="rounded-sm border border-black/15 bg-white px-2 py-1 text-micro-data font-bold text-warm-gray-500 hover:bg-creator-blue hover:text-white transition-none"
					onclick={() => {
						const pathId = addPathAsset(route, pathDocument());
						selectPathAsset(route, pathId);
					}}
				>
					{$_('editor.add_add')}
				</button>
			</div>
		</div>
		{#if pathRefs().length === 0}
			<p class="text-micro-data text-warm-gray-400">{$_('editor.no_paths_attached')}</p>
		{/if}
		<div class="space-y-1">
			{#each pathRefs() as pathAsset}
				<div
					class={`grid grid-cols-12 gap-1 rounded-sm border p-1 cursor-pointer ${String(editorState.ui.selectedRouteId) === String(route.id) && String(editorState.ui.selectedPathId) === String(pathAsset.pathId) ? 'border-creator-blue bg-creator-blue/5' : 'border-black/10 bg-white'}`}
					onclick={() => selectPathAsset(route, pathAsset.pathId)}
					role="button"
					tabindex="0"
					onkeydown={(event) => {
						if (event.key === 'Enter' || event.key === ' ') {
							event.preventDefault();
							selectPathAsset(route, pathAsset.pathId);
						}
					}}
				>
					<select
						bind:value={pathAsset.role}
						class="col-span-4 rounded-sm border border-black/15 bg-transparent px-1 py-1 text-body-text outline-none"
					>
						<option value="approach">{$_('editor.approach')}</option>
						<option value="main">{$_('editor.main')}</option>
						<option value="descent">{$_('editor.descent')}</option>
						<option value="variant">{$_('editor.variant')}</option>
					</select>
					<input
						bind:value={pathAsset.label}
						class="col-span-7 rounded-sm border border-black/15 bg-transparent px-1 py-1 text-body-text outline-none"
						placeholder={$_('editor.label')}
					/>
					<button
						aria-label={$_('editor.remove_path')}
						onclick={(event) => {
							event.stopPropagation();
							removePathAsset(route, pathAsset.pathId, pathDocument());
							if (
								String(editorState.ui.selectedRouteId) === String(route.id) &&
								String(editorState.ui.selectedPathId) === String(pathAsset.pathId)
							)
								editorState.ui.selectedPathId = null;
						}}
						class="col-span-1 text-warm-gray-300 hover:text-rose-600 transition-none"
					>
						<i class="fa-solid fa-xmark text-[10px]"></i>
					</button>
				</div>
			{/each}
		</div>
	</div>
	{/if}

	{#if hasRouteType(route, 'multi-pitch')}
		<div class="rounded-sm border border-black/10 bg-warm-white p-2 space-y-2">
			<div class="flex items-center justify-between gap-2">
				<p class="text-ui-label block">{$_('ui.pitches')}</p>
				<div class="flex items-center gap-1">
					<button
						class="rounded-sm border border-black/15 bg-white px-2 py-1 text-micro-data font-bold text-warm-gray-500 hover:bg-creator-blue hover:text-white transition-none"
						onclick={() => addPitch(route)}
					>
						{$_('ui.add_pitch')}
					</button>
				</div>
			</div>

			{#each route.pitches || [] as pitch, idx}
				<PitchComponent
					{pitch}
					index={idx}
					kind="pitch"
					topoScale={editorState.ui.scale}
					fixPoints={editorState.topo.fixPoints}
					onDraw={(pitch) => drawPitch(route, pitch)}
					onDuplicate={(pitch, targetRouteId) => duplicatePitch(route, pitch, targetRouteId)}
					duplicateTargets={duplicatePitchTargets(route)}
					onMove={(pitch, direction) => movePitch(route, pitch, direction)}
					canMoveUp={idx > 0}
					canMoveDown={idx < (route.pitches || []).length - 1}
					onRemove={(pitch) => removePitch(route, pitch)}
					onFieldChange={(field, value) => updatePitch(pitch.id, { [field]: value })}
				/>
			{/each}

			<div class="border-t border-black/10 pt-2 space-y-2">
				<div class="flex items-center justify-between">
					<p class="text-ui-label block">{$_('ui.variants')}</p>
					<button
						class="rounded-sm border border-black/15 bg-white px-2 py-1 text-micro-data font-bold text-warm-gray-500 hover:bg-creator-blue hover:text-white transition-none"
						onclick={() => addVariant(route)}
					>
						{$_('ui.add_variant')}
					</button>
				</div>
				{#each route.variants || [] as variant, idx}
					<PitchComponent
						pitch={variant}
						index={idx}
						kind="variant"
						topoScale={editorState.ui.scale}
						fixPoints={editorState.topo.fixPoints}
						onDraw={(variant) => drawVariant(route, variant)}
						onRemove={(variant) => removeVariant(route, variant)}
						onFieldChange={(field, value) => updateVariant(variant.id, { [field]: value })}
					/>
				{/each}
			</div>
		</div>
	{/if}

	<div class={mobile ? 'space-y-1' : 'space-y-0.5'}>
		<label for={'route-description-' + route.id} class="text-ui-label block"
			>{$_('ui.description')}</label
		>
		<textarea
			id={'route-description-' + route.id}
			value={route.description || ''}
			oninput={(event) => updateRoute({ description: event.currentTarget.value })}
			rows={mobile ? 2 : 1}
			class="input-studio w-full resize-none"
		></textarea>
	</div>

	<div class="flex items-center justify-between gap-2 pt-1 border-t border-black/10">
		<div class="flex-1">
			<TagSelector
				selectedTags={route.tags || []}
				onChange={(value) => updateRoute({ tags: value })}
				availableTags={availableRouteTags}
				small={true}
			/>
		</div>
		{#if !mobile && editorState.topo.fixPoints.length > 0}
			<details class="group/fp flex-none relative">
				<summary
					class="list-none flex items-center justify-center w-6 h-6 rounded-sm bg-black/5 text-warm-gray-500 cursor-pointer hover:bg-creator-blue hover:text-white transition-none shadow-sm"
				>
					<i class="fa-solid fa-hashtag text-[10px]"></i>
				</summary>
				<div
					class="absolute bottom-7 right-0 z-20 bg-white shadow-modal rounded-sm p-2 border border-black/15 min-w-[140px]"
				>
					<p class="text-ui-label mb-1.5 border-b border-black/10 pb-1">
						{$_('ui.assign_fixpoints')}
					</p>
					<div class="grid grid-cols-5 gap-1">
						{#each editorState.topo.fixPoints as fixpoint, idx}
							<button
								class={'w-6 h-6 flex items-center justify-center rounded-sm text-micro-data font-bold transition-none ' +
									(route.fixPoints?.includes(fixpoint.id)
										? 'bg-creator-blue text-white shadow-sm'
										: 'bg-black/5 text-warm-gray-500 hover:bg-black/10')}
								onclick={(event) => {
									event.stopPropagation();
									toggleRouteFixpoint(route, fixpoint.id);
								}}>{idx + 1}</button
							>
						{/each}
					</div>
				</div>
			</details>
		{/if}
	</div>
</div>
