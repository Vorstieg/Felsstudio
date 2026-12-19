<script lang="ts">
	import { _ } from 'svelte-i18n';
	import type { createTopo2DEditorState } from '$lib/state/topo-2d-editor-state.svelte.ts';
	import {
		photoRoutes,
		photoLinks,
		guidedRoutes,
		sketchRoutes,
		addPhotoRoute,
		hasPhotoRoute,
		type Link
	} from './photo-routes.ts';
	import PhotoBolts from './PhotoBolts.svelte';
	import { routeGaps, type Gap } from './photo-gaps.ts';
	import PhotoRouteSketch from './PhotoRouteSketch.svelte';
	import PhotoOverlay from './PhotoOverlay.svelte';

	type Id = Link['id'];
	let { editor }: { editor: ReturnType<typeof createTopo2DEditorState> } = $props();
	let guided = $state(false);
	let proposals = $derived(photoRoutes(editor.topo.fixPoints, editor.viewport));
	let available = $derived(proposals.filter((chain) => !hasPhotoRoute(editor.topo, chain)));
	let selected = $state.raw<Link[] | null>(null);
	let locked = $derived(
		editor.ui.layers.routes.locked ||
			!editor.ui.layers.routes.visible ||
			!editor.ui.layers.symbols.visible
	);

	let links = $derived(photoLinks(editor.topo.fixPoints, editor.viewport));
	let ready = $derived(
		links.some((p) => p.class === 'bolt') && links.some((p) => p.class === 'belay')
	);
	let start = $state<Id | null>(null);
	let end = $state<Id | null>(null);
	let include = $state<Id[]>([]);
	let exclude = $state<Id[]>([]);
	let path = $state(0);
	let drawing = $state(false);
	let sketch = $state.raw<{ stroke: [number, number][]; tolerance: number } | null>(null);
	let alternatives = $derived(
		sketch
			? sketchRoutes(links, sketch.stroke, sketch.tolerance, start, end, include, exclude)
			: start !== null && end !== null
				? guidedRoutes(links, start, end, include, exclude)
				: []
	);
	let choices = $derived(guided ? alternatives : available);
	let preview = $derived(
		guided
			? (alternatives[path] ?? alternatives[0])
			: selected && available.includes(selected)
				? selected
				: null
	);
	let first = $derived(start ?? preview?.[0]?.id ?? null);
	let last = $derived(end ?? preview?.at(-1)?.id ?? null);
	let matched = $derived(new Set(preview?.map((p) => p.id)));
	let duplicate = $derived(preview && hasPhotoRoute(editor.topo, preview));

	let gaps = $derived(preview ? routeGaps(preview) : []);
	let gapIndex = $state(0);
	let gap = $derived(gaps[gapIndex] ?? gaps[0]);
	let search = $state.raw<{ gap: Gap; chain: Link[] } | null>(null);
	let source = $derived(editor.topo.image2D);
	let canSearch = $derived(!editor.ui.layers.symbols.locked && editor.ui.layers.background.visible);
	function finish(stroke: [number, number][], tolerance: number) {
		drawing = false;
		path = gapIndex = 0;
		sketch = { stroke, tolerance };
	}

	function reset() {
		drawing = false;
		sketch = null;
		gapIndex = 0;
		search = null;
		selected = null;
		start = end = null;
		include = [];
		exclude = [];
		path = 0;
	}

	function pointState(id: Id) {
		if (id === first) return 'start';
		if (id === last) return 'end';
		if (include.includes(id)) return 'included';
		if (exclude.includes(id)) return 'excluded';
		return matched.has(id) ? 'matched' : 'free';
	}

	function pick({ id, class: kind }: Link) {
		// Read the current alternative before resetting the path index.
		const wasMatched = matched.has(id);
		const endpoints = [first, last];
		[start, end] = endpoints;
		gapIndex = 0;
		path = 0;
		if (start === null || end === null || id === start || id === end) {
			sketch = null;
			if (kind === 'bolt') start = start === id ? null : id;
			else end = end === id ? null : id;
			include = [];
			exclude = [];
			return;
		}
		if (include.includes(id)) include = include.filter((p) => p !== id);
		else if (wasMatched) exclude.push(id);
		else {
			exclude = exclude.filter((p) => p !== id);
			include.push(id);
		}
	}
</script>

