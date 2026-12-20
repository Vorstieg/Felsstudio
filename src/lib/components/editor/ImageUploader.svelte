<script lang="ts">
	import { getTopo2DEditorState } from '$lib/state/topo-2d-editor-state.svelte.ts';
	import {
		applyBackgroundImageToEditor,
		loadImageFileAsDataUrl,
		rotateImage90
	} from '$lib/components/editor/2d/background-image-utils.ts';
	import PhotoCropModal from '$lib/components/editor/2d/PhotoCropModal.svelte';
	import PhotoStitchModal from '$lib/components/editor/2d/PhotoStitchModal.svelte';
	const editorState = getTopo2DEditorState();
	let topo = $derived(editorState.topo);
	import { isTouchDevice } from '$lib/assets/js/mobile-utils.ts';
	import { _ } from 'svelte-i18n';

	let fileInput = $state<HTMLInputElement | null>(null);
	let cameraInput = $state<HTMLInputElement | null>(null);
	let urlInput = $state('');
	let showUrlInput = $state(false);
	let showCropModal = $state(false);
	let showStitchModal = $state(false);
	let stitchInitialFiles = $state<File[]>([]);
	let rotating = $state(false);
	let isDragging = $state(false);
	let hasEstablishedCanvas = $state(false);
	$effect(() => {
		if (topo.image2D) hasEstablishedCanvas = true;
	});

	/**
	 * The topo canvas is a stable coordinate system. A replacement image must not
	 * redefine it, otherwise every existing route and outline appears stretched.
	 */
	function setBackgroundImage(imageData: string, imageAspectRatio: number) {
		applyBackgroundImageToEditor(editorState, imageData, imageAspectRatio, {
			hasEstablishedCanvas,
			commitLabel: $_('editor.update_background_image')
		});
		hasEstablishedCanvas = true;
	}

	async function handleQuickRotate(degrees: 90 | -90) {
		if (typeof topo.image2D !== 'string' || !topo.image2D || rotating) return;
		rotating = true;
		try {
			const rotated = await rotateImage90(topo.image2D, degrees);
			setBackgroundImage(rotated.dataUrl, rotated.aspectRatio);
		} catch (err) {
			alert($_('ui.image_load_error') + (err instanceof Error ? `: ${err.message}` : ''));
		} finally {
			rotating = false;
		}
	}

	function handleFileSelect(event: Event & { currentTarget: HTMLInputElement }) {
		const file = event.currentTarget.files?.[0];
		if (!file) return;
		loadImageFile(file);
		event.currentTarget.value = '';
	}

	function loadImageFile(file: File) {
		if (!file.type.startsWith('image/')) {
			alert($_('ui.select_image_file'));
			return;
		}
		void loadImageFileAsDataUrl(file)
			.then(({ dataUrl, aspectRatio }) => {
				setBackgroundImage(dataUrl, aspectRatio);
			})
			.catch(() => {
				alert($_('ui.image_load_error'));
			});
	}

	function handleUrlLoad() {
		if (!urlInput.trim()) return;

		const img = new Image();
		img.crossOrigin = 'anonymous';
		img.onload = () => {
			const canvas = document.createElement('canvas');
			canvas.width = img.width;
			canvas.height = img.height;
			const ctx = canvas.getContext('2d');
			if (!ctx) return;
			ctx.drawImage(img, 0, 0);
			setBackgroundImage(canvas.toDataURL(), img.width / img.height);
			showUrlInput = false;
			urlInput = '';
		};
		img.onerror = () => {
			alert($_('ui.image_load_error'));
		};
		img.src = urlInput;
	}

	function handleDrop(event: DragEvent) {
		event.preventDefault();
		isDragging = false;
		const files = Array.from(event.dataTransfer?.files ?? []).filter((f) =>
			f.type.startsWith('image/')
		);
		if (files.length >= 2) {
			stitchInitialFiles = files;
			showStitchModal = true;
			return;
		}
		if (files[0]) loadImageFile(files[0]);
	}

	function handleDragOver(event: DragEvent) {
		event.preventDefault();
		isDragging = true;
	}

	function handleDragLeave() {
		isDragging = false;
	}

	function removeImage() {
		editorState.updateTopoField('image2D', null);
		showUrlInput = false;
	}

	async function handleCameraCapture() {
		if (isTouchDevice()) {
			cameraInput?.click();
			return;
		}

		// Desktop: Use webcam modal (restored logic)
		try {
			const stream = await navigator.mediaDevices.getUserMedia({
				video: { facingMode: 'environment' }
			});

			const video = document.createElement('video');
			video.srcObject = stream;
			video.play();

			// Create a simple modal for camera preview
			const modal = document.createElement('div');
			modal.style.cssText =
				'position:fixed;top:0;left:0;width:100%;height:100%;background:rgba(0,0,0,0.9);z-index:9999;display:flex;flex-direction:column;align-items:center;justify-content:center;';

			video.style.cssText = 'max-width:90%;max-height:80%;';
			modal.appendChild(video);

			const captureBtn = document.createElement('button');
			captureBtn.textContent = $_('ui.capture_photo');
			captureBtn.style.cssText = 'margin-top:20px;padding:10px 20px;font-size:16px;';
			captureBtn.onclick = () => {
				const canvas = document.createElement('canvas');
				canvas.width = video.videoWidth;
				canvas.height = video.videoHeight;
				const context = canvas.getContext('2d');
				if (!context) return;
				context.drawImage(video, 0, 0);
				setBackgroundImage(canvas.toDataURL(), canvas.width / canvas.height);
				stream.getTracks().forEach((track) => track.stop());
				document.body.removeChild(modal);
			};
			modal.appendChild(captureBtn);

			const cancelBtn = document.createElement('button');
			cancelBtn.textContent = $_('ui.cancel');
			cancelBtn.style.cssText = 'margin-top:10px;padding:10px 20px;';
			cancelBtn.onclick = () => {
				stream.getTracks().forEach((track) => track.stop());
				document.body.removeChild(modal);
			};
			modal.appendChild(cancelBtn);

			document.body.appendChild(modal);
		} catch (err) {
			alert(
				$_('ui.camera_access_failed') + ': ' + (err instanceof Error ? err.message : String(err))
			);
		}
	}
