<script lang="ts">
	import { searchGap } from './photo-search.ts';
	import { insideGap, type Gap } from './photo-gaps.ts';
	import { onMount, onDestroy } from 'svelte';
	import { _ } from 'svelte-i18n';
	import { detectPhoto } from '$lib/api/processing.ts';
	import type { createTopo2DEditorState } from '$lib/state/topo-2d-editor-state.svelte.ts';
	import {
		addPhotoFixpoints,
		duplicateFixpoint,
		newCandidates,
		photoCandidates,
		type Candidate
	} from './photo-geometry.ts';
	import PhotoOverlay from './PhotoOverlay.svelte';

	let {
		editor,
		source,
		gap,
		onAdded,
		onDone
	}: {
		gap?: Gap;
		onDone?: () => void;
		onAdded?: () => void;
		editor: ReturnType<typeof createTopo2DEditorState>;
		source: string;
	} = $props();
	let confidence = $state(0.3);
	let iou = $state(0.5);
	let multiScale = $state(false);
	let running = $state<AbortController | null>(null);
	let status = $state('');
	let progress = $state(0);
	let candidates = $state<Candidate[]>([]);
	// Keep the second batch out of the editable collection until explicitly requested.
	let weaker = $state.raw<Candidate[]>([]);
	let remaining = $derived(
		weaker.filter((item) => !duplicateFixpoint(item, editor.topo.fixPoints))
	);
	let index = $state(0);
	let selected = $derived(candidates[index]);
	let locked = $derived(
		editor.ui.layers.symbols.locked ||
			!editor.ui.layers.symbols.visible ||
			!editor.ui.layers.background.visible
	);

	function cancel() {
		running?.abort();
		running = null;
		status = '';
	}
	onDestroy(cancel);
	onMount(() => {
		if (gap) void start();
	});
	async function start() {
		const request = new AbortController();
		running = request;
		weaker = [];
		const floor = Math.min(confidence, 0.15);
		status = 'upload';
		progress = 0;
		try {
			const report: Parameters<typeof detectPhoto>[3] = (job) => {
				if (request.signal.aborted) return;
				status = job.status;
				progress = job.progress;
			};
			const result = gap
				? await searchGap(
						source,
						gap,
						editor.viewport,
						editor.topo.backgroundFit,
						request.signal,
						report
					)
				: await detectPhoto(source, { confidence: floor, iou, multiScale }, request.signal, report);
			if (request.signal.aborted) return;
			const region = gap;
			const hits = photoCandidates(result, editor.viewport, editor.topo.backgroundFit);
			const fresh = newCandidates(
				hits.filter((item) =>
					region ? insideGap(region, item, editor.viewport) : item.confidence >= floor
				),
				editor.topo.fixPoints
			);
			candidates = region ? fresh : fresh.filter((item) => item.confidence >= confidence);
			weaker = region ? [] : fresh.filter((item) => item.confidence < confidence);
			index = 0;
			status = candidates.length ? '' : 'empty';
		} catch {
			if (!request.signal.aborted) {
				status = 'error';
			}
		} finally {
			if (running === request) running = null;
		}
	}
	function reviewWeaker() {
		candidates = remaining.map((item) => ({ ...item }));
		weaker = [];
		index = 0;
		status = '';
	}
	function review(action: 'accept' | 'reject' | 'all') {
		if (locked || !selected) return;
		if (
			action !== 'reject' &&
			editor.commit($_('photo.add'), (doc) =>
				addPhotoFixpoints(doc.fixPoints, action === 'all' ? candidates : [selected])
			)
		)
			onAdded?.();
		if (action === 'all') candidates = [];
		else {
			candidates.splice(index, 1);
			if (action === 'accept') candidates = newCandidates(candidates, editor.topo.fixPoints);
		}
		if (index >= candidates.length) index = 0;
		status = candidates.length ? '' : 'done';
		if (!candidates.length && !remaining.length) onDone?.();
	}

	let drag: { id: number; start: DOMPoint; x: number; y: number; matrix: DOMMatrix } | null = null;
	function down(event: PointerEvent & { currentTarget: SVGGElement }, i: number) {
		if (event.button !== 0) return;
		const matrix =
			event.currentTarget.parentElement instanceof SVGGElement
				? event.currentTarget.parentElement.getScreenCTM()?.inverse()
				: null;
		if (!matrix) return;
		event.preventDefault();
		index = i;
		event.currentTarget.setPointerCapture(event.pointerId);
		drag = {
			id: event.pointerId,
			start: new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix),
			x: selected.x,
			y: selected.y,
			matrix
		};
	}
	function move(event: PointerEvent & { currentTarget: SVGGElement }) {
		if (
			!drag ||
			drag.id !== event.pointerId ||
			!event.currentTarget.hasPointerCapture(event.pointerId)
		)
			return;
		const point = new DOMPoint(event.clientX, event.clientY).matrixTransform(drag.matrix);
		selected.x = Math.min(
			1,
			Math.max(0, drag.x + (point.x - drag.start.x) / editor.viewport.baseWidth)
		);
		selected.y = Math.min(
			1,
			Math.max(0, drag.y + (point.y - drag.start.y) / editor.viewport.baseHeight)
		);
	}
