<script lang="ts">
	import CropImage from './CropImage.svelte';
	import { getTopo2DEditorState } from '$lib/state/topo-2d-editor-state.svelte.ts';
	import {
		clusterColorForClass,
		filterUnplacedClusters,
		upsertClusterOverride
	} from '$lib/assets/js/clustering.ts';
	import type { ClusteringHit } from '$lib/state/clustering-types.ts';
	const topoSession = getTopo2DEditorState();
	import { _ } from 'svelte-i18n';

	let clusters = $derived(
		filterUnplacedClusters(topoSession.clustering.clusters, topoSession.topo.fixPoints)
	);
	let selectedIndex = $derived(
		clusters.findIndex((c) => c.id === topoSession.clustering.lockedClusterId)
	);
	let selectedCluster = $derived(selectedIndex >= 0 ? clusters[selectedIndex] : undefined);
	let isAnchor = $derived(
		selectedCluster?.class === 'anchor' || selectedCluster?.class === 'belay'
	);

	let activeHitIdx = $state<number | null>(null);
	let hoveredHitIdx = $state<number | null>(null);

	let previewHit = $derived(
		(selectedCluster && hoveredHitIdx !== null ? selectedCluster.members[hoveredHitIdx] : null) ??
			(selectedCluster && activeHitIdx !== null ? selectedCluster.members[activeHitIdx] : null) ??
			selectedCluster?.members[0] ??
			null
	);

	function close() {
		topoSession.clustering.lockedClusterId = null;
		topoSession.clustering.selectedClusterId = null;
		activeHitIdx = null;
		hoveredHitIdx = null;
	}

	function stepCluster(delta: number) {
		if (!clusters.length) return;
		const baseIdx = selectedIndex >= 0 ? selectedIndex : 0;
		const nextIdx = (baseIdx + delta + clusters.length) % clusters.length;
		const next = clusters[nextIdx];
		topoSession.clustering.lockedClusterId = next.id;
		topoSession.clustering.selectedClusterId = next.id;
		activeHitIdx = null;
		hoveredHitIdx = null;
	}

	function reclassify(nextClass: 'bolt' | 'anchor') {
		if (!selectedCluster) return;
		const radius = Math.max(0.5, topoSession.clustering.radius * 1.5);
		topoSession.clustering.clusterOverrides = upsertClusterOverride(
			topoSession.clustering.clusterOverrides || [],
			selectedCluster.anchor,
			{ class: nextClass, dismissed: false },
			radius
		);
		// Update immediately in place so 3D marker & UI reflect it without losing focus
		selectedCluster.class = nextClass;
		selectedCluster.color = clusterColorForClass(nextClass);
	}

	function dismissCluster() {
		if (!selectedCluster) return;
		const nextTarget =
			clusters.length > 1 ? clusters[(selectedIndex + 1) % clusters.length] : null;
		const radius = Math.max(0.5, topoSession.clustering.radius * 1.5);
		topoSession.clustering.clusterOverrides = upsertClusterOverride(
			topoSession.clustering.clusterOverrides || [],
			selectedCluster.anchor,
			{ dismissed: true },
			radius
		);
		activeHitIdx = null;
		hoveredHitIdx = null;
		if (nextTarget && nextTarget.id !== selectedCluster.id) {
			topoSession.clustering.lockedClusterId = nextTarget.id;
			topoSession.clustering.selectedClusterId = nextTarget.id;
		} else {
			close();
		}
	}

	function getCropSrc(hit: ClusteringHit): string | null {
		if (!hit?.crop) return null;

		if (topoSession.clustering.cropsMap) {
			const cropKey = hit.crop;
			const cropKeyLower = cropKey.toLowerCase();

			if (topoSession.clustering.cropsMap[cropKey]) return topoSession.clustering.cropsMap[cropKey];
			if (topoSession.clustering.cropsMap[cropKeyLower])
				return topoSession.clustering.cropsMap[cropKeyLower];

			// Try matching just the filename in case the map keys are just filenames
			const fileName = cropKey.split('/').pop()?.split('\\').pop() ?? cropKey;
			const fileNameLower = fileName.toLowerCase();

			if (topoSession.clustering.cropsMap[fileName])
				return topoSession.clustering.cropsMap[fileName];
			if (topoSession.clustering.cropsMap[fileNameLower])
				return topoSession.clustering.cropsMap[fileNameLower];

			// Try matching with crops/ prefix
			if (topoSession.clustering.cropsMap['crops/' + fileName])
				return topoSession.clustering.cropsMap['crops/' + fileName];
			if (topoSession.clustering.cropsMap['crops/' + fileNameLower])
				return topoSession.clustering.cropsMap['crops/' + fileNameLower];

			// Ultimate Fuzzy Fallback: if any key in the map contains our filename, return it!
			for (const [key, blobUrl] of Object.entries(topoSession.clustering.cropsMap)) {
				if (key.includes(fileName) || key.toLowerCase().includes(fileNameLower)) {
					return blobUrl;
				}
			}
		}

		if (
			hit.crop.startsWith('http') ||
			hit.crop.startsWith('data:') ||
			hit.crop.startsWith('blob:')
		) {
			return hit.crop;
		}

		// Final fallback: if it's missing from the map, we return null to avoid spurious 404s
		// on relative filenames that don't exist on the server root.
		return null;
	}

	function handleKeyDown(e: KeyboardEvent) {
		if (!selectedCluster) return;
		const tag = (e.target as HTMLElement | null)?.tagName;
		if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

		const key = e.key;
		if (key === 'Escape') {
			e.preventDefault();
			close();
		} else if (key === 'b' || key === 'B') {
			e.preventDefault();
			reclassify('bolt');
		} else if (key === 'a' || key === 'A') {
			e.preventDefault();
			reclassify('anchor');
		} else if (key === 'Delete' || key === 'Backspace') {
			e.preventDefault();
			dismissCluster();
		} else if (key === '[') {
			e.preventDefault();
			stepCluster(-1);
		} else if (key === ']') {
			e.preventDefault();
			stepCluster(1);
		} else if (key === 'ArrowLeft' && selectedCluster.members.length) {
			e.preventDefault();
			let currentIdx = activeHitIdx ?? 0;
			currentIdx =
				(currentIdx - 1 + selectedCluster.members.length) % selectedCluster.members.length;
			activeHitIdx = currentIdx;
			hoveredHitIdx = null;
		} else if (key === 'ArrowRight' && selectedCluster.members.length) {
			e.preventDefault();
			let currentIdx = activeHitIdx ?? 0;
			currentIdx = (currentIdx + 1) % selectedCluster.members.length;
			activeHitIdx = currentIdx;
			hoveredHitIdx = null;
		}
	}
