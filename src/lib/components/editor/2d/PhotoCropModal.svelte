<script lang="ts">
	import { _ } from 'svelte-i18n';
	import {
		cropImageNormalized,
		rotateImage90,
		type NormalizedCropRect
	} from './background-image-utils.ts';

	let {
		imageSrc,
		onApply,
		onClose
	}: {
		imageSrc: string;
		onApply: (_dataUrl: string, _aspectRatio: number) => void;
		onClose: () => void;
	} = $props();

	let currentSrc = $state('');
	let cropLeft = $state(0);
	let cropTop = $state(0);
	let cropRight = $state(100);
	let cropBottom = $state(100);
	let straighten = $state(0);
	let busy = $state(false);
	let error = $state('');

	$effect(() => {
		currentSrc = imageSrc;
	});

	let cropRect = $derived<NormalizedCropRect>({
		x: Math.min(cropLeft, cropRight - 5) / 100,
		y: Math.min(cropTop, cropBottom - 5) / 100,
		width: Math.max(5, cropRight - cropLeft) / 100,
		height: Math.max(5, cropBottom - cropTop) / 100
	});

	async function handleRotate(deg: 90 | -90) {
		busy = true;
		error = '';
		try {
			const rotated = await rotateImage90(currentSrc, deg);
			currentSrc = rotated.dataUrl;
			cropLeft = 0;
			cropTop = 0;
			cropRight = 100;
			cropBottom = 100;
		} catch (err) {
			error = err instanceof Error ? err.message : String(err);
		} finally {
			busy = false;
		}
	}

	function resetCrop() {
		cropLeft = 0;
		cropTop = 0;
		cropRight = 100;
		cropBottom = 100;
		straighten = 0;
	}

	async function applyChanges() {
		busy = true;
		error = '';
		try {
			const result = await cropImageNormalized(currentSrc, cropRect, straighten);
			onApply(result.dataUrl, result.aspectRatio);
		} catch (err) {
			error = err instanceof Error ? err.message : String(err);
		} finally {
			busy = false;
		}
	}
</script>

<div
	class="fixed inset-0 z-[100] flex items-center justify-center bg-black/45 p-4"
	role="dialog"
	aria-modal="true"
	aria-label={$_('ui.crop_photo_title')}
