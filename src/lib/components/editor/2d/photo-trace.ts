import type { Point2D } from '@vorstieg/fels-types/types';
import { findBrushImageEdge } from '$lib/assets/js/brush-edge-assist.ts';
import { simplifyPoints } from '$lib/assets/js/outline-geometry.ts';
import { loadImageElement } from './background-image-utils.ts';

export async function readTraceImage(source: string) {
	const image = await loadImageElement(source);
	const scale = Math.min(1, 2048 / Math.max(image.naturalWidth, image.naturalHeight));
	const canvas = document.createElement('canvas');
	canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
	canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
	const context = canvas.getContext('2d');
	if (!context) throw new Error('Canvas unavailable');
	context.drawImage(image, 0, 0, canvas.width, canvas.height);
	return {
		width: image.naturalWidth,
		height: image.naturalHeight,
		pixels: context.getImageData(0, 0, canvas.width, canvas.height)
	};
}

export function traceSpan(
	pixels: ImageData,
	start: Point2D,
	end: Point2D,
	canvasSize: { baseWidth: number; baseHeight: number },
	imagePlacement: { x: number; y: number; width: number; height: number },
	radius: number,
	zoom: number
) {
	const scale = (pixels.width / imagePlacement.width + pixels.height / imagePlacement.height) / 2;
	// Bound the search to 33 candidates per layer, including the guide itself.
	const search = Math.max(1, (radius * scale) / zoom);
	const step = search / Math.min(16, Math.floor(search));
	const edge = findBrushImageEdge(pixels, [start, end], {
		canvasSize,
		imagePlacement,
		brushRadiusPx: search / scale,
		candidateSpacingPx: step,
		sampleSpacingPx: Math.max(3, step * 2),
		pinEndpoints: true,
		minimumConfidence: 0.115,
		// A straight span already samples a strip perpendicular to the guide.
		maskContains: ([x, y]) => x >= 0 && x <= 1 && y >= 0 && y <= 1
	});
	if (!edge) return null;
	edge.points[0] = start;
	edge.points[edge.points.length - 1] = end;
	return simplifyPoints(edge.points, 1.8 / zoom, canvasSize);
}
