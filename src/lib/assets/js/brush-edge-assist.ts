/**
 * Image-edge assistance for the paint-area outline tool.
 *
 * This deliberately does not look at the whole photograph.  It only samples
 * candidate pixels which are inside the painted brush mask, and follows the
 * direction of the user's stroke.  It is therefore an assist for a deliberate
 * brush gesture, not automatic rock segmentation.
 */

import type { Point2D } from '@vorstieg/fels-types/types';
import type { BrushCanvasSize } from './brush-outline-geometry.ts';

type Metrics = { width: number; height: number };
type ImagePlacement = Metrics & PointCoordinates;
type PointCoordinates = { x: number; y: number };
type PixelData = Metrics & { data: ArrayLike<number> };
type MaskPredicate = (point: Point2D) => boolean;
type Candidate = { point: Point2D; offset: number; score: number; total: number; previous: number };
type BrushEdgeOptions = {
	canvasSize?: BrushCanvasSize;
	brushRadiusPx?: number;
	imagePlacement?: ImagePlacement;
	maskContains?: MaskPredicate;
	sampleSpacingPx?: number;
	candidateSpacingPx?: number;
	minimumConfidence?: number;
	pinEndpoints?: boolean;
};

const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), max);
const distance = (a: Point2D, b: Point2D) => Math.hypot(a[0] - b[0], a[1] - b[1]);

function canvasMetrics(canvasSize: BrushCanvasSize = {}): Metrics {
	return {
		width: Math.max(Number(canvasSize.baseWidth) || 1, 1),
		height: Math.max(Number(canvasSize.baseHeight) || 1, 1)
	};
}

function imagePlacementMetrics(canvas: Metrics, placement?: ImagePlacement): ImagePlacement {
	if (!placement) {
		return { x: 0, y: 0, width: canvas.width, height: canvas.height };
	}
	const width = Number(placement.width);
	const height = Number(placement.height);
	return {
		x: Number(placement.x) || 0,
		y: Number(placement.y) || 0,
		width: width > 0 ? width : canvas.width,
		height: height > 0 ? height : canvas.height
	};
}

function cleanStroke(
	strokePoints: Point2D[],
	canvasSize: BrushCanvasSize,
	minimumDistance = 0.5
): Point2D[] {
	const { width, height } = canvasMetrics(canvasSize);
	const result: Point2D[] = [];
	for (const point of strokePoints ?? []) {
		if (!Array.isArray(point) || !Number.isFinite(point[0]) || !Number.isFinite(point[1])) continue;
		const pixel: Point2D = [point[0] * width, point[1] * height];
		if (!result.length || distance(pixel, result.at(-1)!) >= minimumDistance) result.push(pixel);
	}
	return result;
}

function interpolateStroke(stroke: Point2D[], spacing: number): Point2D[] {
	if (stroke.length < 2) return stroke;
	const result = [stroke[0]];
	for (let index = 1; index < stroke.length; index++) {
		const start = stroke[index - 1];
		const end = stroke[index];
		const steps = Math.max(1, Math.ceil(distance(start, end) / spacing));
		for (let step = 1; step <= steps; step++) {
			const ratio = step / steps;
			result.push([start[0] + (end[0] - start[0]) * ratio, start[1] + (end[1] - start[1]) * ratio]);
		}
	}
	return result;
}

/** Creates a predicate for the union of the round dabs painted by a stroke. */
export function createBrushMaskPredicate(
	strokePoints: Point2D[],
	{
		brushRadiusPx = 18,
		canvasSize = {}
	}: Pick<BrushEdgeOptions, 'brushRadiusPx' | 'canvasSize'> = {}
): MaskPredicate {
	const radius = Math.max(Number(brushRadiusPx) || 0, 0);
	const stroke = interpolateStroke(cleanStroke(strokePoints, canvasSize), Math.max(radius / 2, 1));
	return (normalizedPoint: Point2D) => {
		if (!Array.isArray(normalizedPoint) || !stroke.length || radius <= 0) return false;
		const { width, height } = canvasMetrics(canvasSize);
		const pixel: Point2D = [normalizedPoint[0] * width, normalizedPoint[1] * height];
		return stroke.some((center) => distance(pixel, center) <= radius);
	};
}

