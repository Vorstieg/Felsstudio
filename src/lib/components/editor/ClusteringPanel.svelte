<script lang="ts">
	import { getTopo2DEditorState } from '$lib/state/topo-2d-editor-state.svelte.ts';
	import {
		filterUnplacedClusters,
		getClusteringParams,
		runClusteringPipeline
	} from '$lib/assets/js/clustering.ts';
	import { _ } from 'svelte-i18n';

	const topoSession = getTopo2DEditorState();

	type SensitivityPreset = 'strict' | 'balanced' | 'sensitive' | 'custom';
	let activePreset = $state<SensitivityPreset>('balanced');
	let showAdvanced = $state(false);

	let bounds = $derived.by(() => {
		let hits = topoSession.clustering.rawHits;
		if (!hits || hits.length === 0)
			return { conf: [0, 1], edge: [0, 1.2], angle: [0, 1], cam: [1, 100] };
		let conf = [Infinity, -Infinity];
		let edge = [Infinity, -Infinity];
		let angle = [Infinity, -Infinity];
		let cam = [Infinity, -Infinity];
		for (let h of hits) {
			if (h.conf < conf[0]) conf[0] = h.conf;
			if (h.conf > conf[1]) conf[1] = h.conf;
			let ed = h.edge_dist ?? 0;
			if (ed < edge[0]) edge[0] = ed;
			if (ed > edge[1]) edge[1] = ed;
			let an = h.normal_dot ?? 1;
			if (an < angle[0]) angle[0] = an;
			if (an > angle[1]) angle[1] = an;
			let ca = h.cam_dist ?? 1;
			if (ca < cam[0]) cam[0] = ca;
			if (ca > cam[1]) cam[1] = ca;
		}
		return {
			conf: conf[0] === Infinity || conf[0] === conf[1] ? [0, 1] : conf,
			edge: edge[0] === Infinity || edge[0] === edge[1] ? [0, 1.2] : edge,
			angle: angle[0] === Infinity || angle[0] === angle[1] ? [0, 1] : angle,
			cam:
				cam[0] === Infinity
					? [1, 100]
					: [Math.floor(cam[0]), Math.max(Math.floor(cam[0]) + 1, Math.ceil(cam[1]))]
		};
	});

	let unplacedClusters = $derived(
		filterUnplacedClusters(topoSession.clustering.clusters, topoSession.topo.fixPoints)
	);
	let boltCount = $derived(
		unplacedClusters.filter((c) => c.class !== 'anchor' && c.class !== 'belay').length
	);
	let anchorCount = $derived(
		unplacedClusters.filter((c) => c.class === 'anchor' || c.class === 'belay').length
	);
	let dismissedCount = $derived(
		(topoSession.clustering.clusterOverrides || []).filter((o) => o.dismissed).length
	);

	function applyPreset(preset: Exclude<SensitivityPreset, 'custom'>) {
		activePreset = preset;
		const c = topoSession.clustering;
		if (preset === 'strict') {
			c.minConfidence = bounds.conf[0] + (bounds.conf[1] - bounds.conf[0]) * 0.5;
			c.maxEdgeDist = bounds.edge[0] + (bounds.edge[1] - bounds.edge[0]) * 0.5;
			c.minAngleCos = bounds.angle[0] + (bounds.angle[1] - bounds.angle[0]) * 0.45;
			c.maxCamDist = Math.ceil(bounds.cam[0] + (bounds.cam[1] - bounds.cam[0]) * 0.55);
			c.minViewSpread = 0.5;
			c.minObservations = 6;
		} else if (preset === 'balanced') {
			c.minConfidence = 0.25;
			c.maxEdgeDist = bounds.edge[0] + (bounds.edge[1] - bounds.edge[0]) * 0.66;
			c.minAngleCos = bounds.angle[0] + (bounds.angle[1] - bounds.angle[0]) * 0.33;
			c.maxCamDist = Math.ceil(bounds.cam[0] + (bounds.cam[1] - bounds.cam[0]) * 0.66);
			c.minViewSpread = 0.4;
			c.minObservations = 4;
		} else {
			c.minConfidence = 0.2;
			c.maxEdgeDist = bounds.edge[0] + (bounds.edge[1] - bounds.edge[0]) * 0.85;
			c.minAngleCos = bounds.angle[0] + (bounds.angle[1] - bounds.angle[0]) * 0.15;
			c.maxCamDist = Math.ceil(bounds.cam[0] + (bounds.cam[1] - bounds.cam[0]) * 0.85);
			c.minViewSpread = 0.15;
			c.minObservations = 2;
		}
	}

	function restoreDismissed() {
		topoSession.clustering.clusterOverrides = (
			topoSession.clustering.clusterOverrides || []
		).filter((o) => !o.dismissed);
	}

	$effect(() => {
		const hitCount = topoSession.clustering.rawHits.length;

		if (hitCount > 0 && hitCount !== topoSession.clustering.initializedHits) {
			topoSession.clustering.initializedHits = hitCount;
			topoSession.clustering.minConfidence = 0.25;
			topoSession.clustering.maxEdgeDist =
				bounds.edge[0] + (bounds.edge[1] - bounds.edge[0]) * 0.66;
			topoSession.clustering.minAngleCos =
				bounds.angle[0] + (bounds.angle[1] - bounds.angle[0]) * 0.33;
			topoSession.clustering.maxCamDist = Math.ceil(
				bounds.cam[0] + (bounds.cam[1] - bounds.cam[0]) * 0.66
			);
		}

		if (hitCount > 0) {
			const result = runClusteringPipeline(
				topoSession.clustering.rawHits,
				getClusteringParams(topoSession.clustering),
				topoSession.clustering.gpsData,
				topoSession.clustering.clusterOverrides
			);
			topoSession.clustering.clusters = result.clusters;
			topoSession.clustering.stats = result.stats;

			if (topoSession.topo.coordinates?.[0] === 0 && topoSession.topo.coordinates?.[1] === 0) {
				const gpsKeys = Object.keys(topoSession.clustering.gpsData);
				if (gpsKeys.length > 0) {
					const firstGps = topoSession.clustering.gpsData[gpsKeys[0]];
					if (firstGps.latitude && firstGps.longitude) {
						topoSession.topo.coordinates = [
							firstGps.longitude,
							firstGps.latitude,
							firstGps.abs_alt || firstGps.rel_alt || 0
						];
					}
				}
			}
		}
	});
