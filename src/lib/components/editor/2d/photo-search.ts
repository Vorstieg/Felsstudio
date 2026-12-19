import { detectPhoto, type PhotoResult } from '$lib/api/processing.ts';
import { gapCrop, type Gap } from './photo-gaps.ts';

export async function searchGap(
	source: string,
	gap: Gap,
	viewport: Parameters<typeof gapCrop>[2],
	fit: Parameters<typeof gapCrop>[3],
	signal: AbortSignal,
	progress: Parameters<typeof detectPhoto>[3]
): Promise<PhotoResult> {
	const response = await fetch(source, { signal });
	if (!response.ok) throw new Error('Photo unavailable');
	// Decode the original once, in the same upright orientation as the worker.
	const image = await createImageBitmap(await response.blob(), { imageOrientation: 'from-image' });
	const { width, height } = image;
	const canvas = document.createElement('canvas');
	let crop: ReturnType<typeof gapCrop>;
	try {
		signal.throwIfAborted();
		crop = gapCrop(gap, image, viewport, fit);
		canvas.width = crop.width;
		canvas.height = crop.height;
		const ctx = canvas.getContext('2d');
		if (!ctx) throw new Error('Canvas unavailable');
		ctx.drawImage(image, -crop.x, -crop.y);
	} finally {
		image.close();
	}
	const blob = await new Promise<Blob>((resolve, reject) =>
		canvas.toBlob(
			(data) => (data ? resolve(data) : reject(new Error('Cannot encode crop'))),
			'image/png'
		)
	);
	signal.throwIfAborted();
	const result = await detectPhoto(
		blob,
		{ confidence: 0.1, iou: 0.5, multiScale: true },
		signal,
		progress
	);
	if (result.width !== crop.width || result.height !== crop.height)
		throw new Error('Unexpected search size');
	return {
		width,
		height,
		detections: result.detections.map((hit) => {
			const [x, y, r, b] = hit.bbox;
			return { ...hit, bbox: [x + crop.x, y + crop.y, r + crop.x, b + crop.y] };
		})
	};
}
