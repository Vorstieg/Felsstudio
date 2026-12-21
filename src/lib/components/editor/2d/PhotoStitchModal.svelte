<script lang="ts">
	import { onDestroy } from 'svelte';
	import { _ } from 'svelte-i18n';
	import { stitchPhotos, type PhotoResult, type StitchMode } from '$lib/api/processing.ts';
	import { loadImageFileAsDataUrl } from './background-image-utils.ts';

	let {
		initialFiles = [],
		onApply,
		onClose
	}: {
		initialFiles?: File[];
		onApply: (_dataUrl: string, _aspectRatio: number, _photoResult?: PhotoResult) => void;
		onClose: () => void;
	} = $props();

	type StagedPhoto = { id: number; file: File; previewUrl: string };
	let nextId = 0;
	let photos = $state<StagedPhoto[]>([]);
	let stitchMode = $state<StitchMode>('auto');
	let detectBolts = $state(true);
	let running = $state<AbortController | null>(null);
	let progress = $state(0);
	let stage = $state('');
	let error = $state('');
	let stitched = $state<{
		dataUrl: string;
		width: number;
		height: number;
		count: number;
		detections?: PhotoResult['detections'];
	} | null>(null);
	let fileInput = $state<HTMLInputElement | null>(null);
	let isDragging = $state(false);

	function addFiles(list: FileList | File[]) {
		const valid = Array.from(list).filter((f) => f.type.startsWith('image/'));
		const remaining = Math.max(0, 20 - photos.length);
		for (const file of valid.slice(0, remaining)) {
			photos.push({ id: nextId++, file, previewUrl: URL.createObjectURL(file) });
		}
		if (valid.length) {
			stitched = null;
			error = '';
		}
	}

	$effect(() => {
		if (initialFiles.length && photos.length === 0) {
			addFiles(initialFiles);
		}
	});

	function removePhoto(id: number) {
		const idx = photos.findIndex((p) => p.id === id);
		if (idx < 0) return;
		URL.revokeObjectURL(photos[idx].previewUrl);
		photos.splice(idx, 1);
		stitched = null;
	}

	function cancel() {
		running?.abort();
		running = null;
	}

	onDestroy(() => {
		running?.abort();
		for (const p of photos) URL.revokeObjectURL(p.previewUrl);
	});

	async function runStitch() {
		if (running || photos.length < 2) return;
		const controller = new AbortController();
		running = controller;
		progress = 0;
		stage = 'uploading';
		error = '';
		stitched = null;
		try {
			const res = await stitchPhotos(
				photos.map((p) => p.file),
				{ stitchMode, maxDimension: 6000, detectBolts },
				controller.signal,
				(info) => {
					stage = info.stage;
					progress = info.progress;
				}
			);
			if (controller.signal.aborted) return;
			const asFile = new File([res.blob], 'stitched-sector.jpg', {
				type: res.blob.type || 'image/jpeg'
			});
			const { dataUrl } = await loadImageFileAsDataUrl(asFile);
			if (controller.signal.aborted) return;
			stitched = {
				dataUrl,
				width: res.width,
				height: res.height,
				count: res.count,
				detections: res.detections
			};
		} catch (err) {
			if (!controller.signal.aborted) {
				error = err instanceof Error ? err.message : $_('stitch.error');
			}
		} finally {
			if (running === controller) running = null;
		}
	}

	function applyResult() {
		if (!stitched) return;
		const photoResult: PhotoResult | undefined = stitched.detections?.length
			? { width: stitched.width, height: stitched.height, detections: stitched.detections }
			: undefined;
		onApply(stitched.dataUrl, stitched.width / stitched.height, photoResult);
	}
</script>

<div
	class="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
	role="dialog"
	aria-modal="true"
	aria-label={$_('stitch.title')}
