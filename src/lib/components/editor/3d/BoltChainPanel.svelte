<script lang="ts">
	import { _ } from 'svelte-i18n';
	import { Vector3, type Object3D } from 'three';
	import { suggestBoltChains, type ChainSensitivity } from '$lib/assets/js/bolt-chains.ts';
	import { findBoltChainFilters } from '$lib/assets/js/bolt-chain-filters.ts';
	import { getClusteringParams } from '$lib/assets/js/clustering.ts';
	import { getModelMatrix } from '$lib/assets/js/model-view.ts';
	import type { Point3, TopoCluster } from '$lib/state/clustering-types.ts';
	import type { createTopo2DEditorState } from '$lib/state/topo-2d-editor-state.svelte.ts';
	import { applyBoltChain, hasBoltChain } from './apply-bolt-chain.ts';
	import { extendChainToGround } from './extend-route-to-ground.ts';

	let {
		editor,
		gltfScene = null,
		onPreview,
		onPreviewNodes,
		onHighlightCluster
	}: {
		editor: ReturnType<typeof createTopo2DEditorState>;
		gltfScene?: Object3D | null;
		onPreview: (_points: Point3[]) => void;
		onPreviewNodes?: (_nodes: Point3[]) => void;
		onHighlightCluster?: (_id: string | null) => void;
	} = $props();

	let open = $state(false);
	let selected = $state.raw<TopoCluster[] | null>(null);
	let hovered = $state.raw<TopoCluster[] | null>(null);
	let sensitivity = $state<ChainSensitivity>('balanced');
	let dismissedKeys = $state<Record<string, boolean>>({});
	let filterBoltId = $state<string | null>(null);
	let groupsContainerEl = $state<HTMLElement | null>(null);

	const SENSITIVITY_OPTIONS: readonly { id: ChainSensitivity; labelKey: string }[] = [
		{ id: 'strict', labelKey: 'ui.ai_preset_strict' },
		{ id: 'balanced', labelKey: 'ui.ai_preset_balanced' },
		{ id: 'sensitive', labelKey: 'ui.ai_preset_sensitive' }
	];

	function chainKey(chain: readonly TopoCluster[]): string {
		return chain
			.map((c) => c.anchor.map((v) => Math.round(v * 100)).join(','))
			.join('|');
	}

	function placedFixPointClusters(): TopoCluster[] {
		const out: TopoCluster[] = [];
		for (const fp of editor.topo.fixPoints) {
			if (fp.type !== 'bolt' && fp.type !== 'belay' && fp.type !== 'anchor') continue;
			const pos = fp.position3D ?? fp.position;
			if (!Array.isArray(pos) || pos.length !== 3 || !pos.every(Number.isFinite)) continue;
			out.push({
				id: `fp:${fp.id}`,
				class: fp.type === 'bolt' ? 'bolt' : 'belay',
				anchor: [pos[0], pos[1], pos[2]],
				members: [],
				color: fp.type === 'bolt' ? '#0075de' : '#f97316',
				conf: 100,
				spread_val: 0,
				avg_angle: 1
			});
		}
		return out;
	}

	function mergeClustersWithFixPoints(clusters: readonly TopoCluster[]): TopoCluster[] {
		const placed = placedFixPointClusters();
		if (!placed.length) return [...clusters];
		const combined: TopoCluster[] = [...placed];
		for (const c of clusters) {
			const duplicate = placed.some((p) => {
				const dx = p.anchor[0] - c.anchor[0];
				const dy = p.anchor[1] - c.anchor[1];
				const dz = p.anchor[2] - c.anchor[2];
				return dx * dx + dy * dy + dz * dz < 1e-4;
			});
			if (!duplicate) combined.push(c);
		}
		return combined;
	}

	function findChains(local: TopoCluster[], mode: ChainSensitivity = sensitivity) {
		// Find the vertical in the displayed model, but keep all edits in model coordinates.
		const merged = mergeClustersWithFixPoints(local);
		const matrix = getModelMatrix(editor.ui);
		const byId = new Map(merged.map((c) => [c.id, c]));
		const world = merged.map((c) => ({
			...c,
			anchor: new Vector3(...c.anchor).applyMatrix4(matrix).toArray() as Point3
		}));
		return suggestBoltChains(world, 1, { sensitivity: mode }).map((chain) =>
			chain.map((c) => byId.get(c.id)!)
		);
	}

	let proposals = $derived(open ? findChains(editor.clustering.clusters, sensitivity) : []);
	let available = $derived(proposals.filter((chain) => !hasBoltChain(editor.topo, chain)));
	let visibleAvailable = $derived(available.filter((chain) => !dismissedKeys[chainKey(chain)]));
	let dismissedCount = $derived(available.length - visibleAvailable.length);
	let filteredAvailable = $derived(
		filterBoltId
			? visibleAvailable.filter((chain) => chain.some((c) => c.id === filterBoltId))
			: visibleAvailable
	);

	function estimateLengthLabel(chain: TopoCluster[]): string | null {
		const pts = chainPoints(chain);
		if (pts.length < 2) return null;
		const matrix = getModelMatrix(editor.ui);
		let total = 0;
		const prev = new Vector3(...pts[0]).applyMatrix4(matrix);
		const curr = new Vector3();
		for (let i = 1; i < pts.length; i++) {
			curr.set(...pts[i]).applyMatrix4(matrix);
			total += prev.distanceTo(curr);
			prev.copy(curr);
		}
		if (!Number.isFinite(total) || total < 0.5) return null;
		return total >= 10 ? `${Math.round(total)} m` : `${total.toFixed(1)} m`;
	}

	type AnchorGroup = {
		anchor: TopoCluster;
		anchorNumber: number;
		items: Array<{ chain: TopoCluster[]; globalIndex: number; lengthLabel: string | null }>;
	};

	let anchorGroups = $derived.by((): AnchorGroup[] => {
		const byAnchor = new Map<string, AnchorGroup>();
		filteredAvailable.forEach((chain, globalIndex) => {
			const anchor = chain[chain.length - 1];
			let group = byAnchor.get(anchor.id);
			if (!group) {
				group = { anchor, anchorNumber: byAnchor.size + 1, items: [] };
				byAnchor.set(anchor.id, group);
			}
			group.items.push({ chain, globalIndex, lengthLabel: estimateLengthLabel(chain) });
		});
		return [...byAnchor.values()];
	});

	let collapsedAnchors = $state<Record<string, boolean>>({});

	function toggleAnchorGroup(anchor: TopoCluster) {
		const nextCollapsed = !collapsedAnchors[anchor.id];
		collapsedAnchors = { ...collapsedAnchors, [anchor.id]: nextCollapsed };
		if (nextCollapsed && selected && selected[selected.length - 1]?.id === anchor.id) {
			selected = null;
		}
		if (nextCollapsed && hovered && hovered[hovered.length - 1]?.id === anchor.id) {
			hovered = null;
		}
		if (!nextCollapsed && !anchor.id.startsWith('fp:')) {
			onHighlightCluster?.(anchor.id);
		}
	}

	function dismissChain(chain: TopoCluster[]) {
		const key = chainKey(chain);
		dismissedKeys = { ...dismissedKeys, [key]: true };
		if (selected === chain) selected = null;
		if (hovered === chain) hovered = null;
	}

	function addChain(chain: TopoCluster[]) {
		if (applyBoltChain(editor, chain, chainPoints(chain))) {
			if (selected === chain) selected = null;
			if (hovered === chain) hovered = null;
			return true;
		}
		return false;
	}

	type Filters = ReturnType<typeof getClusteringParams>;
	let filters = $derived(getClusteringParams(editor.clustering));
	let previous = $state.raw<Filters | null>(null);
	let failedFor = $state.raw<TopoCluster[][] | null>(null);
	let hasAnchor = $derived(
		editor.clustering.clusters.some((c) => c.class === 'anchor' || c.class === 'belay') ||
			editor.clustering.rawHits.some((h) => h.class === 'anchor' || h.class === 'belay') ||
			editor.topo.fixPoints.some((fp) => {
				if (fp.type !== 'belay' && fp.type !== 'anchor') return false;
				const pos = fp.position3D ?? fp.position;
				return Array.isArray(pos) && pos.length === 3 && pos.every(Number.isFinite);
			})
	);

	function chainPoints(chain: TopoCluster[]): Point3[] {
		return extendChainToGround(chain, gltfScene, getModelMatrix(editor.ui));
	}

	function addAllAvailable() {
		for (const chain of [...filteredAvailable]) {
			applyBoltChain(editor, chain, chainPoints(chain));
		}
		selected = null;
		hovered = null;
	}

	function setFilters(params: Filters) {
		selected = null;
		hovered = null;
		// The same cluster ID can point to a different bolt after the filters change.
		Object.assign(editor.clustering, params, { selectedClusterId: null, lockedClusterId: null });
	}

	function tryFilters() {
		const next = findBoltChainFilters(
			$state.snapshot(editor.clustering.rawHits),
			filters,
			(clusters) => findChains(clusters).filter((chain) => !hasBoltChain(editor.topo, chain))
		);
		if (!next) {
			failedFor = proposals;
			return;
		}
		previous ??= filters;
		setFilters(next);
	}

	// 3D <-> list linking: clicking an anchor in 3D expands & scrolls to its group;
	// clicking a bolt in 3D filters suggestions to chains passing through that bolt.
	let lastLinkedKey = '';
	$effect(() => {
		if (!open) {
			lastLinkedKey = '';
			return;
		}
		const lockedId = editor.clustering.lockedClusterId;
		const fpId = editor.ui.selectedFixpointId;
		const key = `${lockedId ?? ''}|${fpId ?? ''}`;
		if (key === lastLinkedKey) return;
		lastLinkedKey = key;

		let target: TopoCluster | undefined;
		if (lockedId !== null && lockedId !== undefined) {
			target = editor.clustering.clusters.find((c) => c.id === lockedId);
		} else if (fpId !== null && fpId !== undefined) {
			target = placedFixPointClusters().find((c) => c.id === `fp:${fpId}`);
		}
		if (!target) return;

		if (target.class === 'anchor' || target.class === 'belay') {
			filterBoltId = null;
			if (collapsedAnchors[target.id]) {
				collapsedAnchors = { ...collapsedAnchors, [target.id]: false };
			}
			const el = groupsContainerEl?.querySelector<HTMLElement>(
				`[data-anchor-group="${CSS.escape(target.id)}"]`
			);
			if (el && typeof el.scrollIntoView === 'function') {
				el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
			}
		} else if (target.class === 'bolt') {
			filterBoltId = target.id;
			const nextCollapsed = { ...collapsedAnchors };
			for (const chain of visibleAvailable) {
				if (chain.some((c) => c.id === target!.id)) {
					const anchorId = chain[chain.length - 1].id;
					nextCollapsed[anchorId] = false;
				}
			}
			collapsedAnchors = nextCollapsed;
		}
	});

	// Reclustering reuses cluster IDs. Never apply a replacement chain without a new preview.
	let lockedPreview = $derived(selected && filteredAvailable.includes(selected) ? selected : null);
	let activePreview = $derived(
		hovered && filteredAvailable.includes(hovered) ? hovered : lockedPreview
	);
	$effect(() => {
		onPreview(activePreview ? chainPoints(activePreview) : []);
		onPreviewNodes?.(activePreview ? activePreview.map((c) => c.anchor) : []);
		return () => {
			onPreview([]);
			onPreviewNodes?.([]);
		};
	});

	function handleKeyDown(e: KeyboardEvent) {
		if (!open || !filteredAvailable.length) return;
		if (editor.clustering.lockedClusterId !== null) return;
		const tag = (e.target as HTMLElement | null)?.tagName;
		if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

		if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
			e.preventDefault();
			const idx = lockedPreview ? filteredAvailable.indexOf(lockedPreview) : -1;
			const nextIdx =
				e.key === 'ArrowDown'
					? (idx + 1) % filteredAvailable.length
					: (idx <= 0 ? filteredAvailable.length - 1 : idx - 1);
			const next = filteredAvailable[nextIdx];
			selected = next;
			hovered = null;
			const anchorId = next[next.length - 1].id;
			if (collapsedAnchors[anchorId]) {
				collapsedAnchors = { ...collapsedAnchors, [anchorId]: false };
			}
		} else if (e.key === 'Enter' && lockedPreview) {
			e.preventDefault();
			const idx = filteredAvailable.indexOf(lockedPreview);
			const added = addChain(lockedPreview);
			if (added) {
				const remaining = filteredAvailable.filter((c) => c !== lockedPreview);
				selected = remaining.length ? remaining[Math.min(idx, remaining.length - 1)] : null;
			}
		}
	}
