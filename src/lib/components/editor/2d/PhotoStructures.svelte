<script lang="ts">
	import { onDestroy } from 'svelte';
	import { _ } from 'svelte-i18n';
	import type { Point2D } from '@vorstieg/fels-types/types';
	import { detectPhotoStructures } from '$lib/api/processing.ts';
	import { photoPlacement } from './photo-geometry.ts';
	import {
		decodeStructureGuide,
		structureLines,
		traceGuidedSpan,
		type DecodedStructureGuide
	} from './photo-structures.ts';
	import PhotoOverlay from './PhotoOverlay.svelte';
	import type { OutlineTool } from '../tools/OutlineTool.svelte.ts';

	let { tool, source }: { tool: OutlineTool; source: string } = $props();
	let editor = $derived(tool.state);
	let proposals = $state<{ id: number; points: Point2D[] }[]>([]);
	let selectedId = $state<number | null>(null);
	let guide = $state.raw<DecodedStructureGuide | null>(null);
	let photoSize = $state<{ width: number; height: number } | null>(null);
	let tracing = $state(false);
	let traceStart = $state<Point2D | null>(null);
	let running = $state<AbortController | null>(null);
	let status = $state<'hint' | 'processing' | 'review' | 'empty' | 'error'>('hint');
	let nextId = 0;

	let locked = $derived(
		!editor.ui.layers.background.visible ||
			editor.ui.layers.outlines.locked ||
			!editor.ui.layers.outlines.visible
	);
	let rect = $derived(
		photoPlacement(
			photoSize ?? { width: editor.topo.imageAspectRatio || 1, height: 1 },
			editor.viewport,
			editor.topo.backgroundFit
		)
	);
	let selected = $derived(proposals.find((p) => p.id === selectedId) ?? null);

	function cancel() {
		running?.abort();
		running = null;
		if (status === 'processing') status = proposals.length || guide ? 'review' : 'hint';
	}

	function reset() {
		cancel();
		proposals = [];
		selectedId = null;
		guide = null;
		photoSize = null;
		tracing = false;
		traceStart = null;
		status = 'hint';
	}

	onDestroy(() => running?.abort());

	async function detect() {
		if (locked || running) return;
		const request = new AbortController();
		running = request;
		selectedId = null;
		tracing = false;
		traceStart = null;
		status = 'processing';
		try {
			const result = await detectPhotoStructures(source, request.signal);
			if (request.signal.aborted) return;
			photoSize = { width: result.width, height: result.height };
			guide = decodeStructureGuide(result.guide);
			proposals = structureLines(result, editor.viewport, editor.topo.backgroundFit).map(
				(points) => ({ id: nextId++, points })
			);
			status = proposals.length || guide ? 'review' : 'empty';
		} catch {
			if (!request.signal.aborted) status = 'error';
		} finally {
			if (running === request) running = null;
		}
	}

	function addSelected() {
		if (locked || !selected) return;
		tool.commitPhotoOutline($state.snapshot(selected.points));
		proposals = proposals.filter((p) => p.id !== selected.id);
		selectedId = null;
	}

	function dismissSelected() {
		if (!selected) return;
		proposals = proposals.filter((p) => p.id !== selected.id);
		selectedId = null;
	}

	function addAll() {
		if (locked || !proposals.length) return;
		for (const item of proposals) {
			tool.commitPhotoOutline($state.snapshot(item.points));
		}
		proposals = [];
		selectedId = null;
	}

	function toggleTrace() {
		if (!guide) return;
		tracing = !tracing;
		traceStart = null;
		selectedId = null;
	}

	function handleTraceClick(event: PointerEvent & { currentTarget: SVGRectElement }) {
		if (event.button !== 0 || locked || !tracing || !guide) return;
		const matrix = event.currentTarget.getScreenCTM();
		if (!matrix) return;
		const pt = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse());
		const { baseWidth, baseHeight } = editor.viewport;
		const norm: Point2D = [
			Math.min(1, Math.max(0, Math.max(rect.x, Math.min(rect.x + rect.width, pt.x)) / baseWidth)),
			Math.min(1, Math.max(0, Math.max(rect.y, Math.min(rect.y + rect.height, pt.y)) / baseHeight))
		];
		if (!traceStart) {
			traceStart = norm;
			return;
		}
		const traced = traceGuidedSpan(guide, traceStart, norm, editor.viewport, rect);
		traceStart = null;
		tracing = false;
		if (traced.length >= 2) {
			tool.commitPhotoOutline(traced);
		}
	}

	function polylinePoints(points: Point2D[], width: number, height: number) {
		return points.map(([x, y]) => `${x * width},${y * height}`).join(' ');
	}