function pixelLuma(imageData: PixelData, x: number, y: number): number {
	const safeX = clamp(Math.round(x), 0, imageData.width - 1);
	const safeY = clamp(Math.round(y), 0, imageData.height - 1);
	const offset = (safeY * imageData.width + safeX) * 4;
	const data = imageData.data;
	return (data[offset] * 0.2126 + data[offset + 1] * 0.7152 + data[offset + 2] * 0.0722) / 255;
}

function sobel(imageData: PixelData, x: number, y: number) {
	const topLeft = pixelLuma(imageData, x - 1, y - 1);
	const top = pixelLuma(imageData, x, y - 1);
	const topRight = pixelLuma(imageData, x + 1, y - 1);
	const left = pixelLuma(imageData, x - 1, y);
	const right = pixelLuma(imageData, x + 1, y);
	const bottomLeft = pixelLuma(imageData, x - 1, y + 1);
	const bottom = pixelLuma(imageData, x, y + 1);
	const bottomRight = pixelLuma(imageData, x + 1, y + 1);
	return {
		x: -topLeft + topRight - 2 * left + 2 * right - bottomLeft + bottomRight,
		y: -topLeft - 2 * top - topRight + bottomLeft + 2 * bottom + bottomRight
	};
}

function pointInImageMask(
	point: Point2D,
	imageData: PixelData,
	contains: MaskPredicate,
	toMaskPoint: (point: Point2D) => Point2D
): boolean {
	if (
		point[0] < 1 ||
		point[1] < 1 ||
		point[0] >= imageData.width - 1 ||
		point[1] >= imageData.height - 1
	)
		return false;
	return !contains || contains(toMaskPoint(point));
}

function candidatesAt(
	anchor: Point2D,
	tangent: Point2D,
	radius: number,
	step: number,
	imageData: PixelData,
	contains: MaskPredicate,
	toMaskPoint: (point: Point2D) => Point2D
): Candidate[] {
	const normal: Point2D = [-tangent[1], tangent[0]];
	const candidates: Candidate[] = [];
	for (let offset = -radius; offset <= radius + 0.01; offset += step) {
		const point: Point2D = [anchor[0] + normal[0] * offset, anchor[1] + normal[1] * offset];
		if (!pointInImageMask(point, imageData, contains, toMaskPoint)) continue;
		const gradient = sobel(imageData, point[0], point[1]);
		const magnitude = Math.hypot(gradient.x, gradient.y);
		// A photographed boundary has a gradient perpendicular to its line. This
		// reduces attraction to cracks which run along the painted stroke.
		const directional =
			magnitude > 1e-6
				? Math.abs((gradient.x * normal[0] + gradient.y * normal[1]) / magnitude)
				: 0;
		candidates.push({
			point,
			offset,
			score: Math.min(magnitude / 2.5, 1) * (0.35 + 0.65 * directional),
			total: 0,
			previous: -1
		});
	}
	return candidates;
}

/**
 * Finds an edge-aligned open path inside a painted brush mask.
 *
 * `maskContains` receives normalized coordinates.  When omitted, the mask is
 * reconstructed from the round brush dabs. The returned points are normalized
 * to the image and intentionally remain open; callers decide whether to turn
 * the tracked centreline into an outline or retain their mask outline.
 */
