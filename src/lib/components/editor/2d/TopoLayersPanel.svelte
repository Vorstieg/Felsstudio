<script lang="ts">
	import { _ } from 'svelte-i18n';
	import { getTopo2DEditorState } from '$lib/state/topo-2d-editor-state.svelte.ts';
	import type {
		Topo2DLayerKey,
		TopoOverlayImage
	} from '$lib/state/topo-2d-editor-initial-state.ts';
	import { loadImageFileAsDataUrl } from './background-image-utils.ts';

	const editorState = getTopo2DEditorState();
	let topo = $derived(editorState.topo);
	let layers = $derived(editorState.ui.layers);
	let overlayImages = $derived(topo.overlayImages || []);

	let imageFileInput = $state<HTMLInputElement | null>(null);

	const layerDefs: Array<{
		key: Topo2DLayerKey;
		icon: string;
		labelKey: string;
		lockable: boolean;
	}> = [
		{ key: 'background', icon: 'fa-image', labelKey: 'ui.layer_background', lockable: false },
		{ key: 'images', icon: 'fa-images', labelKey: 'ui.layer_images', lockable: true },
		{ key: 'outlines', icon: 'fa-draw-polygon', labelKey: 'ui.layer_outlines', lockable: true },
		{ key: 'routes', icon: 'fa-route', labelKey: 'ui.layer_routes', lockable: true },
		{ key: 'symbols', icon: 'fa-icons', labelKey: 'ui.layer_symbols', lockable: true },
		{ key: 'text', icon: 'fa-font', labelKey: 'ui.layer_text', lockable: true }
	];

	function layerCount(key: Topo2DLayerKey): number | null {
		if (key === 'images') return overlayImages.length;
		if (key === 'outlines') return topo.outlines.length;
		if (key === 'routes') return topo.routes.length;
		if (key === 'symbols') return topo.fixPoints.length;
		if (key === 'text') return topo.textLabels.length;
		return null;
	}

	async function handleAddImageFile(event: Event & { currentTarget: HTMLInputElement }) {
		const file = event.currentTarget.files?.[0];
		event.currentTarget.value = '';
		if (!file) return;
		try {
			const { dataUrl, aspectRatio } = await loadImageFileAsDataUrl(file);
			const baseW = 240;
			const baseH = Math.max(40, Math.round(baseW / (aspectRatio || 1)));
			const cleanName = file.name.replace(/\.[^.]+$/, '') || $_('ui.layer_images');
			editorState.addOverlayImage({
				name: cleanName,
				src: dataUrl,
				width: baseW,
				height: baseH,
				placement: 'above',
				opacity: 1
			});
		} catch {
			alert($_('ui.image_load_error'));
		}
	}

	function selectImage(img: TopoOverlayImage) {
		if (img.locked || layers.images.locked || img.visible === false || !layers.images.visible) return;
		editorState.setActiveTool('select');
		editorState.selectObject('image', img.id);
	}
</script>

