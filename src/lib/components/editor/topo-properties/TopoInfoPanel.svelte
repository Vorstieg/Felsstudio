<script lang="ts">
	import { goto } from '$app/navigation';
	import { getTopo2DEditorState } from '$lib/state/topo-2d-editor-state.svelte.ts';
	import { getDraftEditor } from '$lib/components/editor/use-draft-editor.svelte';

	const editorState = getTopo2DEditorState();
	const draft = getDraftEditor();
	let topo = $derived(editorState.topo);
	let coordinates = $derived(topo.coordinates ?? [0, 0, 0]);
	import TagSelector from '$lib/components/ui/TagSelector.svelte';
	import ImageUploader from '$lib/components/editor/ImageUploader.svelte';
	import ClusteringMap from '$lib/components/editor/ClusteringMap.svelte';
	import { _ } from 'svelte-i18n';
	import { availableTopoTags } from '$lib/assets/js/topo-utils.ts';
	import TopoJsonEditor from './TopoJsonEditor.svelte';
	import WallDirectionPicker from '$lib/components/ui/WallDirectionPicker.svelte';
	import TopoLayersPanel from '$lib/components/editor/2d/TopoLayersPanel.svelte';
	import { layoutAllTopoLabels } from '$lib/components/editor/2d/route-label-decollision.ts';
	import { checkTopoQuality } from '$lib/components/editor/2d/topo-quality-checks.ts';
	import {
		analyzeSunExposure,
		formatSolarHour,
		loadPointTerrainSnapshot,
		type TerrainSunAnalysis
	} from '$lib/assets/js/terrain-sun-exposure.ts';
	import type { TerrainSnapshot } from '$lib/assets/js/flight-plan-snapshot.ts';

	type Props = {
		showJsonEditor?: boolean;
		topoJsonText?: string;
		topoJsonError?: string;
		onformatjson: () => void;
		onapplyjson: () => void;
		onExportSvg?: ((_includeBackground: boolean) => void | Promise<void>) | null;
		onExportPng?: ((_includeBackground: boolean) => void | Promise<void>) | null;
		onExportPdf?: ((_includeBackground: boolean) => void | Promise<void>) | null;
	};

	let {
		showJsonEditor = false,
		topoJsonText = $bindable(''),
		topoJsonError = '',
		onformatjson,
		onapplyjson,
		onExportSvg = null,
		onExportPng = null,
		onExportPdf = null
	}: Props = $props();

	function openMapPlacement() {
		if (!draft?.ready || draft.busy) return;
		const target = `${draft.href('crags/editor')}&tool=geometry&style=satellite`;
		void goto(target);
	}

	let includePhotoInExport = $state(true);
	let exporting = $state(false);
	let layoutFeedback = $state('');
	let terrainLoading = $state(false);
	let terrainError = $state('');
	let terrainSnapshot = $state<TerrainSnapshot | null>(null);
	let terrainAnalysis = $state<TerrainSunAnalysis | null>(null);
	let hasCoordinates = $derived(coordinates[0] !== 0 || coordinates[1] !== 0);

	async function computeTerrainSun() {
		if (!hasCoordinates || terrainLoading) return;
		terrainLoading = true;
		terrainError = '';
		try {
			const lng = coordinates[0];
			const lat = coordinates[1];
			const snap = await loadPointTerrainSnapshot(lng, lat);
			terrainSnapshot = snap;
			terrainAnalysis = analyzeSunExposure(snap, lng, lat, topo.wallAzimuth);
		} catch (err) {
			terrainError = err instanceof Error ? err.message : $_('terrainSun.error');
		} finally {
			terrainLoading = false;
		}
	}

	function applyTerrainAzimuth() {
		if (!terrainAnalysis) return;
		updateTopoField('wallAzimuth', terrainAnalysis.estimatedAzimuth);
		if (terrainSnapshot) {
			terrainAnalysis = analyzeSunExposure(
				terrainSnapshot,
				terrainAnalysis.longitude,
				terrainAnalysis.latitude,
				terrainAnalysis.estimatedAzimuth
			);
		}
	}

	function applyTerrainTags() {
		if (!terrainAnalysis || terrainAnalysis.suggestedTags.length === 0) return;
		const suggested = terrainAnalysis.suggestedTags;
		const sunTagSet = new Set(['Morgensonne', 'Abendsonne', 'Schattig']);
		editorState.commit($_('terrainSun.applyTags'), (doc) => {
			const existing = Array.isArray(doc.tags) ? doc.tags : [];
			const filtered = existing.filter((tag) => !sunTagSet.has(tag));
			doc.tags = [...filtered, ...suggested];
			return true;
		});
	}

	let qualityIssues = $derived(
		editorState.ui.editorMode === '2d' ? checkTopoQuality(topo, editorState.viewport) : []
	);

	function arrangeLabels() {
		let moved = 0;
		editorState.commit($_('quality.arrangeLabels'), (doc) => {
			const res = layoutAllTopoLabels(doc, editorState.viewport);
			moved = res.moved;
			return moved > 0;
		});
		layoutFeedback =
			moved > 0
				? $_('quality.arrangedCount', { values: { count: moved } })
				: $_('quality.alreadyClean');
	}

	async function runExport(fn: ((_includeBackground: boolean) => void | Promise<void>) | null) {
		if (!fn || exporting) return;
		exporting = true;
		try {
			await fn(includePhotoInExport);
		} finally {
			exporting = false;
		}
	}

	const updateTopoField = editorState.updateTopoField;
	const has3DTopo = $derived(
		editorState.ui.has3DTopoAvailable ||
			Boolean(editorState.transient.glbBlob) ||
			topo.routes.some(
				(route) =>
					Boolean(route.points3D?.length) ||
					Boolean(route.pitches?.some((pitch) => pitch.points3D?.length)) ||
					Boolean(route.variants?.some((variant) => variant.points3D?.length))
			)
	);
