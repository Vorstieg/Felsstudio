import type { FixPoint } from '@vorstieg/fels-types/types';
import { generateSymbolId } from '$lib/assets/js/id-utils.ts';
import type { PhotoResult } from '$lib/api/processing.ts';

type Viewport = { baseWidth: number; baseHeight: number };
type Size = { width: number; height: number };
type Fit = 'cover' | 'contain';

// Match the renderer's xMidYMid meet/slice, including after a background replacement.
export function photoPlacement(image: Size, viewport: Viewport, fit?: Fit) {
	const { baseWidth, baseHeight } = viewport;
	const scale = (fit === 'cover' ? Math.max : Math.min)(
		baseWidth / image.width,
		baseHeight / image.height
	);
	const width = image.width * scale;
	const height = image.height * scale;
	return { x: (baseWidth - width) / 2, y: (baseHeight - height) / 2, width, height };
}

export type Candidate = {
	id: number;
	x: number;
	y: number;
	width: number;
	height: number;
	type: 'bolt' | 'belay';
	confidence: number;
	rawClass?: 'bolt' | 'anchor' | 'belay';
	rawBbox?: [number, number, number, number];
	initialX?: number;
	initialY?: number;
	initialType?: 'bolt' | 'belay';
};

export function photoCandidates(result: PhotoResult, viewport: Viewport, fit?: Fit): Candidate[] {
	const { width, height, detections } = result;
	if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0)
		throw new Error('Invalid image size');
	const rect = photoPlacement(result, viewport, fit);
	const sx = rect.width / width / viewport.baseWidth;
	const sy = rect.height / height / viewport.baseHeight;
	return detections.flatMap(({ bbox: [x1, y1, x2, y2], class: label, confidence }, id) => {
		if (
			![x1, y1, x2, y2, confidence].every(Number.isFinite) ||
			x2 <= x1 ||
			y2 <= y1 ||
			x1 < 0 ||
			y1 < 0 ||
			x2 > width ||
			y2 > height ||
			confidence < 0 ||
			confidence > 1 ||
			!['bolt', 'anchor', 'belay'].includes(label)
		)
			return [];
		const x = rect.x / viewport.baseWidth + ((x1 + x2) * sx) / 2;
		const y = rect.y / viewport.baseHeight + ((y1 + y2) * sy) / 2;
		if (x < 0 || x > 1 || y < 0 || y > 1) return [];
		const mappedType: 'bolt' | 'belay' = label === 'bolt' ? 'bolt' : 'belay';
		return [
			{
				id,
				x,
				y,
				width: (x2 - x1) * sx,
				height: (y2 - y1) * sy,
				type: mappedType,
				confidence,
				rawClass: label,
				rawBbox: [x1, y1, x2, y2],
				initialX: x,
				initialY: y,
				initialType: mappedType
			}
		];
	});
}

export function duplicateFixpoint(candidate: Candidate, fixPoints: FixPoint[]) {
	return fixPoints.some(
		({ position2D: p, type }) =>
			p &&
			['bolt', 'belay', 'anchor', 'abseil', 'abseil-left', 'abseil-right'].includes(type) &&
			Math.abs(candidate.x - p[0]) < candidate.width / 3 &&
			Math.abs(candidate.y - p[1]) < candidate.height / 3
	);
}

export function addPhotoFixpoints(fixPoints: FixPoint[], candidates: Candidate[]) {
	const before = fixPoints.length;
	for (const item of candidates) {
		if (duplicateFixpoint(item, fixPoints)) continue;
		fixPoints.push({
			id: generateSymbolId(),
			type: item.type,
			position2D: [item.x, item.y],
			rotation2D: 0,
			scale2D: item.type === 'bolt' ? 0.5 : 1,
			scaleX2D: 1,
			scaleY2D: 1
		});
	}
	return fixPoints.length > before;
}

export function newCandidates(items: Candidate[], fixPoints: FixPoint[]) {
	const pending: Candidate[] = [];
	for (const item of [...items].sort((a, b) => b.confidence - a.confidence)) {
		if (
			duplicateFixpoint(item, fixPoints) ||
			pending.some(
				(other) =>
					Math.abs(other.x - item.x) < Math.max(item.width, other.width) / 3 &&
					Math.abs(other.y - item.y) < Math.max(item.height, other.height) / 3
			)
		)
			continue;
		pending.push(item);
	}
	return pending;
}
