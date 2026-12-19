<script lang="ts">
	import { onDestroy } from 'svelte';
	import { _ } from 'svelte-i18n';
	import type { Point2D } from '@vorstieg/fels-types/types';
	import { segmentPhoto } from '$lib/api/processing.ts';
	import { photoPlacement } from './photo-geometry.ts';
	import { outlinePoints } from './photo-outline.ts';
	import PhotoOverlay from './PhotoOverlay.svelte';

	import type { OutlineTool } from '../tools/OutlineTool.svelte.ts';
	let { tool, source }: { tool: OutlineTool; source: string } = $props();
	let editor = $derived(tool.state);
	let prompts = $state<[number, number, number][]>([]);
	let vertices = $state<Point2D[]>([]);
	let include = $state(true);
	let running = $state<AbortController | null>(null);
	let status = $state('hint');
	let locked = $derived(
		!editor.ui.layers.background.visible ||
			editor.ui.layers.outlines.locked ||
			!editor.ui.layers.outlines.visible
	);
	let rect = $derived(
		photoPlacement(
			{ width: editor.topo.imageAspectRatio || 1, height: 1 },
			editor.viewport,
			editor.topo.backgroundFit
		)
	);
	function reset() {
		running?.abort();
		running = null;
		prompts = [];
		vertices = [];
		include = true;
		status = 'hint';
	}
	onDestroy(() => running?.abort());

	async function prompt(event: PointerEvent & { currentTarget: SVGRectElement }) {
		if (event.button !== 0 || running || locked || prompts.length >= 32) return;
		const matrix = event.currentTarget.getScreenCTM();
		if (!matrix) return;
		const point = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse());
		const x = (point.x - rect.x) / rect.width,
			y = (point.y - rect.y) / rect.height;
		if (x < 0 || x > 1 || y < 0 || y > 1) return;
		const request = new AbortController();
		running = request;
		prompts.push([x, y, include ? 1 : 0]);
		status = 'processing';
		try {
			const result = await segmentPhoto(source, prompts, request.signal);
			if (request.signal.aborted) return;
			vertices = outlinePoints(result, editor.viewport, editor.topo.backgroundFit);
			status = vertices.length ? 'review' : 'empty';
		} catch {
			if (!request.signal.aborted) {
				prompts.pop();
				status = 'error';
			}
		} finally {
			if (running === request) running = null;
		}
	}
	function accept() {
		if (locked || running || vertices.length < 4) return;
		tool.commitPhotoOutline($state.snapshot(vertices));
		reset();
	}
</script>

{#if locked}
	<p class="text-xs">{$_('rock.locked')}</p>
{:else}
	<PhotoOverlay {editor}>
		{#snippet children(width, height, zoom)}
			{#if vertices.length}
				<polygon
					data-testid="rock-preview"
					points={vertices.map(([x, y]) => [x * width, y * height].join(',')).join(' ')}
					fill="#2a9d99"
					fill-opacity="0.24"
					stroke="white"
					stroke-width={4 / zoom}
				/>
				<polygon
					points={vertices.map(([x, y]) => [x * width, y * height].join(',')).join(' ')}
					fill="none"
					stroke="#0075de"
					stroke-width={2 / zoom}
				/>
			{/if}
			{#each prompts as [x, y, label]}
				<g
					transform="translate({rect.x + x * rect.width},{rect.y + y * rect.height}) scale({1 /
						zoom})"
				>
					<circle r="9" stroke="white" stroke-width="2" fill={label ? '#0075de' : '#615d59'} />
					<path d={label ? 'M-4 0H4M0 -4V4' : 'M-4 0H4'} stroke="white" stroke-width="2" />
				</g>
			{/each}
			<rect
				data-testid="rock-target"
				role="presentation"
				x={Math.max(0, rect.x)}
				y={Math.max(0, rect.y)}
				width={Math.min(width, rect.width)}
				height={Math.min(height, rect.height)}
				fill="transparent"
				class="pointer-events-auto cursor-crosshair"
				onpointerdown={prompt}
			/>
		{/snippet}
	</PhotoOverlay>
	<p role="status" class="text-xs text-warm-gray-500" class:text-red-700={status === 'error'}>
		{$_('rock.' + status)}
	</p>
	{#if running}
		<button type="button" onclick={reset}>{$_('ui.cancel')}</button>
	{:else}
		{#if prompts.length < 32}
			<div class="grid grid-cols-2 gap-2">
				<button type="button" aria-pressed={include} onclick={() => (include = true)}
					>+ {$_('rock.include')}</button
				>
				<button
					type="button"
					data-testid="rock-exclude"
					aria-pressed={!include}
					disabled={!prompts.length}
					onclick={() => (include = false)}>− {$_('rock.exclude')}</button
				>
			</div>
		{:else}<p class="text-xs">{$_('rock.limit')}</p>{/if}
		{#if vertices.length}
			<button type="button" data-testid="rock-accept" class="primary" onclick={accept}
				>{$_('rock.accept')}</button
			>
		{/if}
		{#if prompts.length}<button type="button" onclick={reset}>{$_('rock.reset')}</button>{/if}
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
