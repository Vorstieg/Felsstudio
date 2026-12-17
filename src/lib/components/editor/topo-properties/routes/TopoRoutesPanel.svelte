<script lang="ts">
	import type { Route } from '@vorstieg/fels-types/types';
	import type { TopoDrawingTarget } from '$lib/state/topo-drawing-target.ts';
	import { getTopo2DEditorState } from '$lib/state/topo-2d-editor-state.svelte.ts';
	import { createGrade, getGradeValue } from '$lib/assets/js/topo-utils.ts';
	import { _ } from 'svelte-i18n';
	import { snapToBiggestHeight } from '$lib/assets/js/resize.ts';
	import SelectedRoutePanel from '$lib/components/editor/topo-properties/routes/SelectedRoutePanel.svelte';

	type RouteId = Route['id'];
	type Props = {
		routes?: Route[];
		drawingTarget?: TopoDrawingTarget | null;
		activeTool?: string;
		mobile?: boolean;
		onPathSelect?: ((_route: Route, _pathId: RouteId) => void) | null;
	};

	const editorState = getTopo2DEditorState();

	let {
		routes = [],
		drawingTarget = $bindable(null),
		activeTool = $bindable('route'),
		mobile = false,
		onPathSelect = null
	}: Props = $props();

	let bulkEditMode = $state(false);
	let is2DMode = $derived(editorState.ui.editorMode === '2d');

	function selectRoute(route: Route) {
		if (editorState.ui.selectedRouteId === route.id) {
			if (
				editorState.ui.selectedPitchId != null ||
				editorState.ui.selectedVariantId != null ||
				editorState.ui.selectedPathId != null
			) {
				editorState.selectObject('route', route.id);
				drawingTarget = null;
				return;
			}
			editorState.clearSelection();
			drawingTarget = null;
			return;
		}

		editorState.selectObject('route', route.id);
		drawingTarget =
			!hasRouteType(route, 'multi-pitch') && !isTrackOnlyRoute(route)
				? { type: 'route', routeId: route.id }
				: null;
		if (mobile) snapToBiggestHeight?.();
	}

	function deleteRoute(route: Route) {
		const wasSelected = editorState.ui.selectedRouteId === route.id;
		editorState.removeRoute(route.id);
		if (wasSelected) drawingTarget = null;
	}

	function moveRoute(route: Route, direction: number) {
		editorState.moveRoute(route.id, direction);
	}

	function updateBulkGrade(route: Route, rawValue: string) {
		const trimmed = rawValue.trim();
		const scale =
			typeof route.grade === 'object' && route.grade?.scale ? route.grade.scale : 'french';
		editorState.updateRoute(route.id, {
			grade: trimmed ? createGrade(trimmed, scale) : undefined
		});
	}

	function hasRouteType(route: Pick<Route, 'type'>, type: string) {
		return Array.isArray(route.type) ? route.type.includes(type) : route.type === type;
	}

	function isTrackOnlyRoute(route: Route) {
		return (
			(route as Route & { geometryMode?: string }).geometryMode === 'track' ||
			hasRouteType(route, 'alpine-tour')
		);
	}
</script>

