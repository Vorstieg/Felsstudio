import type { Topo2DEditorDocument } from '$lib/state/topo-2d-editor-initial-state.ts';
import type { createTopo2DEditorState } from '$lib/state/topo-2d-editor-state.svelte.ts';

type Editor = ReturnType<typeof createTopo2DEditorState>;

export function applyBackgroundImageToEditor(
	editorState: Editor,
	imageData: string,
	imageAspectRatio: number,
	{
		hasEstablishedCanvas = false,
		updateCanvasAspectRatio = false,
		commitLabel = 'Update background image'
	}: {
		hasEstablishedCanvas?: boolean;
		updateCanvasAspectRatio?: boolean;
		commitLabel?: string;
	} = {}
): void {
	const update = (document: Topo2DEditorDocument) => {
		const hasCanvasAspectRatio =
			typeof editorState.ui.canvasAspectRatio === 'number' &&
			Number.isFinite(editorState.ui.canvasAspectRatio) &&
			editorState.ui.canvasAspectRatio > 0;
		const hasBackground = Boolean(document.image2D);
		const hasAnnotations = [
			document.routes,
			document.outlines,
			document.fixPoints,
			document.textLabels
		].some((items) => Array.isArray(items) && items.length > 0);

		if (
			updateCanvasAspectRatio ||
			(!hasBackground && !hasAnnotations && !hasEstablishedCanvas) ||
			!hasCanvasAspectRatio
		) {
			editorState.ui.canvasAspectRatio = imageAspectRatio;
		}

		document.imageAspectRatio = imageAspectRatio;
		if (!document.backgroundFit) document.backgroundFit = 'contain';
		document.image2D = imageData;
		return true;
	};
	editorState.commit(commitLabel, update);
}

export function loadImageFileAsDataUrl(
	file: File
): Promise<{ dataUrl: string; aspectRatio: number; width: number; height: number }> {
	return new Promise((resolve, reject) => {
		if (!file.type.startsWith('image/')) {
			reject(new Error('Not an image file'));
			return;
		}
		const reader = new FileReader();
		reader.onerror = () => reject(new Error('Failed to read image file'));
		reader.onload = () => {
			if (typeof reader.result !== 'string') {
				reject(new Error('Invalid image data'));
				return;
			}
			const dataUrl = reader.result;
			const img = new Image();
			img.onerror = () => reject(new Error('Failed to decode image'));
			img.onload = () => {
				resolve({
					dataUrl,
					aspectRatio: img.width / img.height,
					width: img.width,
					height: img.height
				});
			};
			img.src = dataUrl;
		};
		reader.readAsDataURL(file);
	});
}

export function loadImageElement(src: string): Promise<HTMLImageElement> {
	return new Promise((resolve, reject) => {
		const img = new Image();
		if (!src.startsWith('data:') && !src.startsWith('blob:')) {
			img.crossOrigin = 'anonymous';
		}
		img.onerror = () => reject(new Error('Failed to load image'));
		img.onload = () => resolve(img);
		img.src = src;
	});
}

/** Rotates an image data URL / URL by a multiple of 90 degrees (clockwise when positive). */
export async function rotateImage90(
	src: string,
	degrees: 90 | -90 | 180
): Promise<{ dataUrl: string; aspectRatio: number }> {
	const img = await loadImageElement(src);
	const swap = Math.abs(degrees) === 90;
	const canvas = document.createElement('canvas');
	canvas.width = swap ? img.height : img.width;
	canvas.height = swap ? img.width : img.height;
	const ctx = canvas.getContext('2d');
	if (!ctx) throw new Error('Canvas 2D context unavailable');
	ctx.translate(canvas.width / 2, canvas.height / 2);
	ctx.rotate((degrees * Math.PI) / 180);
	ctx.drawImage(img, -img.width / 2, -img.height / 2);
	return {
		dataUrl: canvas.toDataURL('image/jpeg', 0.92),
		aspectRatio: canvas.width / canvas.height
	};
}

export type NormalizedCropRect = { x: number; y: number; width: number; height: number };

/** Crops an image using normalized [0..1] coordinates and optional rotation degrees. */
export async function cropImageNormalized(
	src: string,
	crop: NormalizedCropRect,
	straightenDeg = 0
): Promise<{ dataUrl: string; aspectRatio: number }> {
	const img = await loadImageElement(src);
	const sx = Math.max(0, Math.min(1, crop.x)) * img.width;
	const sy = Math.max(0, Math.min(1, crop.y)) * img.height;
	const sw = Math.max(0.05, Math.min(1 - crop.x, crop.width)) * img.width;
	const sh = Math.max(0.05, Math.min(1 - crop.y, crop.height)) * img.height;

	const canvas = document.createElement('canvas');
	canvas.width = Math.max(1, Math.round(sw));
	canvas.height = Math.max(1, Math.round(sh));
	const ctx = canvas.getContext('2d');
	if (!ctx) throw new Error('Canvas 2D context unavailable');

	if (straightenDeg !== 0) {
		ctx.fillStyle = '#ffffff';
		ctx.fillRect(0, 0, canvas.width, canvas.height);
		ctx.translate(canvas.width / 2, canvas.height / 2);
		ctx.rotate((straightenDeg * Math.PI) / 180);
		ctx.drawImage(
			img,
			sx,
			sy,
			sw,
			sh,
			-canvas.width / 2,
			-canvas.height / 2,
			canvas.width,
			canvas.height
		);
	} else {
		ctx.drawImage(img, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
	}

	return {
		dataUrl: canvas.toDataURL('image/jpeg', 0.92),
		aspectRatio: canvas.width / canvas.height
	};
}
