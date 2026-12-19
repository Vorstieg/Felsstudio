<script lang="ts">
	import type { Snippet } from 'svelte';
	import type { createTopo2DEditorState } from '$lib/state/topo-2d-editor-state.svelte.ts';
	let {
		editor,
		children
	}: {
		editor: ReturnType<typeof createTopo2DEditorState>;
		children: Snippet<[number, number, number]>;
	} = $props();
	let width = $derived(editor.viewport.baseWidth);
	let height = $derived(editor.viewport.baseHeight);
	let transform = $derived(editor.viewport.transform as { x: number; y: number; k: number } | null);
	// The panel is fixed and clips its contents. Place previews alongside the canvas.
	function placeOnCanvas(node: SVGSVGElement) {
		const viewport = node.closest('[data-photo-viewport]');
		viewport?.appendChild(node);
		return { destroy: () => node.remove() };
	}
</script>

<!-- Keep unreviewed previews out of the editor's export SVG. -->
<svg
	use:placeOnCanvas
	class="absolute inset-0 h-full w-full pointer-events-none"
	viewBox="0 0 {width} {height}"
>
	{#if transform}
		<g transform="translate({transform.x},{transform.y}) scale({transform.k})">
			{@render children(width, height, transform.k)}
		</g>
	{/if}
</svg>