</script>

<svelte:window onkeydown={handleKeyDown} />

<div class="panel mb-2 shrink-0 p-3">
	<button
		class="flex w-full items-center justify-between text-ui-label text-creator-blue"
		aria-expanded={open}
		onclick={() => {
			open = !open;
			selected = null;
		}}
	>
		<span class="flex items-center gap-1.5">
			<span class="text-warm-gray-400">3.</span>
			<span>{$_('ui.chain_suggestions')}</span>
		</span>
		<i class="fa-solid {open ? 'fa-chevron-up' : 'fa-chevron-down'}" aria-hidden="true"></i>
	</button>
	{#if open}
		<div
			class="mt-2 grid grid-cols-3 gap-0.5 rounded-sm border border-black/10 bg-black/[0.04] p-0.5"
			role="group"
			aria-label={$_('ui.chain_suggestions')}
		>
			{#each SENSITIVITY_OPTIONS as option}
				<button
					type="button"
					class="rounded-sm py-1 text-[11px] font-semibold transition-none {sensitivity ===
					option.id
						? 'bg-white text-near-black shadow-xs'
						: 'text-warm-gray-500 hover:text-near-black'}"
					aria-pressed={sensitivity === option.id}
					onclick={() => {
						sensitivity = option.id;
						selected = null;
						hovered = null;
					}}
				>
					{$_(option.labelKey)}
				</button>
			{/each}
		</div>
		{#if filterBoltId}
			<div
				class="mt-2 flex items-center justify-between rounded-sm border border-creator-blue/25 bg-creator-blue/10 px-2 py-1 text-[11px] text-creator-blue"
			>
				<span class="flex items-center gap-1.5 font-semibold">
					<span class="w-2 h-2 rounded-full bg-[#0075de]"></span>
					{$_('ui.chain_filtered_by_bolt')}
				</span>
				<button
					type="button"
					class="font-semibold underline hover:text-near-black transition-none"
					onclick={() => (filterBoltId = null)}
				>
					{$_('ui.chain_clear_filter')}
				</button>
			</div>
		{/if}
		<p class="my-2 text-xs text-warm-gray-500" aria-live="polite">
			{#if filteredAvailable.length}
				{$_('ui.chain_review')}
			{:else if filterBoltId && visibleAvailable.length}
				{$_('ui.chain_filter_empty')}
			{:else if proposals.length}
				{$_('ui.chain_added')}
			{:else if !hasAnchor}
				{$_('ui.chain_no_anchor')}
			{:else if failedFor === proposals}
				{$_('ui.chain_filter_failed')}
			{:else}
				{$_('ui.chain_empty')}
			{/if}
		</p>
		{#if previous}
			<button
				class="mb-2 w-full rounded-sm border border-black/10 py-2 text-sm text-creator-blue hover:bg-black/5"
				onclick={() => {
					if (previous) setFilters(previous);
					previous = null;
				}}>{$_('ui.chain_restore')}</button
			>
		{:else if !proposals.length && hasAnchor && failedFor !== proposals}
			<button
				class="w-full rounded-sm border border-black/10 py-2 text-sm text-creator-blue hover:bg-black/5"
				onclick={tryFilters}>{$_('ui.chain_adapt')}</button
			>
		{/if}
		{#if anchorGroups.length}
			<div bind:this={groupsContainerEl} class="max-h-56 overflow-y-auto space-y-1.5">
				{#each anchorGroups as group (group.anchor.id)}
					{@const collapsed = Boolean(collapsedAnchors[group.anchor.id])}
					<div
						data-anchor-group={group.anchor.id}
						class="rounded-sm border border-black/10 bg-black/[0.02]"
					>
						<button
							type="button"
							class="flex w-full items-center justify-between px-2 py-1.5 text-xs font-semibold text-near-black hover:bg-black/5 transition-none"
							aria-expanded={!collapsed}
							onclick={() => toggleAnchorGroup(group.anchor)}
							onmouseenter={() => {
								if (!group.anchor.id.startsWith('fp:')) {
									onHighlightCluster?.(group.anchor.id);
								}
							}}
							onmouseleave={() => {
								if (editor.clustering.selectedClusterId === group.anchor.id) {
									onHighlightCluster?.(null);
								}
							}}
						>
							<span class="flex items-center gap-1.5">
								<span class="w-2 h-2 rotate-45 bg-[#f97316]"></span>
								<span>
									{$_('ui.chain_anchor_group', { values: { number: group.anchorNumber } })}
								</span>
							</span>
							<span class="flex items-center gap-1.5 text-warm-gray-500">
								<span class="font-mono text-[10px]">{group.items.length}</span>
								<i
									class="fa-solid {collapsed ? 'fa-chevron-down' : 'fa-chevron-up'} text-[10px]"
									aria-hidden="true"
								></i>
							</span>
						</button>
						{#if !collapsed}
							<div
								class="border-t border-black/5 px-1 py-0.5 space-y-0.5"
								role="list"
								onmouseleave={() => (hovered = null)}
							>
								{#each group.items as { chain, globalIndex, lengthLabel }}
									{@const isLocked = lockedPreview === chain}
									{@const isActive = activePreview === chain}
									<div
										role="listitem"
										class="flex items-center gap-0.5 rounded-sm transition-none {isActive
											? 'bg-creator-blue/10 text-creator-blue'
											: 'hover:bg-black/5'}"
										onmouseenter={() => (hovered = chain)}
									>
										<button
											type="button"
											class="flex min-w-0 flex-1 items-center justify-between gap-2 px-2 py-1.5 text-left text-xs"
											aria-pressed={isLocked}
											onclick={() => (selected = isLocked ? null : chain)}
										>
											<span class="truncate font-medium">
												{$_('ui.chain_preview', { values: { number: globalIndex + 1 } })}
											</span>
											<span class="shrink-0 text-[11px] text-warm-gray-500">
												{#if lengthLabel}
													<span class="font-mono text-near-black/75">{lengthLabel}</span> ·
												{/if}
												{$_('ui.chain_count', { values: { count: chain.length - 1 } })}
											</span>
										</button>
										<button
											type="button"
											class="flex h-6 w-6 shrink-0 items-center justify-center rounded-sm text-creator-blue hover:bg-creator-blue hover:text-white transition-none"
											aria-label={$_('ui.chain_add')}
											title={$_('ui.chain_add')}
											onclick={(e) => {
												e.stopPropagation();
												addChain(chain);
											}}
										>
											<i class="fa-solid fa-plus text-[10px]" aria-hidden="true"></i>
										</button>
										<button
											type="button"
											class="flex h-6 w-6 shrink-0 items-center justify-center rounded-sm text-warm-gray-400 hover:bg-rose-50 hover:text-rose-600 transition-none"
											aria-label={$_('ui.chain_dismiss')}
											title={$_('ui.chain_dismiss')}
											onclick={(e) => {
												e.stopPropagation();
												dismissChain(chain);
											}}
										>
											<i class="fa-solid fa-xmark text-[10px]" aria-hidden="true"></i>
										</button>
									</div>
								{/each}
							</div>
						{/if}
					</div>
				{/each}
			</div>
		{/if}
		{#if dismissedCount > 0}
			<button
				type="button"
				class="mt-1.5 w-full rounded-sm border border-black/10 py-1 text-[11px] text-warm-gray-500 hover:bg-black/5 hover:text-near-black transition-none"
				onclick={() => (dismissedKeys = {})}
			>
				{$_('ui.chain_restore_dismissed', { values: { count: dismissedCount } })}
			</button>
		{/if}
		{#if lockedPreview}
			<button
				class="mt-2 w-full rounded-sm bg-creator-blue py-2 text-sm font-semibold text-white"
				onclick={() => {
					if (lockedPreview) addChain(lockedPreview);
				}}
			>
				{$_('ui.chain_add')}
			</button>
		{/if}
		{#if filteredAvailable.length > 1}
			<button
				type="button"
				class="mt-1.5 w-full rounded-sm border border-black/15 bg-white py-1.5 text-xs font-semibold text-near-black hover:bg-black/5 transition-none"
				onclick={addAllAvailable}
			>
				{$_('ui.chain_add_all', { values: { count: filteredAvailable.length } })}
			</button>
		{/if}
	{/if}
</div>