</script>

{#if locked}
	<p class="text-xs text-warm-gray-500">{$_('photo.locked')}</p>
{:else if selected}
	{@const { baseWidth, baseHeight } = editor.viewport}
	{@const x = selected.x * baseWidth}
	{@const y = selected.y * baseHeight}
	{@const w = selected.width * baseWidth}
	{@const h = selected.height * baseHeight}
	{@const span = Math.max(w, h) * 4}
	<!-- Inspect tiny hangers at a useful scale without moving the editor viewport. -->
	<svg
		class="w-full shrink-0 rounded-sm bg-warm-white"
		aria-hidden="true"
		viewBox="{x - span} {y - span / 2} {span * 2} {span}"
	>
		<image
			href={source}
			width={baseWidth}
			height={baseHeight}
			preserveAspectRatio={editor.topo.backgroundFit === 'cover'
				? 'xMidYMid slice'
				: 'xMidYMid meet'}
		/>
		<rect
			x={x - w / 2}
			y={y - h / 2}
			width={w}
			height={h}
			fill="none"
			stroke="white"
			stroke-width="3"
			vector-effect="non-scaling-stroke"
		/>
		<rect
			x={x - w / 2}
			y={y - h / 2}
			width={w}
			height={h}
			fill="none"
			stroke="#0075de"
			stroke-width="1.5"
			vector-effect="non-scaling-stroke"
		/>
	</svg>
	<PhotoOverlay {editor}>
		{#snippet children(width, height, zoom)}
			{#each candidates as item, i (item.id)}
				<g
					data-testid="photo-marker"
					transform="translate({item.x * width},{item.y * height})"
					role="button"
					tabindex="0"
					aria-label={$_('topo.fixpoints.' + item.type) + ' ' + (i + 1)}
					aria-pressed={i === index}
					class="pointer-events-auto cursor-move"
					style="touch-action: none"
					onpointerdown={(event) => down(event, i)}
					onpointermove={move}
					onlostpointercapture={() => (drag = null)}
					onkeydown={(event) => {
						if (event.key === 'Enter' || event.key === ' ') {
							event.preventDefault();
							index = i;
						}
					}}
				>
					<rect
						x={(-item.width * width) / 2}
						y={(-item.height * height) / 2}
						width={item.width * width}
						height={item.height * height}
						stroke="white"
						fill="#0075de"
						fill-opacity="0.15"
						stroke-width={1 / zoom}
					/>
					<g transform="scale({1 / zoom})">
						{#if i === index}<circle r="14" fill="none" stroke="#0075de" stroke-width="4" /><circle
								r="16"
								fill="none"
								stroke="white"
							/>{/if}
						<circle
							r="10"
							stroke="white"
							stroke-width="2"
							fill={item.type === 'bolt' ? '#0075de' : '#2a9d99'}
						/>
						{#if item.type === 'bolt'}<circle r="3" fill="white" />{:else}<path
								d="M-5 0L0 -5L5 0L0 5Z"
								fill="white"
							/>{/if}
					</g>
				</g>
			{/each}
		{/snippet}
	</PhotoOverlay>
	<div class="flex items-center justify-between gap-2 text-xs">
		<button
			type="button"
			aria-label={$_('photo.previous')}
			onclick={() => (index = (index + candidates.length - 1) % candidates.length)}>‹</button
		>
		<span aria-live="polite"
			>{index + 1} / {candidates.length} · {Math.round(selected.confidence * 100)} %</span
		>
		<button
			type="button"
			aria-label={$_('photo.next')}
			onclick={() => (index = (index + 1) % candidates.length)}>›</button
		>
	</div>
	<select
		aria-label={$_('photo.type')}
		data-testid="photo-type"
		class="rounded-sm bg-black/5 p-2 text-sm"
		bind:value={selected.type}
	>
		<option value="bolt">{$_('topo.fixpoints.bolt')}</option>
		<option value="belay">{$_('photo.anchor')}</option>
	</select>
	<p class="text-xs text-warm-gray-500">{$_('photo.drag')}</p>
	<div class="grid grid-cols-2 gap-2">
		<button type="button" data-testid="photo-reject" onclick={() => review('reject')}
			>{$_('photo.reject')}</button
		>
		<button type="button" data-testid="photo-accept" onclick={() => review('accept')}
			>{$_('photo.accept')}</button
		>
	</div>
	<button type="button" data-testid="photo-accept-all" class="primary" onclick={() => review('all')}
		>{$_('photo.all')} ({candidates.length})</button
	>
	{#if !gap && selected.confidence < confidence}
		<p class="text-xs text-warm-gray-500">
			{$_('photo.weakerHint', { values: { percent: Math.round(confidence * 100) } })}
		</p>
	{:else if remaining.length}
		<p class="text-xs text-warm-gray-500">{$_('photo.moreLater')}</p>
	{/if}
{:else if remaining.length}
	<p role="status" class="text-xs text-warm-gray-500">
		{$_('photo.weakerHint', { values: { percent: Math.round(confidence * 100) } })}
	</p>
	<button type="button" data-testid="photo-review-weaker" onclick={reviewWeaker}>
		{$_('photo.reviewWeaker', { values: { count: remaining.length } })}
	</button>
{:else}
	{#if status}<p role="status" class="text-xs" class:text-red-700={status === 'error'}>
			{$_(gap && status === 'empty' ? 'photoRoutes.clear' : 'photo.' + status)}
			{#if running && progress > 0}{Math.round(progress)} %{/if}
		</p>{/if}
	{#if running}
		<button
			type="button"
			data-testid="photo-cancel"
			onclick={() => {
				cancel();
				onDone?.();
			}}>{$_('ui.cancel')}</button
		>
	{:else if !gap}
		<p class="text-xs text-warm-gray-500">{$_('photo.hint')}</p>
		<form
			class="flex flex-col gap-3 text-xs"
			onsubmit={(event) => {
				event.preventDefault();
				void start();
			}}
		>
			<div class="grid grid-cols-2 gap-2">
				<label
					>{$_('photo.confidence')}<input
						data-testid="photo-confidence"
						type="number"
						min="0.01"
						max="1"
						step="0.01"
						required
						bind:value={confidence}
					/></label
				>
				<label
					>{$_('photo.iou')}<input
						type="number"
						min="0"
						max="1"
						step="0.01"
						required
						bind:value={iou}
					/></label
				>
			</div>
			<label class="flex items-center gap-2"
				><input type="checkbox" bind:checked={multiScale} />{$_('photo.multi')}</label
			>
			<button class="primary" data-testid="photo-detect" type="submit">{$_('photo.detect')}</button>
		</form>
	{/if}
{/if}

{#if !locked && !gap && (selected ? selected.confidence < confidence : remaining.length)}
	<button
		type="button"
		data-testid="photo-skip-weaker"
		onclick={() => {
			weaker = [];
			candidates = [];
			status = 'done';
		}}>{$_('photo.skipWeaker')}</button
	>
{/if}

{#if gap && !running}
	<button type="button" data-testid="photo-route-back" onclick={onDone}
		>{$_('photoRoutes.back')}</button
	>
{/if}

<style>
	button,
	input[type='number'] {
		border-radius: 2px;
		padding: 8px;
		background: rgba(0, 0, 0, 0.05);
		font-size: 13px;
	}
	input[type='number'] {
		display: block;
		width: 100%;
		margin-top: 4px;
	}
	button {
		font-weight: 600;
		min-width: 36px;
	}
	button.primary {
		background: #0075de;
		color: white;
	}
	button:hover {
		filter: brightness(0.93);
	}
</style>