</script>

<div class="panel mb-2 flex flex-col shadow-panel overflow-hidden">
	<div class="flex justify-between items-center border-b border-black/15 p-3 pb-2 flex-shrink-0">
		<div>
			<h1 class="text-section-title leading-none">{$_('ui.ai-bolts')}</h1>
			<div class="mt-1.5 flex items-center gap-3 text-micro-data font-mono">
				<span class="flex items-center gap-1.5 font-bold text-near-black">
					<span class="w-2 h-2 rounded-full bg-[#0075de]"></span>
					{boltCount} {$_('topo.fixpoints.bolt')}
				</span>
				<span class="flex items-center gap-1.5 font-bold text-near-black">
					<span class="w-2 h-2 rotate-45 bg-[#f97316]"></span>
					{anchorCount} {$_('topo.fixpoints.belay')}
				</span>
			</div>
		</div>
	</div>

	<div class="p-3 space-y-3">
		<!-- Step 1: Filter -->
		<div class="space-y-2">
			<div class="flex items-center justify-between">
				<span class="text-ui-label text-near-black">1. {$_('ui.ai_step_filter')}</span>
				<span class="text-micro-data font-mono text-warm-gray-400">
					{topoSession.clustering.stats.totalHits} {$_('ui.observations')}
				</span>
			</div>

			<div
				class="grid grid-cols-3 gap-0.5 rounded-sm border border-black/10 bg-black/[0.04] p-0.5"
				role="group"
				aria-label={$_('ui.ai_step_filter')}
			>
				{#each ['strict', 'balanced', 'sensitive'] as preset}
					<button
						type="button"
						onclick={() => applyPreset(preset as Exclude<SensitivityPreset, 'custom'>)}
						aria-pressed={activePreset === preset}
						class="rounded-sm py-1 text-[11px] font-semibold transition-none cursor-pointer {activePreset ===
						preset
							? 'bg-white text-creator-blue shadow-xs'
							: 'text-warm-gray-500 hover:text-near-black'}"
					>
						{$_(`ui.ai_preset_${preset}`)}
					</button>
				{/each}
			</div>

			<details bind:open={showAdvanced} class="rounded-sm border border-black/10 bg-black/[0.02]">
				<summary
					class="flex cursor-pointer items-center justify-between px-2.5 py-1.5 text-micro-data font-semibold text-warm-gray-500 hover:text-near-black select-none"
				>
					<span>{$_('processing.advanced')}</span>
					<i
						class="fa-solid {showAdvanced ? 'fa-chevron-up' : 'fa-chevron-down'} text-[10px]"
						aria-hidden="true"
					></i>
				</summary>
				<div class="space-y-3 border-t border-black/10 p-2.5">
					<div class="flex items-center justify-between gap-2">
						<label class="flex items-center gap-1.5 cursor-pointer">
							<input
								type="checkbox"
								bind:checked={topoSession.clustering.showDebugRays}
								class="w-3 h-3 rounded-sm border border-black/15 text-creator-blue"
							/>
							<span class="text-micro-data text-warm-gray-500">Rays</span>
						</label>
						<label class="flex items-center gap-1.5 cursor-pointer">
							<input
								type="checkbox"
								bind:checked={topoSession.clustering.showAnnotations}
								class="w-3 h-3 rounded-sm border border-black/15 text-creator-blue"
							/>
							<span class="text-micro-data text-warm-gray-500">{$_('ui.labels')}</span>
						</label>
					</div>

					<div class="space-y-1">
						<div class="flex justify-between text-[10px] leading-none">
							<span class="text-warm-gray-500">{$_('ui.clustering_radius')}</span>
							<span class="text-creator-blue font-mono font-bold"
								>{topoSession.clustering.radius.toFixed(2)}m</span
							>
						</div>
						<input
							type="range"
							min="0.05"
							max="1.5"
							step="0.01"
							aria-label={$_('ui.clustering_radius')}
							bind:value={topoSession.clustering.radius}
							oninput={() => (activePreset = 'custom')}
							class="w-full h-1 bg-black/10 rounded-none cursor-pointer accent-creator-blue"
						/>
					</div>

					<div class="grid grid-cols-2 gap-x-3 gap-y-2.5">
						<div class="space-y-1">
							<div class="flex justify-between text-[10px] leading-none">
								<span class="text-warm-gray-500">{$_('ui.confidence')}</span>
								<span class="text-near-black font-bold"
									>{Math.round(topoSession.clustering.minConfidence * 100)}%</span
								>
							</div>
							<input
								type="range"
								min={Math.min(bounds.conf[0], 0.2)}
								max={bounds.conf[1]}
								step="0.01"
								aria-label={$_('ui.confidence')}
								bind:value={topoSession.clustering.minConfidence}
								oninput={() => (activePreset = 'custom')}
								class="w-full h-1 bg-black/10 rounded-none cursor-pointer accent-creator-blue"
							/>
						</div>

						<div class="space-y-1">
							<div class="flex justify-between text-[10px] leading-none">
								<span class="text-warm-gray-500">{$_('ui.edge_dist')}</span>
								<span class="text-near-black font-bold"
									>{topoSession.clustering.maxEdgeDist.toFixed(2)}</span
								>
							</div>
							<input
								type="range"
								min={bounds.edge[0]}
								max={bounds.edge[1]}
								step="0.01"
								aria-label={$_('ui.edge_dist')}
								bind:value={topoSession.clustering.maxEdgeDist}
								oninput={() => (activePreset = 'custom')}
								class="w-full h-1 bg-black/10 rounded-none cursor-pointer accent-creator-blue"
							/>
						</div>

						<div class="space-y-1">
							<div class="flex justify-between text-[10px] leading-none">
								<span class="text-warm-gray-500">{$_('ui.angle_cos')}</span>
								<span class="text-near-black font-bold"
									>{topoSession.clustering.minAngleCos.toFixed(2)}</span
								>
							</div>
							<input
								type="range"
								min={bounds.angle[0]}
								max={bounds.angle[1]}
								step="0.01"
								aria-label={$_('ui.angle_cos')}
								bind:value={topoSession.clustering.minAngleCos}
								oninput={() => (activePreset = 'custom')}
								class="w-full h-1 bg-black/10 rounded-none cursor-pointer accent-creator-blue"
							/>
						</div>

						<div class="space-y-1">
							<div class="flex justify-between text-[10px] leading-none">
								<span class="text-warm-gray-500">{$_('ui.cam_dist')}</span>
								<span class="text-near-black font-bold">{topoSession.clustering.maxCamDist}m</span>
							</div>
							<input
								type="range"
								min={bounds.cam[0]}
								max={bounds.cam[1]}
								step="1"
								aria-label={$_('ui.cam_dist')}
								bind:value={topoSession.clustering.maxCamDist}
								oninput={() => (activePreset = 'custom')}
								class="w-full h-1 bg-black/10 rounded-none cursor-pointer accent-creator-blue"
							/>
						</div>

						<div class="space-y-1">
							<div class="flex justify-between text-[10px] leading-none">
								<span class="text-warm-gray-500">{$_('ui.min_spread')}</span>
								<span class="text-near-black font-bold"
									>{topoSession.clustering.minViewSpread.toFixed(2)}m</span
								>
							</div>
							<input
								type="range"
								min="0"
								max="2"
								step="0.05"
								aria-label={$_('ui.min_spread')}
								bind:value={topoSession.clustering.minViewSpread}
								oninput={() => (activePreset = 'custom')}
								class="w-full h-1 bg-black/10 rounded-none cursor-pointer accent-creator-blue"
							/>
						</div>

						<div class="space-y-1">
							<div class="flex justify-between text-[10px] leading-none">
								<span class="text-warm-gray-500">{$_('ui.min_obs')}</span>
								<span class="text-near-black font-bold"
									>{topoSession.clustering.minObservations}</span
								>
							</div>
							<input
								type="range"
								min="1"
								max="50"
								step="1"
								aria-label={$_('ui.min_obs')}
								bind:value={topoSession.clustering.minObservations}
								oninput={() => (activePreset = 'custom')}
								class="w-full h-1 bg-black/10 rounded-none cursor-pointer accent-creator-blue"
							/>
						</div>
					</div>
				</div>
			</details>
		</div>

		<!-- Step 2: Review & Reclassify -->
		<div class="space-y-2 border-t border-black/10 pt-3">
			<span class="text-ui-label text-near-black block">2. {$_('ui.ai_step_review')}</span>
			<p class="text-micro-data text-warm-gray-500 leading-snug">
				{$_('ui.ai_review_hint')}
			</p>
			{#if dismissedCount > 0}
				<button
					type="button"
					onclick={restoreDismissed}
					class="w-full rounded-sm border border-black/15 bg-white px-2.5 py-1.5 text-micro-data font-semibold text-warm-gray-500 hover:bg-black/5 hover:text-near-black transition-none cursor-pointer"
				>
					{$_('ui.ai_restore_dismissed')} ({dismissedCount})
				</button>
			{/if}
		</div>
	</div>
</div>

<style>
	input[type='range'] {
		appearance: none;
		-webkit-appearance: none;
		background: transparent;
	}

	input[type='range']::-webkit-slider-thumb {
		-webkit-appearance: none;
		height: 10px;
		width: 10px;
		border-radius: 2px;
		background: #ffffff;
		cursor: pointer;
		margin-top: -3px;
		border: 2px solid #0075de;
		box-shadow: 0 1px 2px rgba(0, 0, 0, 0.1);
	}

	input[type='range']::-webkit-slider-runnable-track {
		width: 100%;
		height: 4px;
		cursor: pointer;
		background: rgba(0, 0, 0, 0.1);
		border-radius: 0px;
	}
</style>