>
	<div class="panel flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden bg-white shadow-modal">
		<div class="flex items-center justify-between border-b border-black/10 px-4 py-3">
			<div>
				<h3 class="text-sm font-bold text-near-black">{$_('ui.crop_photo_title')}</h3>
				<p class="text-micro-data text-warm-gray-500">{$_('ui.crop_photo_hint')}</p>
			</div>
			<button
				type="button"
				onclick={onClose}
				aria-label={$_('ui.close')}
				class="flex h-7 w-7 items-center justify-center rounded-sm text-warm-gray-500 hover:bg-black/5 hover:text-near-black"
			>
				<i class="fa-solid fa-xmark text-xs"></i>
			</button>
		</div>

		<div class="flex flex-col gap-3 overflow-y-auto p-4">
			<div class="relative mx-auto flex max-h-[48vh] items-center justify-center overflow-hidden rounded-sm border border-black/10 bg-warm-white">
				<div class="relative inline-block overflow-hidden">
					<img
						src={currentSrc}
						alt={$_('editor.topo_background')}
						class="block max-h-[46vh] max-w-full select-none"
						style={`transform: rotate(${straighten}deg);`}
					/>
					<!-- Crop mask overlay -->
					<div
						class="pointer-events-none absolute border-2 border-creator-blue shadow-[0_0_0_9999px_rgba(0,0,0,0.45)]"
						style={`left: ${cropRect.x * 100}%; top: ${cropRect.y * 100}%; width: ${cropRect.width * 100}%; height: ${cropRect.height * 100}%;`}
					>
						<div class="h-full w-full grid grid-cols-3 grid-rows-3 opacity-35">
							<div class="border-r border-b border-white"></div>
							<div class="border-r border-b border-white"></div>
							<div class="border-b border-white"></div>
							<div class="border-r border-b border-white"></div>
							<div class="border-r border-b border-white"></div>
							<div class="border-b border-white"></div>
							<div class="border-r border-white"></div>
							<div class="border-r border-white"></div>
							<div></div>
						</div>
					</div>
				</div>
			</div>

			<div class="grid grid-cols-2 gap-3 rounded-sm border border-black/10 bg-warm-white p-3">
				<label class="flex items-center gap-2 text-micro-data text-warm-gray-600">
					<span class="w-14">{$_('ui.crop_left')}</span>
					<input
						type="range"
						min="0"
						max={Math.max(0, cropRight - 10)}
						bind:value={cropLeft}
						class="min-w-0 flex-1 accent-creator-blue"
					/>
					<span class="w-8 text-right font-mono">{cropLeft}%</span>
				</label>
				<label class="flex items-center gap-2 text-micro-data text-warm-gray-600">
					<span class="w-14">{$_('ui.crop_right')}</span>
					<input
						type="range"
						min={Math.min(100, cropLeft + 10)}
						max="100"
						bind:value={cropRight}
						class="min-w-0 flex-1 accent-creator-blue"
					/>
					<span class="w-8 text-right font-mono">{100 - cropRight}%</span>
				</label>
				<label class="flex items-center gap-2 text-micro-data text-warm-gray-600">
					<span class="w-14">{$_('ui.crop_top')}</span>
					<input
						type="range"
						min="0"
						max={Math.max(0, cropBottom - 10)}
						bind:value={cropTop}
						class="min-w-0 flex-1 accent-creator-blue"
					/>
					<span class="w-8 text-right font-mono">{cropTop}%</span>
				</label>
				<label class="flex items-center gap-2 text-micro-data text-warm-gray-600">
					<span class="w-14">{$_('ui.crop_bottom')}</span>
					<input
						type="range"
						min={Math.min(100, cropTop + 10)}
						max="100"
						bind:value={cropBottom}
						class="min-w-0 flex-1 accent-creator-blue"
					/>
					<span class="w-8 text-right font-mono">{100 - cropBottom}%</span>
				</label>
				<label class="col-span-2 flex items-center gap-2 border-t border-black/10 pt-2 text-micro-data text-warm-gray-600">
					<span class="w-20">{$_('ui.straighten')}</span>
					<input
						type="range"
						min="-15"
						max="15"
						step="0.5"
						bind:value={straighten}
						class="min-w-0 flex-1 accent-creator-blue"
					/>
					<span class="w-10 text-right font-mono">{straighten}°</span>
				</label>
			</div>

			<div class="flex flex-wrap items-center justify-between gap-2">
				<div class="flex items-center gap-1.5">
					<button
						type="button"
						class="btn-secondary !py-1.5 text-xs"
						disabled={busy}
						onclick={() => handleRotate(-90)}
					>
						<i class="fa-solid fa-rotate-left mr-1.5 opacity-70"></i>-90°
					</button>
					<button
						type="button"
						class="btn-secondary !py-1.5 text-xs"
						disabled={busy}
						onclick={() => handleRotate(90)}
					>
						<i class="fa-solid fa-rotate-right mr-1.5 opacity-70"></i>+90°
					</button>
					<button
						type="button"
						class="btn-secondary !py-1.5 text-xs"
						disabled={busy}
						onclick={resetCrop}
					>
						{$_('ui.reset')}
					</button>
				</div>
				{#if error}
					<p class="text-micro-data text-rose-600">{error}</p>
				{/if}
			</div>
		</div>

		<div class="flex items-center justify-end gap-2 border-t border-black/10 bg-warm-white px-4 py-2.5">
			<button type="button" class="btn-secondary !py-1.5 text-xs" onclick={onClose} disabled={busy}>
				{$_('ui.cancel')}
			</button>
			<button
				type="button"
				class="btn-primary !py-1.5 text-xs"
				onclick={applyChanges}
				disabled={busy}
			>
				{$_('ui.apply_crop')}
			</button>
		</div>
	</div>
</div>