{#if routes.length === 0}
	<div class="bg-warm-white rounded-sm p-4 text-center border border-black/15">
		<p class="text-body-text text-warm-gray-500 font-medium">{$_('ui.no_routes_yet')}</p>
	</div>
{:else}
	{#if is2DMode}
		<div class="flex flex-wrap items-center gap-1 rounded-sm border border-black/10 bg-warm-white p-1.5">
			<button
				type="button"
				data-testid="routes-sort-ltr"
				onclick={() => editorState.sortRoutesLeftToRight()}
				disabled={routes.length < 2}
				title={$_('ui.sort_routes_ltr_hint')}
				class="flex items-center gap-1 rounded-sm border border-black/15 bg-white px-2 py-1 text-[10px] font-semibold text-near-black hover:border-creator-blue/40 hover:text-creator-blue disabled:opacity-40 transition-none"
			>
				<i class="fa-solid fa-arrow-right-long text-[9px] opacity-70"></i>
				<span>{$_('ui.sort_left_to_right')}</span>
			</button>
			<button
				type="button"
				data-testid="routes-autospace-labels"
				onclick={() => editorState.autoSpaceRouteLabels()}
				disabled={routes.length < 2}
				title={$_('ui.autospace_labels_hint')}
				class="flex items-center gap-1 rounded-sm border border-black/15 bg-white px-2 py-1 text-[10px] font-semibold text-near-black hover:border-creator-blue/40 hover:text-creator-blue disabled:opacity-40 transition-none"
			>
				<i class="fa-solid fa-distribute-spacing-horizontal fa-arrows-left-right text-[9px] opacity-70"></i>
				<span>{$_('ui.space_labels')}</span>
			</button>
			<button
				type="button"
				onclick={() => editorState.resetRouteLabels()}
				title={$_('ui.reset_labels')}
				aria-label={$_('ui.reset_labels')}
				class="flex items-center justify-center rounded-sm border border-black/15 bg-white px-1.5 py-1 text-[10px] text-warm-gray-500 hover:border-creator-blue/40 hover:text-creator-blue transition-none"
			>
				<i class="fa-solid fa-rotate-left text-[9px]"></i>
			</button>
			<button
				type="button"
				data-testid="routes-bulk-toggle"
				onclick={() => (bulkEditMode = !bulkEditMode)}
				title={$_('ui.bulk_edit_table')}
				class={`ml-auto flex items-center gap-1 rounded-sm border px-2 py-1 text-[10px] font-semibold transition-none ${
					bulkEditMode
						? 'border-creator-blue bg-creator-blue text-white'
						: 'border-black/15 bg-white text-near-black hover:border-creator-blue/40 hover:text-creator-blue'
				}`}
			>
				<i class="fa-solid fa-table-list text-[9px]"></i>
				<span>{$_('ui.table')}</span>
			</button>
		</div>
	{/if}

	{#if bulkEditMode && is2DMode}
		<div
			data-testid="routes-bulk-table"
			class="overflow-x-auto rounded-sm border border-black/15 bg-white"
		>
			<table class="w-full border-collapse text-left text-xs">
				<thead>
					<tr class="border-b border-black/10 bg-warm-white text-[10px] font-bold uppercase text-warm-gray-500">
						<th class="px-1.5 py-1.5 w-6">#</th>
						<th class="px-1.5 py-1.5">{$_('ui.name')}</th>
						<th class="px-1.5 py-1.5 w-14">{$_('ui.grade')}</th>
						<th class="px-1.5 py-1.5 w-12">m</th>
						<th class="px-1.5 py-1.5 w-11" title={$_('ui.bolts')}>
							<i class="fa-solid fa-circle-dot text-[9px]"></i>
						</th>
					</tr>
				</thead>
				<tbody class="divide-y divide-black/[0.06]">
					{#each routes as route, i (route.id)}
						<tr
							class={editorState.ui.selectedRouteId === route.id ? 'bg-creator-blue/5' : ''}
							onclick={() => editorState.selectObject('route', route.id)}
						>
							<td class="px-1.5 py-1 font-mono text-[11px] font-bold text-warm-gray-500">
								{i + 1}
							</td>
							<td class="px-1 py-1">
								<input
									type="text"
									value={route.name || ''}
									oninput={(event) =>
										editorState.updateRoute(route.id, { name: event.currentTarget.value })}
									class="w-full rounded-sm border border-transparent bg-black/[0.03] px-1.5 py-1 text-xs text-near-black focus:border-creator-blue focus:bg-white focus:outline-none"
									placeholder={`${$_('ui.route')} ${i + 1}`}
								/>
							</td>
							<td class="px-1 py-1">
								<input
									type="text"
									value={getGradeValue(route) || ''}
									onchange={(event) => updateBulkGrade(route, event.currentTarget.value)}
									class="w-full rounded-sm border border-transparent bg-black/[0.03] px-1 py-1 text-xs font-semibold text-near-black focus:border-creator-blue focus:bg-white focus:outline-none"
									placeholder="6a"
								/>
							</td>
							<td class="px-1 py-1">
								<input
									type="number"
									min="0"
									value={route.length ?? ''}
									oninput={(event) => {
										const raw = event.currentTarget.value;
										editorState.updateRoute(route.id, {
											length: raw === '' ? undefined : Number(raw)
										});
									}}
									class="w-full rounded-sm border border-transparent bg-black/[0.03] px-1 py-1 text-xs text-near-black focus:border-creator-blue focus:bg-white focus:outline-none"
								/>
							</td>
							<td class="px-1 py-1">
								<input
									type="number"
									min="0"
									value={route.bolts ?? ''}
									oninput={(event) => {
										const raw = event.currentTarget.value;
										editorState.updateRoute(route.id, {
											bolts: raw === '' ? undefined : Number(raw)
										});
									}}
									class="w-full rounded-sm border border-transparent bg-black/[0.03] px-1 py-1 text-xs text-near-black focus:border-creator-blue focus:bg-white focus:outline-none"
								/>
							</td>
						</tr>
					{/each}
				</tbody>
			</table>
		</div>
	{:else}
		{#each routes as route, i (route.id)}
			{@const isSelected = editorState.ui.selectedRouteId === route.id}
			{@const isExpanded = isSelected || (!mobile && !is2DMode)}
			<div
				id={'route-' + route.id}
				class={`panel-inner relative overflow-visible transition-none border ${
					isExpanded ? 'p-2.5' : 'px-2 py-1.5'
				} ${isSelected ? 'border-creator-blue bg-white shadow-xs' : 'border-black/10'}`}
			>
				<div
					class={mobile
						? 'flex items-center gap-3 cursor-pointer'
						: `flex justify-between items-center ${isExpanded ? 'mb-2' : ''} cursor-pointer group`}
					onclick={() => selectRoute(route)}
					onkeydown={(event) => {
						if (event.target !== event.currentTarget || !['Enter', ' '].includes(event.key)) return;
						event.preventDefault();
						selectRoute(route);
					}}
					role="button"
					tabindex="0"
				>
					<div class="flex items-center gap-2 min-w-0 flex-1">
						<div
							class={`shrink-0 rounded-sm transition-none flex items-center justify-center text-xs font-black shadow-sm ${
								mobile ? 'w-8 h-8' : 'w-6 h-6'
							} ${
								isSelected
									? 'bg-creator-blue text-white'
									: 'bg-warm-gray-100 text-warm-gray-500'
							}`}
						>
							{i + 1}
						</div>
						<div class="min-w-0 flex-1">
							<h3
								class={`font-bold text-xs truncate ${
									isSelected ? 'text-creator-blue' : 'text-near-black'
								}`}
							>
								{route.name || `${$_('ui.route')} ${i + 1}`}
							</h3>
							{#if mobile || !isExpanded}
								<div class="text-[10px] text-warm-gray-500 font-medium truncate">
									{#if getGradeValue(route)}<span class="font-bold text-near-black">{getGradeValue(route)}</span>{/if}
									{#if route.length}{getGradeValue(route) ? ' · ' : ''}{route.length}m{/if}
									{#if route.bolts}{(getGradeValue(route) || route.length) ? ' · ' : ''}{route.bolts} {$_('ui.bolts_short')}{/if}
									{#if !getGradeValue(route) && !route.length && !route.bolts}{$_(`types.${Array.isArray(route.type) ? route.type[0] : route.type}`)}{/if}
								</div>
							{/if}
						</div>
					</div>

					<div class="flex shrink-0 items-center gap-0.5">
						{#if is2DMode && routes.length > 1}
							<button
								type="button"
								class="w-6 h-6 flex items-center justify-center rounded-sm text-warm-gray-300 hover:text-near-black hover:bg-black/5 disabled:opacity-25 transition-none"
								disabled={i === 0}
								onclick={(event) => {
									event.stopPropagation();
									moveRoute(route, -1);
								}}
								title={$_('ui.move_up')}
								aria-label={$_('ui.move_up')}
							>
								<i class="fa-solid fa-chevron-up text-[10px]"></i>
							</button>
							<button
								type="button"
								class="w-6 h-6 flex items-center justify-center rounded-sm text-warm-gray-300 hover:text-near-black hover:bg-black/5 disabled:opacity-25 transition-none"
								disabled={i === routes.length - 1}
								onclick={(event) => {
									event.stopPropagation();
									moveRoute(route, 1);
								}}
								title={$_('ui.move_down')}
								aria-label={$_('ui.move_down')}
							>
								<i class="fa-solid fa-chevron-down text-[10px]"></i>
							</button>
						{/if}
						<button
							type="button"
							class={`${mobile ? 'w-9 h-9' : 'w-6 h-6'} flex items-center justify-center rounded-sm text-warm-gray-300 hover:text-red-500 hover:bg-red-50 transition-none`}
							onclick={(event) => {
								event.stopPropagation();
								deleteRoute(route);
							}}
							title={$_('ui.delete_route')}
							aria-label={$_('ui.delete_route')}
						>
							<i class={`fa-solid fa-trash-can ${mobile ? 'text-sm' : 'text-[11px]'}`}></i>
						</button>
					</div>
				</div>

				{#if isExpanded}
					<SelectedRoutePanel route={routes[i]} {mobile} {onPathSelect} />
				{/if}
			</div>
		{/each}
	{/if}
{/if}