<div class="space-y-1.5 border-t border-black/15 pt-2.5" data-testid="topo-layers-panel">
	<div class="flex items-center justify-between gap-2">
		<h4 class="text-ui-label text-near-black !m-0">{$_('ui.layers')}</h4>
		<button
			type="button"
			data-testid="add-overlay-image-btn"
			onclick={() => imageFileInput?.click()}
			class="flex items-center gap-1 rounded-sm border border-creator-blue/30 bg-creator-blue/5 px-2 py-0.5 text-[10px] font-semibold text-creator-blue hover:bg-creator-blue hover:text-white transition-none"
			title={$_('ui.add_image_layer_hint')}
		>
			<i class="fa-solid fa-plus text-[9px]"></i>
			<span>{$_('ui.add_image_layer')}</span>
		</button>
	</div>

	<div class="divide-y divide-black/[0.06] rounded-sm border border-black/10 bg-white">
		{#each layerDefs as def}
			{@const state = layers[def.key]}
			{@const count = layerCount(def.key)}
			<div>
				<div
					class={`flex items-center justify-between gap-2 px-2 py-1.5 text-xs ${state.visible ? 'text-near-black' : 'text-warm-gray-400'}`}
				>
					<div class="flex min-w-0 items-center gap-2">
						<i class={`fa-solid ${def.icon} w-3.5 text-center text-[11px] opacity-65`} aria-hidden="true"></i>
						<span class="truncate font-medium">{$_(def.labelKey)}</span>
						{#if count !== null}
							<span class="rounded-sm bg-black/5 px-1 text-[10px] font-mono text-warm-gray-500">
								{count}
							</span>
						{/if}
					</div>
					<div class="flex shrink-0 items-center gap-0.5">
						{#if def.lockable}
							<button
								type="button"
								data-testid={`layer-lock-${def.key}`}
								onclick={() => editorState.toggleLayerLocked(def.key)}
								title={state.locked ? $_('ui.unlock_layer') : $_('ui.lock_layer')}
								aria-label={`${state.locked ? $_('ui.unlock_layer') : $_('ui.lock_layer')} ${$_(def.labelKey)}`}
								class={`flex h-6 w-6 items-center justify-center rounded-sm transition-none ${
									state.locked
										? 'bg-amber-100 text-amber-700'
										: 'text-warm-gray-300 hover:bg-black/5 hover:text-near-black'
								}`}
							>
								<i class={`fa-solid ${state.locked ? 'fa-lock' : 'fa-lock-open'} text-[10px]`}></i>
							</button>
						{/if}
						<button
							type="button"
							data-testid={`layer-visible-${def.key}`}
							onclick={() => editorState.toggleLayerVisible(def.key)}
							title={state.visible ? $_('ui.hide_layer') : $_('ui.show_layer')}
							aria-label={`${state.visible ? $_('ui.hide_layer') : $_('ui.show_layer')} ${$_(def.labelKey)}`}
							class={`flex h-6 w-6 items-center justify-center rounded-sm transition-none ${
								state.visible
									? 'text-warm-gray-500 hover:bg-black/5 hover:text-near-black'
									: 'bg-black/5 text-warm-gray-400'
							}`}
						>
							<i class={`fa-solid ${state.visible ? 'fa-eye' : 'fa-eye-slash'} text-[10px]`}></i>
						</button>
					</div>
				</div>

				{#if def.key === 'images' && overlayImages.length > 0}
					<div class="space-y-1 border-t border-black/[0.06] bg-warm-white/70 px-2 py-1.5">
						{#each overlayImages as img (img.id)}
							{@const selected = String(editorState.ui.selectedImageId) === String(img.id)}
							<div
								data-testid={`overlay-image-row-${img.id}`}
								class={`flex items-center gap-1.5 rounded-sm border px-1.5 py-1 transition-none cursor-pointer ${
									selected
										? 'border-creator-blue bg-creator-blue/10'
										: 'border-black/10 bg-white hover:border-creator-blue/40'
								} ${img.visible === false ? 'opacity-50' : ''}`}
								onclick={() => selectImage(img)}
								onkeydown={(event) => {
									if (event.target !== event.currentTarget || !['Enter', ' '].includes(event.key)) return;
									event.preventDefault();
									selectImage(img);
								}}
								role="button"
								tabindex="0"
							>
								<img
									src={img.src}
									alt=""
									class="h-6 w-6 shrink-0 rounded-xs border border-black/10 bg-warm-white object-cover"
								/>
								<div class="min-w-0 flex-1">
									<p class="truncate text-[11px] font-semibold text-near-black">{img.name}</p>
									<p class="text-[9px] text-warm-gray-500">
										{img.placement === 'behind'
											? $_('ui.image_behind_routes')
											: $_('ui.image_above_routes')} · {Math.round((img.opacity ?? 1) * 100)}%
									</p>
								</div>
								<div class="flex shrink-0 items-center gap-0.5">
									<button
										type="button"
										onclick={(event) => {
											event.stopPropagation();
											editorState.updateOverlayImage(img.id, { locked: !img.locked });
										}}
										title={img.locked ? $_('ui.unlock_layer') : $_('ui.lock_layer')}
										class={`flex h-5 w-5 items-center justify-center rounded-sm ${
											img.locked
												? 'bg-amber-100 text-amber-700'
												: 'text-warm-gray-300 hover:bg-black/5 hover:text-near-black'
										}`}
									>
										<i class={`fa-solid ${img.locked ? 'fa-lock' : 'fa-lock-open'} text-[9px]`}></i>
									</button>
									<button
										type="button"
										onclick={(event) => {
											event.stopPropagation();
											editorState.updateOverlayImage(img.id, {
												visible: img.visible === false ? true : false
											});
										}}
										title={img.visible === false ? $_('ui.show_layer') : $_('ui.hide_layer')}
										class="flex h-5 w-5 items-center justify-center rounded-sm text-warm-gray-500 hover:bg-black/5 hover:text-near-black"
									>
										<i class={`fa-solid ${img.visible === false ? 'fa-eye-slash' : 'fa-eye'} text-[9px]`}></i>
									</button>
									<button
										type="button"
										onclick={(event) => {
											event.stopPropagation();
											editorState.removeOverlayImage(img.id);
										}}
										title={$_('ui.remove')}
										aria-label={$_('ui.remove')}
										class="flex h-5 w-5 items-center justify-center rounded-sm text-warm-gray-300 hover:bg-rose-50 hover:text-rose-600"
									>
										<i class="fa-solid fa-trash-can text-[9px]"></i>
									</button>
								</div>
							</div>
						{/each}
					</div>
				{/if}
			</div>
		{/each}
	</div>
	<p class="text-[10px] text-warm-gray-400">H = {$_('ui.toggle_photo_short')}</p>
</div>

<input
	type="file"
	bind:this={imageFileInput}
	onchange={handleAddImageFile}
	accept="image/*"
	hidden
/>