>
	<div
		class="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-sm border border-black/15 bg-white shadow-lg"
	>
		<div class="flex items-center justify-between border-b border-black/10 px-4 py-3">
			<div>
				<h3 class="text-sm font-semibold text-near-black">{$_('stitch.title')}</h3>
				<p class="text-xs text-warm-gray-500">{$_('stitch.subtitle')}</p>
			</div>
			<button
				type="button"
				class="rounded-sm p-1.5 text-warm-gray-500 hover:bg-black/5 hover:text-near-black"
				aria-label={$_('ui.close')}
				onclick={onClose}
			>
				<i class="fa-solid fa-xmark"></i>
			</button>
		</div>

		<div class="flex flex-1 flex-col gap-3 overflow-y-auto p-4">
			<div
				class="rounded-sm border border-dashed p-3 text-center transition-none {isDragging
					? 'border-creator-blue bg-creator-blue/5'
					: 'border-black/15 bg-warm-white'}"
				role="region"
				aria-label={$_('stitch.dropHint')}
				ondragover={(e) => {
					e.preventDefault();
					isDragging = true;
				}}
				ondragleave={() => (isDragging = false)}
				ondrop={(e) => {
					e.preventDefault();
					isDragging = false;
					if (e.dataTransfer?.files?.length) addFiles(e.dataTransfer.files);
				}}
			>
				<div class="flex flex-wrap items-center justify-between gap-2">
					<span class="text-xs text-warm-gray-500">
						{$_('stitch.selectedCount', { values: { count: photos.length } })}
					</span>
					<button
						type="button"
						data-testid="stitch-add-photos"
						class="btn-secondary !py-1.5 text-xs"
						disabled={Boolean(running) || photos.length >= 20}
						onclick={() => fileInput?.click()}
					>
						<i class="fa-solid fa-plus mr-1.5"></i>{$_('stitch.addPhotos')}
					</button>
				</div>

				{#if photos.length}
					<div class="mt-3 grid grid-cols-4 gap-2 sm:grid-cols-6">
						{#each photos as item (item.id)}
							<div class="relative overflow-hidden rounded-sm border border-black/10 bg-black/5">
								<img
									src={item.previewUrl}
									alt={item.file.name}
									class="h-16 w-full object-cover"
								/>
								<button
									type="button"
									class="absolute right-0.5 top-0.5 rounded-sm bg-black/70 px-1 py-0.5 text-[10px] text-white hover:bg-black"
									aria-label={$_('ui.remove')}
									disabled={Boolean(running)}
									onclick={() => removePhoto(item.id)}
								>
									×
								</button>
							</div>
						{/each}
					</div>
				{:else}
					<p class="mt-2 text-xs text-warm-gray-500">{$_('stitch.dropHint')}</p>
				{/if}
			</div>

			<div class="flex flex-wrap items-center justify-between gap-2">
				<label for="stitch-mode" class="text-xs font-medium text-warm-gray-600">
					{$_('stitch.modeLabel')}
				</label>
				<select
					id="stitch-mode"
					data-testid="stitch-mode"
					class="input-studio !w-auto !py-1 text-xs"
					bind:value={stitchMode}
					disabled={Boolean(running)}
				>
					<option value="auto">{$_('stitch.modeAuto')}</option>
					<option value="panorama">{$_('stitch.modePanorama')}</option>
					<option value="scans">{$_('stitch.modeScans')}</option>
				</select>
			</div>

			<label
				class="flex cursor-pointer items-start justify-between gap-3 rounded-sm border border-black/10 bg-warm-white px-2.5 py-2"
			>
				<span class="min-w-0">
					<span class="block text-xs font-medium text-near-black">{$_('stitch.detectBolts')}</span>
					<span class="block text-[11px] text-warm-gray-500">{$_('stitch.detectBoltsHint')}</span>
				</span>
				<input
					type="checkbox"
					data-testid="stitch-detect-bolts"
					bind:checked={detectBolts}
					disabled={Boolean(running)}
					class="mt-0.5 h-4 w-4 shrink-0 rounded-sm border-black/20 accent-creator-blue"
				/>
			</label>

			{#if running}
				<div class="flex flex-col gap-1.5 rounded-sm border border-black/10 bg-warm-white p-3">
					<div class="flex items-center justify-between text-xs text-warm-gray-600">
						<span role="status">{$_('stitch.stage_' + (stage || 'uploading'))}</span>
						<span>{progress}%</span>
					</div>
					<div class="h-1.5 w-full overflow-hidden rounded-sm bg-black/10">
						<div class="h-full bg-creator-blue transition-all" style="width: {progress}%"></div>
					</div>
				</div>
			{/if}

			{#if error}
				<p role="alert" class="rounded-sm border border-red-200 bg-red-50 p-2.5 text-xs text-red-700">
					{error}
				</p>
			{/if}

			{#if stitched}
				<div class="flex flex-col gap-2 rounded-sm border border-black/10 bg-warm-white p-2.5">
					<div class="flex items-center justify-between text-xs text-warm-gray-600">
						<span class="font-semibold text-near-black">{$_('stitch.preview')}</span>
						<span data-testid="stitch-dimensions">
							{stitched.width} × {stitched.height} px · {stitched.count}
						</span>
					</div>
					{#if stitched.detections !== undefined}
						<p
							data-testid="stitch-bolts-count"
							class="text-[11px] font-medium text-creator-blue"
						>
							<i class="fa-solid fa-crosshairs mr-1"></i>{$_('stitch.boltsDetected', {
								values: { count: stitched.detections.length }
							})}
						</p>
					{/if}
					<div class="flex max-h-72 items-center justify-center overflow-hidden rounded-sm bg-[#1c1b1a]">
						<img
							data-testid="stitch-preview-image"
							src={stitched.dataUrl}
							alt={$_('stitch.preview')}
							class="max-h-72 max-w-full object-contain"
						/>
					</div>
				</div>
			{/if}
		</div>

		<div class="flex items-center justify-end gap-2 border-t border-black/10 bg-warm-white px-4 py-3">
			{#if running}
				<button type="button" data-testid="stitch-cancel" class="btn-secondary" onclick={cancel}>
					{$_('ui.cancel')}
				</button>
			{:else}
				<button type="button" class="btn-secondary" onclick={onClose}>{$_('ui.close')}</button>
				<button
					type="button"
					data-testid="stitch-run"
					class={stitched ? 'btn-secondary' : 'btn-primary'}
					disabled={photos.length < 2}
					onclick={runStitch}
				>
					{$_(stitched ? 'stitch.rerun' : 'stitch.run')}
				</button>
				{#if stitched}
					<button
						type="button"
						data-testid="stitch-apply"
						class="btn-primary"
						onclick={applyResult}
					>
						{$_('stitch.apply')}
					</button>
				{/if}
			{/if}
		</div>
	</div>
</div>

<input
	type="file"
	data-testid="stitch-file-input"
	bind:this={fileInput}
	multiple
	accept="image/*"
	hidden
	onchange={(e) => {
		if (e.currentTarget.files?.length) addFiles(e.currentTarget.files);
		e.currentTarget.value = '';
	}}
/>
