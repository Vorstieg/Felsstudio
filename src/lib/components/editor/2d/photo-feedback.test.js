// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { photoCandidates } from './photo-geometry.ts';
import {
	buildFeedbackItem,
	candidateToImageBbox,
	createPhotoFeedbackPayload,
	imageBboxToViewportRect
} from './photo-feedback.ts';

const viewport = { baseWidth: 1000, baseHeight: 500 };
const image = {
	width: 4000,
	height: 4000,
	detections: [
		{ class: 'anchor', confidence: 0.95, bbox: [900, 400, 1100, 600] },
		{ class: 'bolt', confidence: 0.6, bbox: [2900, 2400, 3100, 2600] }
	]
};

describe('photo-feedback', () => {
	it('maps untouched candidates back to their original image pixel bbox', () => {
		const [anchor, bolt] = photoCandidates(image, viewport, 'contain');
		expect(candidateToImageBbox(anchor, image, viewport, 'contain')).toEqual([900, 400, 1100, 600]);
		expect(candidateToImageBbox(bolt, image, viewport, 'contain')).toEqual([
			2900, 2400, 3100, 2600
		]);

		const item = buildFeedbackItem(anchor, 'accept', image, viewport, 'contain');
		expect(item).toEqual({
			outcome: 'accepted',
			originalClass: 'anchor',
			finalClass: 'belay',
			confidence: 0.95,
			originalBbox: [900, 400, 1100, 600],
			finalBbox: [900, 400, 1100, 600],
			moved: false,
			reclassified: false
		});
	});

	it('records moved and reclassified candidates as corrected with updated image pixels', () => {
		const [, bolt] = photoCandidates(image, viewport, 'contain');
		// Shift +0.05 in normalized viewport x → +0.05 * 1000 = +50 viewport px; in 4000x4000 contain (500x500 in 1000x500), 1 viewport px = 8 image px → +400 image px.
		bolt.x += 0.05;
		bolt.type = 'belay';

		const item = buildFeedbackItem(bolt, 'accept', image, viewport, 'contain');
		expect(item).toEqual({
			outcome: 'corrected',
			originalClass: 'bolt',
			finalClass: 'belay',
			confidence: 0.6,
			originalBbox: [2900, 2400, 3100, 2600],
			finalBbox: [3300, 2400, 3500, 2600],
			moved: true,
			reclassified: true
		});
	});

	it('records rejected candidates as hard negatives with null final values', () => {
		const [, bolt] = photoCandidates(image, viewport, 'contain');
		const item = buildFeedbackItem(bolt, 'reject', image, viewport, 'contain');
		expect(item).toEqual({
			outcome: 'rejected',
			originalClass: 'bolt',
			finalClass: null,
			confidence: 0.6,
			originalBbox: [2900, 2400, 3100, 2600],
			finalBbox: null,
			moved: false,
			reclassified: false
		});
	});

	it('returns null payload when no items were reviewed and wraps CC0-1.0 metadata otherwise', () => {
		const options = { confidence: 0.3, iou: 0.5, multiScale: false };
		expect(createPhotoFeedbackPayload(image, 'photo', options, [])).toBeNull();

		const [anchor] = photoCandidates(image, viewport, 'contain');
		const item = buildFeedbackItem(anchor, 'accept', image, viewport, 'contain');
		const payload = createPhotoFeedbackPayload(image, 'photo', options, [item]);
		expect(payload).toEqual({
			version: 1,
			license: 'CC0-1.0',
			imageWidth: 4000,
			imageHeight: 4000,
			sourceKind: 'photo',
			detectionOptions: options,
			items: [item]
		});
	});

	it('maps image pixel bboxes back to viewport coordinates for human crop review previews', () => {
		const rect = imageBboxToViewportRect([900, 400, 1100, 600], image, viewport, 'contain');
		expect(rect).toEqual({
			x: 362.5,
			y: 50,
			width: 25,
			height: 25,
			cx: 375,
			cy: 62.5
		});
	});
});