</script>

{#if typeof topo.image2D === 'string' && topo.image2D}
	<div class="panel p-2.5 mb-2 shadow-sm border border-black/15">
		<div class="flex items-center justify-between mb-2">
			<h4 class="text-ui-label text-near-black !m-0">{$_('ui.background_image')}</h4>
			<button
				class="text-rose-600 hover:text-rose-700 text-micro-data font-bold uppercase transition-none"
				onclick={removeImage}
			>
				<i class="fa-solid fa-trash-can mr-1"></i>
				{$_('ui.remove')}
			</button>
		</div>
		<div class="relative group">
			<img
				src={topo.image2D}
				alt={$_('editor.topo_background')}
				class="w-full rounded-sm border border-black/10"
			/>
			<div
				class="absolute inset-0 bg-black/40 opacity-0 group-hover:opacity-100 transition-none flex items-center justify-center pointer-events-none"
			>
				<span class="text-white text-micro-data font-bold uppercase"
					>{$_('ui.background_image')}</span
				>
			</div>
		</div>
		<div class="mt-2 space-y-2">
			<div class="space-y-1 rounded-sm border border-black/10 bg-warm-white px-2 py-1.5">
				<div class="flex items-center justify-between gap-2">
					<label for="background-opacity" class="text-micro-data font-semibold text-warm-gray-600">
						{$_('ui.photo_opacity')}
					</label>
					<div class="flex items-center gap-1.5">
						<span class="font-mono text-[10px] text-warm-gray-500">
							{Math.round((editorState.ui.backgroundOpacity ?? 1) * 100)}%
						</span>
						<button
							type="button"
							data-testid="background-visibility-toggle"
							onclick={() => editorState.toggleLayerVisible('background')}
							title={editorState.ui.layers.background.visible
								? $_('ui.hide_photo')
								: $_('ui.show_photo')}
							class={`rounded-sm border px-1.5 py-0.5 text-[10px] font-semibold transition-none ${
								editorState.ui.layers.background.visible
									? 'border-black/15 bg-white text-warm-gray-600 hover:text-near-black'
									: 'border-creator-blue/30 bg-creator-blue/10 text-creator-blue'
							}`}
						>
							<i
								class={`fa-solid ${editorState.ui.layers.background.visible ? 'fa-eye' : 'fa-eye-slash'} mr-1`}
							></i>
							{editorState.ui.layers.background.visible ? $_('ui.visible') : $_('ui.hidden')}
						</button>
					</div>
				</div>
				<input
					id="background-opacity"
					data-testid="background-opacity-slider"
					type="range"
					min="0"
					max="1"
					step="0.05"
					value={editorState.ui.backgroundOpacity ?? 1}
					oninput={(event) =>
						editorState.setBackgroundOpacity(Number(event.currentTarget.value))}
					class="w-full accent-creator-blue"
				/>
			</div>

			<div class="flex gap-1">
				<button
					type="button"
					class="btn-secondary flex-1 !px-2 !py-1.5 text-xs"
					disabled={rotating}
					onclick={() => handleQuickRotate(-90)}
					title={$_('ui.rotate_left')}
				>
					<i class="fa-solid fa-rotate-left mr-1 opacity-60"></i>-90°
				</button>
				<button
					type="button"
					class="btn-secondary flex-1 !px-2 !py-1.5 text-xs"
					disabled={rotating}
					onclick={() => handleQuickRotate(90)}
					title={$_('ui.rotate_right')}
				>
					<i class="fa-solid fa-rotate-right mr-1 opacity-60"></i>+90°
				</button>
				<button
					type="button"
					data-testid="open-photo-crop"
					class="btn-secondary flex-1 !px-2 !py-1.5 text-xs"
					disabled={rotating}
					onclick={() => (showCropModal = true)}
				>
					<i class="fa-solid fa-crop-simple mr-1 opacity-60"></i>{$_('ui.crop')}
				</button>
			</div>

			<div class="flex gap-1.5">
				<button class="btn-secondary flex-1" onclick={() => fileInput?.click()}>
					<i class="fa-solid fa-arrow-right-arrow-left mr-2 opacity-60"></i>{$_('ui.replace_image')}
				</button>
				<button
					type="button"
					data-testid="stitch-open"
					class="btn-secondary"
					onclick={() => {
						stitchInitialFiles = [];
						showStitchModal = true;
					}}
					aria-label={$_('stitch.open')}
					title={$_('stitch.open')}
				>
					<i class="fa-solid fa-panorama opacity-60"></i>
				</button>
				<button
					class="btn-secondary"
					onclick={() => (showUrlInput = !showUrlInput)}
					aria-label={$_('ui.load_url')}
				>
					<i class="fa-solid fa-link opacity-60"></i>
				</button>
				<button
					class="btn-secondary"
					onclick={handleCameraCapture}
					aria-label={$_('ui.camera')}
				>
					<i class="fa-solid fa-camera opacity-60"></i>
				</button>
			</div>
			<div class="flex items-center justify-between gap-2">
				<label for="background-fit" class="text-micro-data text-warm-gray-500"
					>{$_('ui.background_fit')}</label
				>
				<select
					id="background-fit"
					class="input-studio !w-auto !py-1 text-micro-data"
					value={topo.backgroundFit ?? 'contain'}
					onchange={(event) => {
						editorState.updateTopoField(
							'backgroundFit',
							event.currentTarget.value === 'cover' ? 'cover' : 'contain'
						);
					}}
				>
					<option value="contain">{$_('ui.fit_contain')}</option>
					<option value="cover">{$_('ui.fit_cover')}</option>
				</select>
			</div>
			{#if showUrlInput}
				<div class="flex flex-col gap-1.5 pt-1">
					<input
						type="text"
						bind:value={urlInput}
						placeholder={$_('ui.image_url_placeholder')}
						class="input-studio w-full"
					/>
					<button class="btn-primary w-full" onclick={handleUrlLoad}>{$_('ui.load')}</button>
				</div>
			{/if}
		</div>
	</div>
	{#if showCropModal}
		<PhotoCropModal
			imageSrc={topo.image2D}
			onApply={(dataUrl, aspectRatio) => {
				setBackgroundImage(dataUrl, aspectRatio);
				showCropModal = false;
			}}
			onClose={() => (showCropModal = false)}
		/>
	{/if}
{:else}
	<div class="panel p-2.5 mb-2 shadow-sm border border-black/15 bg-white">
		<h4 class="text-ui-label text-near-black mb-2.5">{$_('ui.load_background')}</h4>

		<div
			class="border border-dashed rounded-sm p-4 text-center transition-none {isDragging
				? 'border-creator-blue bg-creator-blue/5'
				: 'border-black/15 bg-black/5'}"
			ondrop={handleDrop}
			ondragover={handleDragOver}
			ondragleave={handleDragLeave}
			role="region"
			aria-label={$_('ui.drag_drop_image')}
		>
			<i class="fa-solid fa-image text-2xl text-warm-gray-300 mb-2"></i>
			<p class="text-micro-data text-warm-gray-500 mb-1">{$_('ui.drag_drop_image')}</p>
			<p class="text-[10px] text-warm-gray-400 mb-3">{$_('ui.paste_image_hint')}</p>

			<div class="flex flex-col gap-1.5">
				<button class="btn-secondary" onclick={() => fileInput?.click()}>
					<i class="fa-solid fa-folder-open mr-2 opacity-60"></i>{$_('ui.select_file')}
				</button>

				<button
					type="button"
					data-testid="stitch-open"
					class="btn-secondary"
					onclick={() => {
						stitchInitialFiles = [];
						showStitchModal = true;
					}}
				>
					<i class="fa-solid fa-panorama mr-2 opacity-60"></i>{$_('stitch.open')}
				</button>

				<button class="btn-secondary" onclick={() => (showUrlInput = !showUrlInput)}>
					<i class="fa-solid fa-link mr-2 opacity-60"></i>{$_('ui.load_url')}
				</button>

				<button class="btn-secondary" onclick={handleCameraCapture}>
					<i class="fa-solid fa-camera mr-2 opacity-60"></i>{$_('ui.camera')}
				</button>
			</div>

			{#if showUrlInput}
				<div class="mt-3 flex flex-col gap-1.5 pt-2 border-t border-black/10">
					<input
						type="text"
						bind:value={urlInput}
						placeholder={$_('ui.image_url_placeholder')}
						class="input-studio w-full"
					/>
					<button class="btn-primary w-full" onclick={handleUrlLoad}>
						{$_('ui.load')}
					</button>
				</div>
			{/if}
		</div>
	</div>
{/if}

<input type="file" bind:this={fileInput} onchange={handleFileSelect} accept="image/*" hidden />

<input
	type="file"
	bind:this={cameraInput}
	onchange={handleFileSelect}
	accept="image/*"
	capture="environment"
	hidden
/>

{#if showStitchModal}
	<PhotoStitchModal
		initialFiles={stitchInitialFiles}
		onApply={(dataUrl, aspectRatio) => {
			setBackgroundImage(dataUrl, aspectRatio);
			showStitchModal = false;
			stitchInitialFiles = [];
		}}
		onClose={() => {
			showStitchModal = false;
			stitchInitialFiles = [];
		}}
	/>
{/if}