</script>

{#if locked}
	<p class="text-xs">{$_('rock.locked')}</p>
{:else}
	<PhotoOverlay {editor}>
		{#snippet children(width, height, zoom)}
			<g stroke-linecap="round" stroke-linejoin="round" fill="none">
				{#each proposals as item (item.id)}
					{@const active = item.id === selectedId}
					{@const pts = polylinePoints(item.points, width, height)}
					<polyline points={pts} stroke="#151514bb" stroke-width={6 / zoom} />
					<polyline
						points={pts}
						stroke={active ? '#38e2ce' : 'white'}
						stroke-width={4 / zoom}
					/>
					<polyline
						data-testid="structure-proposal"
						points={pts}
						stroke={active ? '#116a66' : '#0075de'}
						stroke-width={2.5 / zoom}
					/>
					{#if !tracing}
						<polyline
							data-testid="structure-hit"
							role="button"
							tabindex="0"
							points={pts}
							stroke="transparent"
							stroke-width={18 / zoom}
							style="pointer-events: stroke"
							class="cursor-pointer"
							onclick={() => (selectedId = item.id)}
							onkeydown={(e) => {
								if (e.key === 'Enter' || e.key === ' ') {
									e.preventDefault();
									selectedId = item.id;
								}
							}}
						/>
					{/if}
				{/each}
				{#if tracing && traceStart}
					<circle
						data-testid="structure-trace-start"
						cx={traceStart[0] * width}
						cy={traceStart[1] * height}
						r={6 / zoom}
						fill="#0075de"
						stroke="white"
						stroke-width={2 / zoom}
					/>
				{/if}
			</g>
			{#if tracing}
				<rect
					data-testid="structure-trace-target"
					role="presentation"
					x={Math.max(0, rect.x)}
					y={Math.max(0, rect.y)}
					width={Math.min(width, rect.width)}
					height={Math.min(height, rect.height)}
					fill="transparent"
					class="pointer-events-auto cursor-crosshair"
					onpointerdown={handleTraceClick}
				/>
			{/if}
		{/snippet}
	</PhotoOverlay>

	<p role="status" class="text-xs text-warm-gray-500" class:text-red-700={status === 'error'}>
		{#if tracing}
			{$_(traceStart ? 'structures.traceEnd' : 'structures.traceStart')}
		{:else}
			{$_('structures.' + status)}
		{/if}
	</p>

	{#if running}
		<button type="button" onclick={cancel}>{$_('ui.cancel')}</button>
	{:else}
		<button type="button" data-testid="structures-detect" class="primary" onclick={detect}>
			{$_(proposals.length || guide ? 'structures.redetect' : 'structures.detect')}
		</button>
		{#if selected}
			<div class="grid grid-cols-2 gap-2">
				<button type="button" data-testid="structures-add" class="primary" onclick={addSelected}>
					{$_('structures.add')}
				</button>
				<button type="button" data-testid="structures-dismiss" onclick={dismissSelected}>
					{$_('structures.dismiss')}
				</button>
			</div>
		{/if}
		{#if proposals.length}
			<button type="button" data-testid="structures-add-all" onclick={addAll}>
				{$_('structures.addAll', { values: { count: proposals.length } })}
			</button>
		{/if}
		{#if guide}
			<button
				type="button"
				data-testid="structures-trace"
				aria-pressed={tracing}
				onclick={toggleTrace}
			>
				{$_('structures.trace')}
			</button>
		{/if}
		{#if proposals.length || guide}
			<button type="button" onclick={reset}>{$_('structures.clear')}</button>
		{/if}
	{/if}
{/if}

<style>
	button {
		background: rgba(0, 0, 0, 0.05);
		padding: 8px;
		font-size: 13px;
		font-weight: 600;
		border-radius: 2px;
	}
	button:disabled {
		opacity: 0.5;
	}
	button[aria-pressed='true'],
	button.primary {
		background: #0075de;
		color: white;
	}
</style>
