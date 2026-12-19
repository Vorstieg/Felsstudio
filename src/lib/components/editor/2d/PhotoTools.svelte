<script lang="ts">
	import { _ } from 'svelte-i18n';
	import type { createTopo2DEditorState } from '$lib/state/topo-2d-editor-state.svelte.ts';
	import ToolOptions from '../tools/ToolOptions.svelte';
	import ImageUploader from '../ImageUploader.svelte';
	import PhotoBolts from './PhotoBolts.svelte';
	import PhotoRoutes from './PhotoRoutes.svelte';

	let { editor }: { editor: ReturnType<typeof createTopo2DEditorState> } = $props();
	let tab = $state('bolts');
	let source = $derived(editor.topo.image2D);
</script>

<ToolOptions title={$_('photo.title')} onClose={() => editor.setActiveTool('select')}>
	{#if typeof source === 'string' && source}
		{#key source}
			{#key editor.topo.backgroundFit}
				<div class="grid grid-cols-2 gap-1 bg-black/5 rounded-sm p-1">
					{#each ['bolts', 'routes'] as key}
						<button
							type="button"
							class="rounded-sm text-xs font-semibold py-2 aria-pressed:bg-white aria-pressed:text-creator-blue hover:bg-white/70"
							data-testid={'photo-' + key}
							aria-pressed={tab === key}
							onclick={() => (tab = key)}>{$_('rock.' + key)}</button
						>
					{/each}
				</div>
				{#if tab === 'routes'}
					<PhotoRoutes {editor} />
				{:else}
					<PhotoBolts {editor} {source} />
				{/if}
			{/key}
		{/key}
	{:else}
		<ImageUploader />
	{/if}
</ToolOptions>
