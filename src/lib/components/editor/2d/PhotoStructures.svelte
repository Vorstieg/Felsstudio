<script lang="ts">
	import { onDestroy, untrack } from 'svelte';
	import { _ } from 'svelte-i18n';
	import type { Point2D } from '@vorstieg/fels-types/types';
	import { detectPhotoStructures } from '$lib/api/processing.ts';
	import { photoPlacement } from './photo-geometry.ts';
	import {
		clearCachedPhotoStructures,
		decodeStructureGuide,
		getCachedPhotoStructures,
		setCachedPhotoStructures,
		structureLines,
		traceGuidedSpan,
		type DecodedStructureGuide,
		type StructureProposal
	} from './photo-structures.ts';
	import PhotoOverlay from './PhotoOverlay.svelte';
	import type { OutlineTool } from '../tools/OutlineTool.svelte.ts';

	let { tool, source }: { tool: OutlineTool; source: string } = $props();
	let editor = $derived(tool.state);
	let fit = $derived<'cover' | 'contain'>(
		editor.topo.backgroundFit === 'cover' ? 'cover' : 'contain'
	);

	// Restore cached proposals & trace guidance for this photo so switching tools is instant.
	const initialCache = untrack(() =>
		getCachedPhotoStructures(source, editor.topo.backgroundFit ?? 'contain')
	);
	let proposals = $state<StructureProposal[]>(initialCache?.proposals ?? []);
	let selectedId = $state<number | null>(null);
	let guide = $state.raw<DecodedStructureGuide | null>(initialCache?.guide ?? null);
	let photoSize = $state<{ width: number; height: number } | null>(initialCache?.photoSize ?? null);
	let tracing = $state(false);
	let traceSpans = $state<Point2D[][]>([]);
	let running = $state<AbortController | null>(null);
	let status = $state<'hint' | 'processing' | 'review' | 'empty' | 'error'>(
		initialCache && (initialCache.proposals.length || initialCache.guide) ? 'review' : 'hint'
	);
	let nextId = initialCache?.nextId ?? 0;
	let dragVertex = $state<{ proposalId: number; index: number; pointerId: number } | null>(null);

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
	let tracePoints = $derived(traceSpans.flat());
	let traceLast = $derived(traceSpans.at(-1)?.at(-1) ?? null);

	function syncCache() {
		if (!photoSize) return;
		setCachedPhotoStructures(source, {
			photoSize: $state.snapshot(photoSize),
			guide,
			proposals: $state.snapshot(proposals),
			nextId,
			fit
		});
	}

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
		traceSpans = [];
		dragVertex = null;
		status = 'hint';
		clearCachedPhotoStructures(source);
	}

	onDestroy(() => running?.abort());

	async function detect() {
		if (locked || running) return;
		const request = new AbortController();
		running = request;
		selectedId = null;
		tracing = false;
		traceSpans = [];
		dragVertex = null;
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
			syncCache();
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
		syncCache();
	}

	function dismissSelected() {
		if (!selected) return;
		proposals = proposals.filter((p) => p.id !== selected.id);
		selectedId = null;
		syncCache();
	}

	function addAll() {
		if (locked || !proposals.length) return;
		for (const item of proposals) {
			tool.commitPhotoOutline($state.snapshot(item.points));
		}
		proposals = [];
		selectedId = null;
		syncCache();
	}

	function toggleTrace() {
		if (!guide) return;
		tracing = !tracing;
		traceSpans = [];
		selectedId = null;
		dragVertex = null;
	}

	function toNormalizedCanvasPoint(event: PointerEvent, element: SVGGraphicsElement): Point2D | null {
		const matrix = element.getScreenCTM();
		if (!matrix) return null;
		const pt = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse());
		const { baseWidth, baseHeight } = editor.viewport;
		return [
			Math.min(1, Math.max(0, Math.max(rect.x, Math.min(rect.x + rect.width, pt.x)) / baseWidth)),
			Math.min(1, Math.max(0, Math.max(rect.y, Math.min(rect.y + rect.height, pt.y)) / baseHeight))
		];
	}

	function handleTraceDown(event: PointerEvent & { currentTarget: SVGRectElement }) {
		if ((event.pointerType === 'mouse' && event.button !== 0) || !event.isPrimary) return;
		if (locked || !tracing || !guide) return;
		event.preventDefault();
		const norm = toNormalizedCanvasPoint(event, event.currentTarget);
		if (!norm) return;
		if (!traceLast) {
			traceSpans = [[norm]];
			return;
		}
		const traced = traceGuidedSpan(guide, traceLast, norm, editor.viewport, rect);
		if (traced.length >= 2) {
			traceSpans = [...traceSpans, traced.slice(1)];
		}
	}

	function undoTracePoint() {
		if (!traceSpans.length) return;
		traceSpans = traceSpans.slice(0, -1);
	}

	function finishTrace() {
		if (locked || tracePoints.length < 2) return;
		tool.commitPhotoOutline($state.snapshot(tracePoints));
		traceSpans = [];
		tracing = false;
	}

	function startVertexDrag(
		event: PointerEvent & { currentTarget: SVGCircleElement },
		proposalId: number,
		index: number
	) {
		if ((event.pointerType === 'mouse' && event.button !== 0) || !event.isPrimary) return;
		if (locked || tracing) return;
		event.preventDefault();
		event.stopPropagation();
		event.currentTarget.setPointerCapture(event.pointerId);
		dragVertex = { proposalId, index, pointerId: event.pointerId };
	}

	function moveVertexDrag(event: PointerEvent & { currentTarget: SVGCircleElement }) {
		if (!dragVertex || dragVertex.pointerId !== event.pointerId) return;
		event.preventDefault();
		const norm = toNormalizedCanvasPoint(event, event.currentTarget);
		if (!norm) return;
		const target = proposals.find((p) => p.id === dragVertex!.proposalId);
		if (!target) return;
		target.points[dragVertex.index] = norm;
	}

	function endVertexDrag(event: PointerEvent) {
		if (!dragVertex || dragVertex.pointerId !== event.pointerId) return;
		dragVertex = null;
		syncCache();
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
							stroke-width={26 / zoom}
							style="pointer-events: stroke; touch-action: none"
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
					{#if active && !tracing}
						{#each item.points as [vx, vy], vIdx}
							<circle
								cx={vx * width}
								cy={vy * height}
								r={6.5 / zoom}
								fill="white"
								stroke="#0075de"
								stroke-width={2 / zoom}
								style="pointer-events: none"
							/>
							<circle
								data-testid="structure-vertex"
								role="presentation"
								cx={vx * width}
								cy={vy * height}
								r={20 / zoom}
								fill="transparent"
								style="pointer-events: all; touch-action: none"
								class="cursor-move"
								onpointerdown={(e) => startVertexDrag(e, item.id, vIdx)}
								onpointermove={moveVertexDrag}
								onpointerup={endVertexDrag}
								onpointercancel={endVertexDrag}
							/>
						{/each}
					{/if}
				{/each}

				{#if tracing && tracePoints.length > 1}
					{@const tPts = polylinePoints(tracePoints, width, height)}
					<polyline points={tPts} stroke="white" stroke-width={5 / zoom} />
					<polyline
						data-testid="structure-trace-preview"
						points={tPts}
						stroke="#2a9d99"
						stroke-width={3 / zoom}
					/>
				{/if}
				{#if tracing}
					{#each traceSpans as span}
						{@const anchor = span[span.length - 1]}
						<circle
							data-testid="structure-trace-start"
							cx={anchor[0] * width}
							cy={anchor[1] * height}
							r={6.5 / zoom}
							fill="#0075de"
							stroke="white"
							stroke-width={2 / zoom}
						/>
					{/each}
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
					style="touch-action: none"
					class="pointer-events-auto cursor-crosshair"
					onpointerdown={handleTraceDown}
					ondblclick={finishTrace}
				/>
			{/if}
		{/snippet}
	</PhotoOverlay>

	<p role="status" class="text-xs text-warm-gray-500" class:text-red-700={status === 'error'}>
		{#if tracing}
			{$_(
				traceSpans.length >= 2
					? 'structures.traceContinue'
					: traceSpans.length === 1
						? 'structures.traceEnd'
						: 'structures.traceStart'
			)}
		{:else if selected}
			{$_('structures.editHint')}
		{:else}
			{$_('structures.' + status)}
		{/if}
	</p>

	{#if running}
		<button type="button" onclick={cancel}>{$_('ui.cancel')}</button>
	{:else if tracing}
		<div class="grid grid-cols-2 gap-2">
			<button
				type="button"
				data-testid="structures-trace-finish"
				class="primary"
				disabled={traceSpans.length < 2}
				onclick={finishTrace}
			>
				{$_('trace.finish')}
			</button>
			<button
				type="button"
				data-testid="structures-trace-undo"
				disabled={!traceSpans.length}
				onclick={undoTracePoint}
			>
				{$_('trace.undo')}
			</button>
		</div>
		<button type="button" onclick={toggleTrace}>{$_('ui.cancel')}</button>
	{:else}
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
		<div class="grid grid-cols-2 gap-2">
			<button
				type="button"
				data-testid="structures-detect"
				class={proposals.length || guide ? '' : 'primary col-span-2'}
				onclick={detect}
			>
				{$_(proposals.length || guide ? 'structures.redetect' : 'structures.detect')}
			</button>
			{#if guide}
				<button
					type="button"
					data-testid="structures-trace"
					class="primary"
					aria-pressed={tracing}
					onclick={toggleTrace}
				>
					{$_('structures.trace')}
				</button>
			{/if}
			{#if proposals.length}
				<button type="button" data-testid="structures-add-all" onclick={addAll}>
					{$_('structures.addAll', { values: { count: proposals.length } })}
				</button>
			{/if}
			{#if proposals.length || guide}
				<button type="button" onclick={reset}>{$_('structures.clear')}</button>
			{/if}
		</div>
	{/if}
{/if}

<style>
	button {
		background: rgba(0, 0, 0, 0.05);
		padding: 10px 8px;
		min-height: 40px;
		font-size: 13px;
		font-weight: 600;
		border-radius: 2px;
		touch-action: manipulation;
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