export function findBrushImageEdge(
	imageData: PixelData,
	strokePoints: Point2D[],
	{
		canvasSize = {},
		brushRadiusPx = 18,
		// The photograph can be letterboxed or cropped inside the stable topo
		// canvas. This is its rendered rectangle in canvas pixels.
		imagePlacement,
		maskContains,
		sampleSpacingPx = 5,
		candidateSpacingPx = 2,
		pinEndpoints = false,
		minimumConfidence = 0.32
	}: BrushEdgeOptions = {}
): { points: Point2D[]; confidence: number } | null {
	if (!imageData?.data || !Number.isFinite(imageData.width) || !Number.isFinite(imageData.height))
		return null;
	const canvas = canvasMetrics(canvasSize);
	const placement = imagePlacementMetrics(canvas, imagePlacement);
	const stroke = cleanStroke(strokePoints, canvasSize);
	if (stroke.length < 2) return null;
	const scaleX = imageData.width / placement.width;
	const scaleY = imageData.height / placement.height;
	const imageStroke = interpolateStroke(
		stroke.map(([x, y]): Point2D => [(x - placement.x) * scaleX, (y - placement.y) * scaleY]),
		Math.max(sampleSpacingPx, 2)
	);
	if (imageStroke.length < 2) return null;
	const radius = Math.max((brushRadiusPx * (scaleX + scaleY)) / 2, candidateSpacingPx);
	const contains =
		maskContains ?? createBrushMaskPredicate(strokePoints, { brushRadiusPx, canvasSize });
	const toMaskPoint = ([x, y]: Point2D): Point2D => [
		((x / imageData.width) * placement.width + placement.x) / canvas.width,
		((y / imageData.height) * placement.height + placement.y) / canvas.height
	];
	const layers = imageStroke.map((anchor, index) => {
		// Manual control points must remain exact when joining successive spans.
		if (pinEndpoints && (index === 0 || index === imageStroke.length - 1))
			return [{ point: anchor, offset: 0, score: 0, total: 0, previous: -1 }];
		const before = imageStroke[Math.max(0, index - 1)];
		const after = imageStroke[Math.min(imageStroke.length - 1, index + 1)];
		const length = Math.max(distance(before, after), 1e-6);
		const layer = candidatesAt(
			anchor,
			[(after[0] - before[0]) / length, (after[1] - before[1]) / length],
			radius,
			Math.max(candidateSpacingPx, 1),
			imageData,
			contains,
			toMaskPoint
		);
		if (pinEndpoints) {
			// Prefer evidence close to the guide when multiple edges compete.
			for (const c of layer) c.score -= 0.12 * (c.offset / radius) ** 2;
		}
		return layer;
	});
	if (layers.some((layer) => !layer.length)) return null;

	// Viterbi-style dynamic programming rewards a strong edge but penalizes
	// jumps, yielding one continuous path instead of noisy independent snaps.
	layers[0].forEach((candidate) => {
		candidate.total = candidate.score;
		candidate.previous = -1;
	});
	for (let layerIndex = 1; layerIndex < layers.length; layerIndex++) {
		const previous = layers[layerIndex - 1];
		for (const candidate of layers[layerIndex]) {
			let best = -Infinity;
			let bestIndex = -1;
			for (let index = 0; index < previous.length; index++) {
				const prior = previous[index];
				const shift = Math.abs(candidate.offset - prior.offset);
				const penalty = pinEndpoints
					? (0.24 * shift) / sampleSpacingPx + 0.1 * (shift / sampleSpacingPx) ** 2
					: Math.min(shift / Math.max(radius, 1), 1) * 0.55;
				if (prior.total - penalty > best) {
					best = prior.total - penalty;
					bestIndex = index;
				}
			}
			candidate.total = candidate.score + best;
			candidate.previous = bestIndex;
		}
	}
	let index = layers
		.at(-1)!
		.reduce(
			(best, candidate, candidateIndex, layer) =>
				candidate.total > layer[best].total ? candidateIndex : best,
			0
		);
	const path: Point2D[] = [];
	const scores: number[] = [];
	for (let layerIndex = layers.length - 1; layerIndex >= 0; layerIndex--) {
		const candidate = layers[layerIndex][index];
		path.push(toMaskPoint(candidate.point));
		scores.push(candidate.score);
		index = candidate.previous;
	}
	path.reverse();
	const confidence = scores.reduce((sum, score) => sum + score, 0) / scores.length;
	return confidence >= minimumConfidence ? { points: path, confidence } : null;
}