</script>

<div class="space-y-3">
	<div class="space-y-2.5">
		{#if showJsonEditor}
			<TopoJsonEditor
				bind:text={topoJsonText}
				error={topoJsonError}
				onformat={onformatjson}
				onapply={onapplyjson}
			/>
		{/if}

		{#if editorState.ui.editorMode === '2d' && !has3DTopo}
			<div class="space-y-0.5">
				<label for="wall-azimuth" class="text-ui-label block">{$_('topo.wall_direction')}</label>
				<WallDirectionPicker
					id="wall-azimuth"
					azimuth={topo.wallAzimuth}
					onChange={(azimuth: number) => updateTopoField('wallAzimuth', azimuth)}
				/>
			</div>
		{/if}

		<div class="space-y-0.5">
			<label for="author" class="text-ui-label block">{$_('ui.author')}</label>
			<input
				type="text"
				id="author"
				value={topo.author || ''}
				oninput={(event) => updateTopoField('author', event.currentTarget.value)}
				class="input-studio w-full"
				placeholder={$_('ui.author_placeholder')}
			/>
		</div>

		{#if editorState.ui.editorMode === '3d'}
			<div class="space-y-0.5">
				<p class="text-ui-label block">{$_('ui.location')}</p>
				<div
					class="flex items-center gap-2 p-1.5 rounded-sm bg-black/5 border border-black/15 shadow-sm"
				>
					<button
						type="button"
						class="bg-creator-blue text-white hover:bg-creator-blue-active px-2.5 py-1.5 rounded-sm text-ui-label transition-none flex items-center gap-1.5 shadow-sm hover:shadow disabled:opacity-40"
						disabled={!draft?.ready || draft.busy}
						onclick={openMapPlacement}
					>
						<i class="fa-solid fa-map-location-dot opacity-60"></i>{$_('ui.open_map')}
					</button>
					<div class="flex-1 min-w-0 pr-1">
						{#if coordinates[0] !== 0 || coordinates[1] !== 0}
							<div
								class="text-micro-data font-mono truncate leading-none text-near-black font-bold"
							>
								{coordinates[1].toFixed(5)}
								, {coordinates[0].toFixed(5)}
							</div>
							<div
								class="text-[9px] text-warm-gray-400 font-bold uppercase mt-1 leading-none tracking-tight"
							>
								{coordinates[2] ? coordinates[2].toFixed(0) : 0}m
							</div>
						{:else}
							<div class="text-micro-data text-warm-gray-400 italic">
								{$_('sun.no_geodata')}
							</div>
						{/if}
					</div>
				</div>
				{#if Object.keys(editorState.clustering.gpsData || {}).length > 0}
					<ClusteringMap />
				{/if}
			</div>
		{/if}

		<div class="space-y-0.5">
			<label for="description" class="text-ui-label block">{$_('ui.description')}</label>
			<textarea
				id="description"
				value={typeof topo.description === 'string' ? topo.description : ''}
				oninput={(event) => updateTopoField('description', event.currentTarget.value)}
				rows="2"
				class="input-studio w-full resize-none"
				placeholder={$_('ui.description_placeholder')}
			></textarea>
		</div>

		<div class="space-y-0.5">
			<p class="text-ui-label block">{$_('ui.tags')}</p>
			<TagSelector
				selectedTags={topo.tags || []}
				onChange={(value: string[]) => updateTopoField('tags', value)}
				availableTags={availableTopoTags}
			/>
		</div>

		{#if editorState.ui.editorMode === '2d'}
			<div class="pt-2 border-t border-black/15">
				<ImageUploader />
			</div>

			<TopoLayersPanel />

			<div class="space-y-2 border-t border-black/15 pt-2.5" data-testid="terrain-sun-section">
				<div class="flex items-center justify-between gap-2">
					<h4 class="text-ui-label text-near-black !m-0">{$_('terrainSun.title')}</h4>
					<button
						type="button"
						data-testid="compute-terrain-sun"
						disabled={!hasCoordinates || terrainLoading}
						onclick={computeTerrainSun}
						class="rounded-sm border border-black/15 bg-white px-2 py-1 text-[11px] font-semibold text-near-black hover:border-creator-blue hover:text-creator-blue disabled:opacity-40 transition-none"
					>
						<i
							class="fa-solid {terrainLoading
								? 'fa-spinner fa-spin'
								: 'fa-sun'} mr-1 opacity-70"
						></i>{$_(terrainLoading ? 'terrainSun.computing' : 'terrainSun.compute')}
					</button>
				</div>
				{#if !hasCoordinates}
					<p class="text-micro-data text-warm-gray-500">
						{$_('terrainSun.noCoordinates')}
					</p>
				{:else}
					<p class="font-mono text-[10px] text-warm-gray-500">
						{coordinates[1].toFixed(5)}, {coordinates[0].toFixed(5)}{coordinates[2]
							? ` · ${Math.round(coordinates[2])} m`
							: ''}
					</p>
				{/if}
				{#if terrainError}
					<p role="alert" class="text-micro-data text-rose-700">{terrainError}</p>
				{/if}
				{#if terrainAnalysis}
					<div
						data-testid="terrain-sun-results"
						class="space-y-2 rounded-sm border border-black/10 bg-warm-white p-2 text-micro-data"
					>
						<div class="flex items-center justify-between gap-2">
							<div class="text-warm-gray-600">
								<span>{$_('terrainSun.aspect')}:</span>
								<strong class="text-near-black">{terrainAnalysis.estimatedAzimuth}°</strong>
								<span class="mx-1 opacity-40">·</span>
								<span>{terrainAnalysis.elevationMeters} m</span>
								{#if terrainAnalysis.wallHeightMeters > 0}
									<span class="mx-1 opacity-40">·</span>
									<span>~{terrainAnalysis.wallHeightMeters} m {$_('terrainSun.relief')}</span>
								{/if}
							</div>
							<button
								type="button"
								data-testid="apply-terrain-azimuth"
								onclick={applyTerrainAzimuth}
								class="shrink-0 rounded-sm border border-black/15 bg-white px-1.5 py-0.5 text-[10px] font-semibold text-near-black hover:border-creator-blue hover:text-creator-blue transition-none"
							>
								{$_('terrainSun.applyDirection')}
							</button>
						</div>

						<div class="grid grid-cols-3 gap-1 text-center">
							<div class="rounded-sm border border-black/10 bg-white px-1.5 py-1">
								<div class="text-[10px] text-warm-gray-500">{$_('terrainSun.summer')}</div>
								<div class="font-mono text-[11px] font-semibold text-near-black">
									{terrainAnalysis.seasons.summer.hours}h
								</div>
								<div class="font-mono text-[9px] text-warm-gray-500">
									{formatSolarHour(terrainAnalysis.seasons.summer.startHour)}–{formatSolarHour(
										terrainAnalysis.seasons.summer.endHour
									)}
								</div>
							</div>
							<div class="rounded-sm border border-black/10 bg-white px-1.5 py-1">
								<div class="text-[10px] text-warm-gray-500">{$_('terrainSun.equinox')}</div>
								<div class="font-mono text-[11px] font-semibold text-near-black">
									{terrainAnalysis.seasons.equinox.hours}h
								</div>
								<div class="font-mono text-[9px] text-warm-gray-500">
									{formatSolarHour(terrainAnalysis.seasons.equinox.startHour)}–{formatSolarHour(
										terrainAnalysis.seasons.equinox.endHour
									)}
								</div>
							</div>
							<div class="rounded-sm border border-black/10 bg-white px-1.5 py-1">
								<div class="text-[10px] text-warm-gray-500">{$_('terrainSun.winter')}</div>
								<div class="font-mono text-[11px] font-semibold text-near-black">
									{terrainAnalysis.seasons.winter.hours}h
								</div>
								<div class="font-mono text-[9px] text-warm-gray-500">
									{formatSolarHour(terrainAnalysis.seasons.winter.startHour)}–{formatSolarHour(
										terrainAnalysis.seasons.winter.endHour
									)}
								</div>
							</div>
						</div>

						{#if terrainAnalysis.suggestedTags.length > 0}
							<div class="flex items-center justify-between gap-2 pt-0.5">
								<div class="flex flex-wrap gap-1">
									{#each terrainAnalysis.suggestedTags as tag (tag)}
										<span
											class="rounded-sm border border-amber-300/70 bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-900"
										>
											{tag}
										</span>
									{/each}
								</div>
								<button
									type="button"
									data-testid="apply-terrain-tags"
									onclick={applyTerrainTags}
									class="shrink-0 rounded-sm bg-creator-blue px-2 py-0.5 text-[11px] font-semibold text-white hover:bg-creator-blue-active transition-none"
								>
									{$_('terrainSun.applyTags')}
								</button>
							</div>
						{/if}

						<p class="text-[9px] text-warm-gray-400 text-right">© Mapterhorn DEM</p>
					</div>
				{/if}
			</div>

			<div class="space-y-2 border-t border-black/15 pt-2.5" data-testid="topo-quality-section">
				<div class="flex items-center justify-between gap-2">
					<h4 class="text-ui-label text-near-black !m-0">{$_('quality.title')}</h4>
					<button
						type="button"
						data-testid="arrange-labels-btn"
						disabled={!topo.routes.length && !(topo.textLabels?.length ?? 0)}
						onclick={arrangeLabels}
						class="rounded-sm border border-black/15 bg-white px-2 py-1 text-[11px] font-semibold text-near-black hover:border-creator-blue hover:text-creator-blue disabled:opacity-40 transition-none"
					>
						<i class="fa-solid fa-wand-magic-sparkles mr-1 opacity-70"></i>{$_(
							'quality.arrangeLabels'
						)}
					</button>
				</div>
				{#if layoutFeedback}
					<p role="status" data-testid="layout-feedback" class="text-micro-data text-teal-700">
						{layoutFeedback}
					</p>
				{/if}
				{#if qualityIssues.length === 0}
					<p
						data-testid="quality-all-good"
						class="flex items-center gap-1.5 rounded-sm bg-emerald-50/70 px-2 py-1.5 text-micro-data text-emerald-800 border border-emerald-200/70"
					>
						<i class="fa-solid fa-circle-check text-emerald-600"></i>
						<span>{$_('quality.allGood')}</span>
					</p>
				{:else}
					<ul class="space-y-1" data-testid="quality-issues-list">
						{#each qualityIssues as issue (issue.id)}
							<li
								data-testid={'quality-issue-' + issue.id}
								class="flex items-center justify-between gap-2 rounded-sm border px-2 py-1.5 text-micro-data {issue.level ===
								'warning'
									? 'border-amber-200 bg-amber-50/70 text-amber-900'
									: 'border-black/10 bg-warm-white text-warm-gray-600'}"
							>
								<span class="min-w-0 leading-snug">
									{$_(
										issue.messageKey,
										issue.messageValues ? { values: issue.messageValues } : undefined
									)}
								</span>
								{#if issue.action === 'arrange-labels'}
									<button
										type="button"
										data-testid="quality-fix-labels"
										onclick={arrangeLabels}
										class="shrink-0 rounded-sm bg-creator-blue px-2 py-0.5 text-[11px] font-semibold text-white"
									>
										{$_('quality.fix')}
									</button>
								{:else if issue.routeId != null}
									<button
										type="button"
										onclick={() => editorState.selectObject('route', issue.routeId!)}
										class="shrink-0 rounded-sm border border-black/15 bg-white px-2 py-0.5 text-[11px] font-semibold text-near-black hover:border-creator-blue"
									>
										{$_('quality.inspect')}
									</button>
								{/if}
							</li>
						{/each}
					</ul>
				{/if}
			</div>

			<div class="space-y-2 border-t border-black/15 pt-2.5">
				<div class="flex items-center justify-between">
					<h4 class="text-ui-label text-near-black !m-0">{$_('ui.preview_and_export')}</h4>
					<button
						type="button"
						data-testid="topo-preview-toggle"
						onclick={() => editorState.setPreviewMode(!editorState.ui.previewMode)}
						class="rounded-sm border border-creator-blue/30 bg-creator-blue/5 px-2 py-1 text-[11px] font-semibold text-creator-blue hover:bg-creator-blue hover:text-white transition-none"
					>
						<i class="fa-solid fa-eye mr-1"></i>{$_('ui.preview_topo')}
					</button>
				</div>

				{#if onExportSvg || onExportPng || onExportPdf}
					<label class="flex cursor-pointer items-center justify-between gap-2 text-micro-data text-warm-gray-600">
						<span>{$_('ui.export_include_photo')}</span>
						<input
							type="checkbox"
							bind:checked={includePhotoInExport}
							class="h-3.5 w-3.5 rounded-sm border-black/20 accent-creator-blue"
						/>
					</label>
					<div class="flex gap-1.5">
						{#if onExportSvg}
							<button
								type="button"
								data-testid="export-topo-svg"
								disabled={exporting}
								onclick={() => runExport(onExportSvg)}
								class="btn-secondary flex-1 !py-1.5 text-xs"
							>
								<i class="fa-solid fa-file-code mr-1.5 opacity-60"></i>SVG
							</button>
						{/if}
						{#if onExportPng}
							<button
								type="button"
								data-testid="export-topo-png"
								disabled={exporting}
								onclick={() => runExport(onExportPng)}
								class="btn-secondary flex-1 !py-1.5 text-xs"
							>
								<i class="fa-solid fa-file-image mr-1.5 opacity-60"></i>PNG
							</button>
						{/if}
						{#if onExportPdf}
							<button
								type="button"
								data-testid="export-topo-pdf"
								disabled={exporting}
								onclick={() => runExport(onExportPdf)}
								class="btn-secondary flex-1 !py-1.5 text-xs"
							>
								<i class="fa-solid fa-file-pdf mr-1.5 opacity-60"></i>PDF
							</button>
						{/if}
					</div>
				{/if}
			</div>
		{/if}
	</div>
</div>
