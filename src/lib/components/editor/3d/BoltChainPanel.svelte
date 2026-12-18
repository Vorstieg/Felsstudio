<script lang="ts">
	import { _ } from 'svelte-i18n';
	import { Vector3 } from 'three';
	import { suggestBoltChains } from '$lib/assets/js/bolt-chains.ts';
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
	let proposals = $derived.by(() => {
		if (!open) return [];
		// Find the vertical in the displayed model, but keep all edits in model coordinates.
		const matrix = getModelMatrix(editor.ui);
		const local = editor.clustering.clusters;
		const byId = new Map(local.map((c) => [c.id, c]));
		const world = local.map((c) => ({
			...c,
			anchor: new Vector3(...c.anchor).applyMatrix4(matrix).toArray() as Point3
		}));
		return suggestBoltChains(world, 1).map((chain) => chain.map((c) => byId.get(c.id)!));
	});
	let available = $derived(proposals.filter((chain) => !hasBoltChain(editor.topo, chain)));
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
		<p class="my-2 text-xs text-warm-gray-500">
			{$_(available.length ? 'ui.chain_review' : 'ui.chain_empty')}
		</p>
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
