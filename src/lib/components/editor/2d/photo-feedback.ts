import type {
	PhotoFeedbackItem,
	PhotoFeedbackOutcome,
	PhotoFeedbackPayload
} from '$lib/api/processing.ts';
import { photoPlacement, type Candidate } from './photo-geometry.ts';

export type { PhotoFeedbackItem, PhotoFeedbackOutcome, PhotoFeedbackPayload };

type Size = { width: number; height: number };
type Viewport = { baseWidth: number; baseHeight: number };
type Fit = 'cover' | 'contain';

const MOVE_THRESHOLD_PX = 2;

function clamp(value: number, min: number, max: number) {
	return Math.max(min, Math.min(max, value));
}

function round1(value: number) {
	return Math.round(value * 10) / 10;
}

export function candidateToImageBbox(
	candidate: Candidate,
	image: Size,
	viewport: Viewport,
	fit?: Fit
): [number, number, number, number] {
	const rect = photoPlacement(image, viewport, fit);
	const sx = rect.width / image.width / viewport.baseWidth;
	const sy = rect.height / image.height / viewport.baseHeight;
	const cx = (candidate.x - rect.x / viewport.baseWidth) / sx;
	const cy = (candidate.y - rect.y / viewport.baseHeight) / sy;
	const bw = candidate.rawBbox ? candidate.rawBbox[2] - candidate.rawBbox[0] : candidate.width / sx;
	const bh = candidate.rawBbox
		? candidate.rawBbox[3] - candidate.rawBbox[1]
		: candidate.height / sy;
	const x1 = clamp(cx - bw / 2, 0, image.width);
	const y1 = clamp(cy - bh / 2, 0, image.height);
	const x2 = clamp(cx + bw / 2, 0, image.width);
	const y2 = clamp(cy + bh / 2, 0, image.height);
	return [round1(x1), round1(y1), round1(x2), round1(y2)];
}

export function buildFeedbackItem(
	candidate: Candidate,
	decision: 'accept' | 'reject',
	image: Size,
	viewport: Viewport,
	fit?: Fit
): PhotoFeedbackItem {
	const originalBbox: [number, number, number, number] = candidate.rawBbox
		? [...candidate.rawBbox]
		: candidateToImageBbox(
				{
					...candidate,
					x: candidate.initialX ?? candidate.x,
					y: candidate.initialY ?? candidate.y
				},
				image,
				viewport,
				fit
			);
	const originalClass = candidate.rawClass ?? candidate.initialType ?? candidate.type;

	if (decision === 'reject') {
		return {
			outcome: 'rejected',
			originalClass,
			finalClass: null,
			confidence: candidate.confidence,
			originalBbox,
			finalBbox: null,
			moved: false,
			reclassified: false
		};
	}

	const currentBbox = candidateToImageBbox(candidate, image, viewport, fit);
	const origCx = (originalBbox[0] + originalBbox[2]) / 2;
	const origCy = (originalBbox[1] + originalBbox[3]) / 2;
	const curCx = (currentBbox[0] + currentBbox[2]) / 2;
	const curCy = (currentBbox[1] + currentBbox[3]) / 2;
	const moved = Math.hypot(curCx - origCx, curCy - origCy) >= MOVE_THRESHOLD_PX;
	const initialMappedType = candidate.initialType ?? (originalClass === 'bolt' ? 'bolt' : 'belay');
	const reclassified = candidate.type !== initialMappedType;

	return {
		outcome: moved || reclassified ? 'corrected' : 'accepted',
		originalClass,
		finalClass: candidate.type,
		confidence: candidate.confidence,
		originalBbox,
		finalBbox: moved ? currentBbox : originalBbox,
		moved,
		reclassified
	};
}

export function imageBboxToViewportRect(
	bbox: [number, number, number, number],
	image: Size,
	viewport: Viewport,
	fit?: Fit
) {
	const rect = photoPlacement(image, viewport, fit);
	const sx = rect.width / image.width;
	const sy = rect.height / image.height;
	const x = rect.x + bbox[0] * sx;
	const y = rect.y + bbox[1] * sy;
	const width = (bbox[2] - bbox[0]) * sx;
	const height = (bbox[3] - bbox[1]) * sy;
	return { x, y, width, height, cx: x + width / 2, cy: y + height / 2 };
}

export function createPhotoFeedbackPayload(
	image: Size,
	sourceKind: 'photo' | 'gap',
	detectionOptions: { confidence: number; iou: number; multiScale: boolean },
	items: PhotoFeedbackItem[]
): PhotoFeedbackPayload | null {
	if (!items.length) return null;
	return {
		version: 1,
		license: 'CC0-1.0',
		imageWidth: image.width,
		imageHeight: image.height,
		sourceKind,
		detectionOptions,
		items
	};
}