</script>

<svelte:window onkeydown={handleKeyDown} />

{#if previewHit}
	<!-- Big Zoomed Crop Popup -->
	<div
		class="fixed bottom-20 left-2 z-[100] panel p-2 animate-in fade-in slide-in-from-bottom-2 pointer-events-none w-80 shadow-modal bg-white border-black/15"
	>
		<CropImage
			eager
			src={getCropSrc(previewHit)}
			alt={$_('editor.zoomed_crop')}
			class="w-full aspect-square object-contain rounded-sm bg-black/5 mb-2 border border-black/15"
		/>

		<div class="grid grid-cols-2 gap-x-3 gap-y-2">
			<div class="flex flex-col">
				<span class="text-ui-label uppercase tracking-tighter">{$_('ui.confidence')}</span><span
					class="text-creator-blue font-bold text-[11px]"
					>{(previewHit.conf * 100).toFixed(1)}%</span
				>
			</div>
			<div class="flex flex-col text-right">
				<span class="text-ui-label uppercase tracking-tighter">{$_('ui.cam_dist')}</span><span
					class="text-near-black font-bold text-[11px] font-mono"
					>{previewHit.cam_dist.toFixed(2)}m</span
				>
			</div>
			<div class="flex flex-col">
				<span class="text-ui-label uppercase tracking-tighter">{$_('ui.angle_cos')}</span><span
					class="text-near-black font-bold text-[11px] font-mono"
					>{previewHit.normal_dot.toFixed(3)}</span
				>
			</div>
			<div class="flex flex-col text-right">
				<span class="text-ui-label uppercase tracking-tighter">{$_('ui.edge_dist')}</span><span
					class="text-near-black font-bold text-[11px] font-mono"
					>{previewHit.edge_dist.toFixed(3)}</span
				>
			</div>
			<div class="col-span-2 pt-1.5 border-t border-black/10 flex flex-col">
				<span class="text-ui-label uppercase tracking-tighter">{$_('ui.source_image')}</span><span
					class="text-warm-gray-400 text-[10px] truncate font-mono"
					title={previewHit.img}>{previewHit.img}</span
				>
			</div>
		</div>
	</div>
{/if}

{#if selectedCluster}
	<!-- Standard Inspection Mode -->
	<div
		class="fixed bottom-2 left-2 right-2 z-50 flex items-center h-16 panel shadow-panel bg-white p-1 animate-in slide-in-from-bottom-2 border-black/15"
	>
		<div
			class="flex items-center gap-2.5 px-3 border-r border-black/15 h-10 flex-shrink-0"
		>
			<div class="flex items-center gap-1">
				<button
					type="button"
					onclick={() => stepCluster(-1)}
					aria-label={$_('ui.ai_prev_marker')}
					title={`${$_('ui.ai_prev_marker')} ([)`}
					class="w-7 h-7 flex items-center justify-center rounded-sm border border-black/10 bg-black/[0.04] hover:bg-black/10 text-near-black transition-none cursor-pointer"
				>
					<i class="fa-solid fa-chevron-left text-[10px]" aria-hidden="true"></i>
				</button>
				<span class="text-micro-data font-mono text-warm-gray-500 px-1">
					{selectedIndex + 1}/{clusters.length}
				</span>
				<button
					type="button"
					onclick={() => stepCluster(1)}
					aria-label={$_('ui.ai_next_marker')}
					title={`${$_('ui.ai_next_marker')} (])`}
					class="w-7 h-7 flex items-center justify-center rounded-sm border border-black/10 bg-black/[0.04] hover:bg-black/10 text-near-black transition-none cursor-pointer"
				>
					<i class="fa-solid fa-chevron-right text-[10px]" aria-hidden="true"></i>
				</button>
			</div>

			<!-- Semantic Bolt / Anchor Reclassification Toggle -->
			<div
				class="inline-flex items-center rounded-sm border border-black/10 bg-black/[0.04] p-0.5"
				role="group"
				aria-label={$_('ui.ai_reclassify')}
			>
				<button
					type="button"
					onclick={() => reclassify('bolt')}
					aria-pressed={!isAnchor}
					title="B"
					class="flex items-center gap-1.5 rounded-sm px-2.5 py-1 text-[11px] font-semibold transition-none cursor-pointer {!isAnchor
						? 'bg-[#0075de] text-white shadow-xs'
						: 'text-warm-gray-500 hover:text-near-black'}"
				>
					<span class="w-2 h-2 rounded-full {!isAnchor ? 'bg-white' : 'bg-[#0075de]'}"></span>
					{$_('topo.fixpoints.bolt')}
				</button>
				<button
					type="button"
					onclick={() => reclassify('anchor')}
					aria-pressed={isAnchor}
					title="A"
					class="flex items-center gap-1.5 rounded-sm px-2.5 py-1 text-[11px] font-semibold transition-none cursor-pointer {isAnchor
						? 'bg-[#f97316] text-white shadow-xs'
						: 'text-warm-gray-500 hover:text-near-black'}"
				>
					<span class="w-2 h-2 rotate-45 {!isAnchor ? 'bg-[#f97316]' : 'bg-white'}"></span>
					{$_('topo.fixpoints.belay')}
				</button>
			</div>

			<button
				type="button"
				onclick={dismissCluster}
				title={`${$_('ui.ai_dismiss_marker')} (Del)`}
				class="flex items-center gap-1.5 rounded-sm border border-black/10 bg-black/[0.04] px-2.5 py-1.5 text-[11px] font-semibold text-warm-gray-500 hover:border-rose-300 hover:bg-rose-50 hover:text-rose-700 transition-none cursor-pointer"
			>
				<i class="fa-solid fa-eye-slash text-[10px]" aria-hidden="true"></i>
				{$_('ui.ai_dismiss_marker')}
			</button>
		</div>

		<div class="flex-1 flex items-center gap-1 overflow-x-auto custom-scrollbar px-3 h-full">
			{#each selectedCluster.members as hit, i}
				<button
					class="flex-shrink-0 h-10 w-10 rounded-sm border transition-none overflow-hidden bg-black/5 cursor-pointer {activeHitIdx ===
					i
						? 'border-creator-blue ring-1 ring-creator-blue'
						: 'border-black/10 hover:border-black/30'}"
					onclick={() => (activeHitIdx = activeHitIdx === i ? null : i)}
					onmouseenter={() => (hoveredHitIdx = i)}
					onmouseleave={() => (hoveredHitIdx = null)}
				>
					<CropImage
						src={getCropSrc(hit)}
						alt={$_('editor.detection')}
						class="w-full h-full object-cover grayscale-[0.4] hover:grayscale-0"
					/>
				</button>
			{/each}
		</div>

		<div class="flex items-center gap-6 px-5 border-l border-black/15 h-8 flex-shrink-0">
			<div class="flex items-center gap-6">
				<div class="flex flex-col leading-none">
					<span class="text-ui-label uppercase mb-0.5 tracking-tighter">{$_('ui.spread')}</span
					><span class="text-near-black font-bold font-mono text-[10px]"
						>{selectedCluster.spread_val.toFixed(2)}m</span
					>
				</div>
				<div class="flex flex-col leading-none">
					<span class="text-ui-label uppercase mb-0.5 tracking-tighter">{$_('ui.angle')}</span><span
						class="text-near-black font-bold font-mono text-[10px]"
						>{selectedCluster.avg_angle.toFixed(3)}</span
					>
				</div>
			</div>
			<div class="w-px h-5 bg-black/15"></div>
			<button
				onclick={close}
				aria-label={$_('editor.close_inspector')}
				class="w-8 h-8 flex items-center justify-center rounded-sm bg-black/5 hover:bg-rose-600 hover:text-white transition-none text-warm-gray-500 border border-black/10 shadow-sm cursor-pointer"
			>
				<i class="fa-solid fa-xmark text-sm"></i></button
			>
		</div>
	</div>
{/if}

<style>
</style>
