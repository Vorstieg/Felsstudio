<script lang="ts">
	import { _ } from 'svelte-i18n';
	import { Vector3 } from 'three';
	import { suggestBoltChains } from '$lib/assets/js/bolt-chains.ts';
	import { findBoltChainFilters } from '$lib/assets/js/bolt-chain-filters.ts';
	import { getClusteringParams } from '$lib/assets/js/clustering.ts';
	import { getModelMatrix } from '$lib/assets/js/model-view.ts';
	import type { Point3, TopoCluster } from '$lib/state/clustering-types.ts';
	import type { createTopo2DEditorState } from '$lib/state/topo-2d-editor-state.svelte.ts';
	import { applyBoltChain, hasBoltChain } from './apply-bolt-chain.ts';

	let {
		editor,
		onPreview
	}: {
		editor: ReturnType<typeof createTopo2DEditorState>;
		onPreview: (_points: Point3[]) => void;
	} = $props();

	let open = $state(false);
	let selected = $state.raw<TopoCluster[] | null>(null);

	function findChains(local: TopoCluster[]) {
		// Find the vertical in the displayed model, but keep all edits in model coordinates.
		const matrix = getModelMatrix(editor.ui);
		const byId = new Map(local.map((c) => [c.id, c]));
		const world = local.map((c) => ({
			...c,
			anchor: new Vector3(...c.anchor).applyMatrix4(matrix).toArray() as Point3
		}));
		return suggestBoltChains(world, 1).map((chain) => chain.map((c) => byId.get(c.id)!));
	}

	let proposals = $derived(open ? findChains(editor.clustering.clusters) : []);
	let available = $derived(proposals.filter((chain) => !hasBoltChain(editor.topo, chain)));

	type Filters = ReturnType<typeof getClusteringParams>;
	let filters = $derived(getClusteringParams(editor.clustering));
	let previous = $state.raw<Filters | null>(null);
	let failedFor = $state.raw<TopoCluster[][] | null>(null);
	let hasAnchor = $derived(
		editor.clustering.rawHits.some((h) => h.class === 'anchor' || h.class === 'belay')
	);

	function setFilters(params: Filters) {
		selected = null;
		// The same cluster ID can point to a different bolt after the filters change.
		Object.assign(editor.clustering, params, { selectedClusterId: null, lockedClusterId: null });
	}

	function tryFilters() {
		const next = findBoltChainFilters(
			$state.snapshot(editor.clustering.rawHits),
			filters,
			(clusters) => findChains(clusters).filter((chain) => !hasBoltChain(editor.topo, chain))
		);
		if (!next) {
			failedFor = proposals;
			return;
		}
		previous ??= filters;
		setFilters(next);
	}

	// Reclustering reuses cluster IDs. Never apply a replacement chain without a new preview.
	let preview = $derived(selected && available.includes(selected) ? selected : null);
	$effect(() => {
		onPreview(preview?.map((c) => c.anchor) ?? []);
		return () => onPreview([]);
	});
</script>

<div class="panel mb-2 shrink-0 p-3">
	<button
		class="flex w-full items-center justify-between text-ui-label text-creator-blue"
		aria-expanded={open}
		onclick={() => {
			open = !open;
			selected = null;
		}}
	>
		{$_('ui.chain_suggestions')}
		<i class="fa-solid {open ? 'fa-chevron-up' : 'fa-chevron-down'}" aria-hidden="true"></i>
	</button>
	{#if open}
		<p class="my-2 text-xs text-warm-gray-500" aria-live="polite">
			{#if available.length}
				{$_('ui.chain_review')}
			{:else if proposals.length}
				{$_('ui.chain_added')}
			{:else if !hasAnchor}
				{$_('ui.chain_no_anchor')}
			{:else if failedFor === proposals}
				{$_('ui.chain_filter_failed')}
			{:else}
				{$_('ui.chain_empty')}
			{/if}
		</p>
		{#if previous}
			<button
				class="mb-2 w-full rounded-sm border border-black/10 py-2 text-sm text-creator-blue hover:bg-black/5"
				onclick={() => {
					if (previous) setFilters(previous);
					previous = null;
				}}>{$_('ui.chain_restore')}</button
			>
		{:else if !proposals.length && hasAnchor && failedFor !== proposals}
			<button
				class="w-full rounded-sm border border-black/10 py-2 text-sm text-creator-blue hover:bg-black/5"
				onclick={tryFilters}>{$_('ui.chain_adapt')}</button
			>
		{/if}
		<div class="max-h-36 overflow-y-auto">
			{#each available as chain, index}
				<button
					class="flex w-full justify-between rounded-sm px-2 py-2 text-sm hover:bg-black/5 aria-pressed:bg-creator-blue/10 aria-pressed:text-creator-blue"
					aria-pressed={preview === chain}
					onclick={() => (selected = preview === chain ? null : chain)}
				>
					<span>{$_('ui.chain_preview', { values: { number: index + 1 } })}</span>
					<span>{$_('ui.chain_count', { values: { count: chain.length - 1 } })}</span>
				</button>
			{/each}
		</div>
		{#if preview}
			<button
				class="mt-2 w-full rounded-sm bg-creator-blue py-2 text-sm font-semibold text-white"
				onclick={() => {
					if (preview && applyBoltChain(editor, preview)) selected = null;
				}}
			>
				{$_('ui.chain_add')}
			</button>
		{/if}
	{/if}
</div>
