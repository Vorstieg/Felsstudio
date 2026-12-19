<script lang="ts">
	import { onMount } from 'svelte';
	import { _ } from 'svelte-i18n';
	import type { Point2D } from '@vorstieg/fels-types/types';
	import PhotoOverlay from './PhotoOverlay.svelte';
	import { photoPlacement } from './photo-geometry.ts';
	import { readTraceImage, traceSpan } from './photo-trace.ts';

	import type { OutlineTool } from '../tools/OutlineTool.svelte.ts';
	let { tool, source }: { tool: OutlineTool; source: string } = $props();
	let editor = $derived(tool.state);
	let image = $state.raw<Awaited<ReturnType<typeof readTraceImage>>>();
	let failed = $state(false);
	let radius = $state(18);
	let spans = $state<Point2D[][]>([]);
	let cursor = $state<Point2D | null>(null);
	let drag: { pointerId: number; before: number } | null = null;
	let straight = $state(false);
	let locked = $derived(
		!editor.ui.layers.background.visible ||
			editor.ui.layers.outlines.locked ||
			!editor.ui.layers.outlines.visible
	);
	let rect = $derived(image && photoPlacement(image, editor.viewport, editor.topo.backgroundFit));
	let zoom = $derived((editor.viewport.transform as { k: number } | null)?.k ?? 1);
	let last = $derived(spans.at(-1)?.at(-1));
	let fixed = $derived(spans.flat());
	let snapped = $derived(
		image && last && cursor && rect && !straight
			? traceSpan(image.pixels, last, cursor, editor.viewport, rect, radius, zoom)
			: null
	);
	let preview = $derived(last && cursor ? (snapped ?? [last, cursor]) : []);
	onMount(() => {
		let active = true;
		readTraceImage(source)
			.then((result) => {
				if (active) image = result;
			})
			.catch(() => {
				if (active) failed = true;
			});
		return () => {
			active = false;
		};
	});
	type TraceEvent = PointerEvent & { currentTarget: SVGRectElement };
	function move(event: TraceEvent) {
		if (!event.isPrimary || !rect) return;
		const matrix = event.currentTarget.getScreenCTM();
		if (!matrix) return;
		const p = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse());
		straight = event.shiftKey;
		const { baseWidth, baseHeight } = editor.viewport;
		cursor = [
			Math.min(1, Math.max(0, Math.max(rect.x, Math.min(rect.x + rect.width, p.x)) / baseWidth)),
			Math.min(1, Math.max(0, Math.max(rect.y, Math.min(rect.y + rect.height, p.y)) / baseHeight))
		];
		// Dragging lays down short spans with the same edge search as explicit clicks.
		if (drag?.pointerId === event.pointerId && !straight) pin(Math.max(24, 2 * radius));
	}
	function pin(minimum: number) {
		if (!cursor) return;
		if (!last) {
			spans.push([cursor]);
			cursor = null;
			return;
		}
		if (
			Math.hypot(
				(cursor[0] - last[0]) * editor.viewport.baseWidth,
				(cursor[1] - last[1]) * editor.viewport.baseHeight
			) *
				zoom <
			minimum
		)
			return;
		spans.push(preview.slice(1));
		cursor = null;
	}
	function down(event: TraceEvent) {
		if (event.button !== 0 || !event.isPrimary) return;
		move(event);
		event.currentTarget.setPointerCapture(event.pointerId);
		drag = { pointerId: event.pointerId, before: spans.length };
		pin(3);
	}
	function up(event: TraceEvent) {
		if (event.pointerId !== drag?.pointerId) return;
		drag = null;
		move(event);
		pin(5);
		cursor = null;
	}
	function cancelDrag() {
		if (drag) spans.length = drag.before;
		drag = null;
		cursor = null;
	}
	function reset() {
		spans = [];
		cursor = null;
	}
	function finish() {
		if (locked || fixed.length < 2) return;
		tool.commitPhotoOutline($state.snapshot(fixed));
		reset();
	}
	function points(line: Point2D[]) {
		return line
			.map(([x, y]) => [x * editor.viewport.baseWidth, y * editor.viewport.baseHeight].join(','))
			.join(' ');
	}
</script>

{#if locked}<p class="text-xs">{$_('rock.locked')}</p>
{:else if !rect}<p role="status" class="text-xs">{$_(failed ? 'trace.error' : 'trace.loading')}</p>
{:else}
	<PhotoOverlay {editor}>
		{#snippet children(width, height, k)}
			<g stroke-linecap="round" stroke-linejoin="round" fill="none">
				{#if fixed.length > 1}
					<polyline points={points(fixed)} stroke="white" stroke-width={5 / k} />
					<polyline
						data-testid="trace-fixed"
						points={points(fixed)}
						stroke="#2a9d99"
						stroke-width={3 / k}
					/>
				{/if}
				{#if preview.length}
					<polyline points={points(preview)} stroke="white" stroke-width={4 / k} />
					<polyline
						data-testid="trace-preview"
						points={points(preview)}
						stroke="#0075de"
						stroke-width={2 / k}
						stroke-dasharray={snapped ? undefined : `${5 / k} ${4 / k}`}
					/>
				{/if}
				{#each spans as span}
					{@const point = span[span.length - 1]}
					<circle
						cx={point[0] * width}
						cy={point[1] * height}
						r={5 / k}
						stroke="white"
						stroke-width={2 / k}
						fill="#0075de"
					/>
				{/each}
			</g>
			<rect
				role="presentation"
				data-testid="trace-target"
				fill="transparent"
				class="pointer-events-auto cursor-crosshair"
				x={Math.max(0, rect.x)}
				y={Math.max(0, rect.y)}
				width={Math.min(width, rect.width)}
				height={Math.min(height, rect.height)}
				onpointerdown={down}
				onpointerup={up}
				onpointercancel={cancelDrag}
				onlostpointercapture={cancelDrag}
				onpointermove={move}
				onpointerleave={() => (cursor = null)}
				ondblclick={finish}
			/>
		{/snippet}
	</PhotoOverlay>
	<p class="text-xs text-warm-gray-500">{$_(last ? 'trace.guide' : 'trace.hint')}</p>
	<label class="text-xs font-semibold"
		>{$_('trace.range')} · {radius} px<input
			class="block w-full mt-2 accent-creator-blue"
			type="range"
			min="5"
			max="40"
			bind:value={radius}
		/></label
	>
	{#if last}
		<button
			type="button"
			class="bg-creator-blue text-white"
			data-testid="trace-finish"
			disabled={spans.length < 2}
			onclick={finish}>{$_('trace.finish')}</button
		>
		<button
			type="button"
			class="bg-black/5"
			data-testid="trace-undo"
			onclick={() => {
				spans.pop();
				cursor = null;
			}}>{$_('trace.undo')}</button
		>
		<button type="button" class="bg-black/5" onclick={reset}>{$_('ui.cancel')}</button>
		{#if cursor && !snapped && !straight}<p class="text-xs text-warm-gray-500">
				{$_('trace.weak')}
			</p>{/if}
	{/if}
{/if}

<style>
	button {
		border-radius: 2px;
		font-size: 13px;
		font-weight: 600;
		padding: 8px;
	}
	button:disabled {
		opacity: 0.5;
	}
</style>