{#if search && typeof source === 'string'}
	<PhotoBolts
		{source}
		{editor}
		gap={search.gap}
		onAdded={() => {
			if (!guided && search) {
				const chain = search.chain;
				start = chain[0].id;
				end = chain[chain.length - 1].id;
				include = chain.slice(1, -1).map((p) => p.id);
				guided = true;
			}
			path = 0;
			gapIndex = 0;
		}}
		onDone={() => {
			search = null;
		}}
	/>
{:else}
	{#if !locked}
		<div class="flex gap-2">
			{#each ['auto', 'guided'] as mode}
				<button
					type="button"
					class="flex-1 rounded-sm bg-black/5 py-2 text-xs font-semibold hover:bg-black/10 aria-pressed:bg-creator-blue aria-pressed:text-white"
					data-testid={'photo-route-' + mode}
					aria-pressed={guided === (mode === 'guided')}
					onclick={() => {
						if (guided === (mode === 'guided')) return;
						reset();
						guided = !guided;
					}}>{$_('photoRoutes.' + mode)}</button
				>
			{/each}
		</div>
	{/if}

	<p aria-live="polite" class="text-xs text-warm-gray-500">
		{#if locked}{$_('photoRoutes.locked')}
		{:else if guided}
			{#if !ready}{$_('photoRoutes.need')}
			{:else if drawing}{$_('photoRoutes.sketchHint')}
			{:else if sketch && !preview}{$_('photoRoutes.unmatched')}
			{:else if preview}
				{#if choices.length > 1}{$_('photoRoutes.compare')}{' '}{/if}
				{$_('photoRoutes.correct')}
			{:else if start === null && end === null}{$_('photoRoutes.begin')}
			{:else if start === null}{$_('photoRoutes.pickStart')}
			{:else if end === null}{$_('photoRoutes.pickEnd')}
			{:else}{$_('photoRoutes.invalid')}{/if}
		{:else if available.length}{$_('photoRoutes.review')}
		{:else if proposals.length}{$_('ui.chain_added')}
		{:else}{$_('photoRoutes.empty')}{/if}
	</p>
	{#if !locked}
		{#if guided && ready}
			<button
				type="button"
				data-testid="photo-route-draw"
				class="rounded-sm bg-black/5 py-2 text-xs font-semibold hover:bg-black/10"
				onclick={() => (drawing = !drawing)}
				>{$_(drawing ? 'ui.cancel' : sketch ? 'photoRoutes.redraw' : 'photoRoutes.draw')}</button
			>
		{/if}
		{#if !drawing && choices.length}
			<div class="max-h-44 overflow-y-auto">
				{#each choices as chain, index}
					{@const bolts = chain.filter((p) => p.class === 'bolt').length}
					<button
						type="button"
						class="flex w-full justify-between rounded-sm px-2 py-2 text-sm hover:bg-black/5 aria-pressed:bg-creator-blue/10 aria-pressed:text-creator-blue"
						data-testid={guided ? 'photo-route-alternative' : 'photo-route-preview'}
						aria-pressed={preview === chain}
						onclick={() => {
							gapIndex = 0;
							if (guided) path = index;
							else selected = preview === chain ? null : chain;
						}}
					>
						<span
							>{$_(guided ? 'photoRoutes.path' : 'ui.chain_preview', {
								values: { number: index + 1 }
							})}</span
						>
						<span
							>{$_('photoRoutes.count', {
								values: { bolts, stations: chain.length - bolts }
							})}</span
						>
					</button>
				{/each}
			</div>
		{/if}
		{#if preview || (guided && ready)}
			<PhotoOverlay {editor}>
				{#snippet children(width, height, zoom)}
					{#if !drawing && gap && canSearch}
						<rect
							data-testid="photo-gap"
							x={gap.x * width}
							y={gap.y * height}
							width={gap.width * width}
							height={gap.height * height}
							fill="#0075de"
							fill-opacity="0.10"
							stroke="white"
							stroke-width={3 / zoom}
						/>
						<rect
							x={gap.x * width}
							y={gap.y * height}
							width={gap.width * width}
							height={gap.height * height}
							fill="none"
							stroke="#0075de"
							stroke-dasharray="6 4"
							vector-effect="non-scaling-stroke"
							stroke-width="2"
						/>
					{/if}
					{#if !drawing && sketch}
						<polyline
							data-testid="photo-route-stroke"
							points={sketch.stroke.join(' ')}
							fill="none"
							stroke="#2a9d99"
							stroke-width="2"
							stroke-dasharray="6 4"
							vector-effect="non-scaling-stroke"
						/>
					{/if}
					{#if preview && !drawing}
						{@const points = preview
							.map(({ position: [x, y] }) => [x * width, y * height].join(','))
							.join(' ')}
						<g fill="none" stroke-linecap="round" stroke-linejoin="round">
							<polyline {points} stroke="white" stroke-width={5 / zoom} />
							<polyline
								{points}
								stroke="#0075de"
								stroke-width={3 / zoom}
								data-testid="photo-route-line"
							/>
							{#if !guided}
								{#each preview as { position: [x, y] }}
									<circle
										cx={x * width}
										cy={y * height}
										r={5 / zoom}
										stroke="white"
										stroke-width={2 / zoom}
										fill="#0075de"
									/>
								{/each}
							{/if}
						</g>
					{/if}
					{#if guided}
						{#each links as point, index (point.id)}
							{@const state = pointState(point.id)}
							{@const bolt = point.class === 'bolt'}
							{@const label =
								$_(bolt ? 'topo.fixpoints.bolt' : 'photo.anchor') +
								' ' +
								(index + 1) +
								' · ' +
								$_('photoRoutes.' + state)}
							<g
								transform="translate({point.position[0] * width},{point.position[1] *
									height}) scale({1 / zoom})"
								role="button"
								tabindex={drawing ? -1 : 0}
								aria-label={label}
								data-testid="photo-route-point"
								data-id={point.id}
								data-state={state}
								class="pointer-events-auto cursor-pointer"
								onclick={() => !drawing && pick(point)}
								onkeydown={(event) => {
									if (drawing) return;
									if (event.key === 'Enter' || event.key === ' ') {
										event.preventDefault();
										event.stopPropagation();
										pick(point);
									}
								}}
							>
								<title>{label}</title>
								<circle r="13" fill="transparent" />
								<g
									stroke="white"
									stroke-width="2"
									fill={state === 'free'
										? '#615d59'
										: state === 'excluded'
											? '#b91c1c'
											: state === 'matched'
												? '#0075de'
												: '#2a9d99'}
								>
									{#if bolt}
										<circle r={state === 'free' ? 6 : 8} />
									{:else}
										<path d="M0 -11 L11 0 L0 11 L-11 0 Z" />
									{/if}
									{#if state === 'included'}
										<path d="M-4 0 H4 M0 -4 V4" />
									{:else if state === 'excluded'}
										<path d="M-3 -3 L3 3 M3 -3 L-3 3" />
									{:else if state === 'start' || state === 'end'}
										<circle r="2" fill="white" />
									{/if}
								</g>
							</g>
						{/each}
					{/if}
					{#if drawing}
						<PhotoRouteSketch {width} {height} {finish} />
					{/if}
				{/snippet}
			</PhotoOverlay>
		{/if}
		{#if preview && !drawing}
			{#if gap && canSearch}
				<div class="grid gap-2 rounded-sm bg-warm-white p-2 text-xs">
					<p class="text-warm-gray-500">{$_('photoRoutes.gap')}</p>
					{#if gaps.length > 1}
						<button
							type="button"
							class="py-1"
							onclick={() => (gapIndex = (gapIndex + 1) % gaps.length)}
							>{$_('photoRoutes.next')} ({gaps.indexOf(gap) + 1}/{gaps.length})</button
						>
					{/if}
					<button
						type="button"
						data-testid="photo-gap-search"
						class="rounded-sm bg-white py-2 font-semibold text-creator-blue"
						onclick={() => {
							if (preview) search = { gap, chain: preview };
						}}>{$_('photoRoutes.search')}</button
					>
				</div>
			{/if}
			<button
				type="button"
				data-testid="photo-route-add"
				disabled={!!duplicate}
				class="rounded-sm bg-creator-blue py-2 text-sm font-semibold text-white disabled:bg-black/5 disabled:text-warm-gray-500"
				onclick={() => {
					if (preview && addPhotoRoute(editor, preview, $_('photoRoutes.name'), $_('ui.chain_add')))
						reset();
				}}>{duplicate ? $_('photoRoutes.duplicate') : $_('ui.chain_add')}</button
			>
		{/if}
		{#if guided && !drawing && (sketch || start !== null || end !== null)}
			<button
				type="button"
				class="rounded-sm bg-black/5 py-2 text-xs font-semibold hover:bg-black/10"
				data-testid="photo-route-reset"
				onclick={reset}>{$_('photoRoutes.reset')}</button
			>
		{/if}
	{/if}
{/if}
