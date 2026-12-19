// @vitest-environment node
import { expect, it } from 'vitest';
import { createTopo2DEditorState } from '$lib/state/topo-2d-editor-state.svelte.ts';
import { photoCandidates, addPhotoFixpoints } from './photo-geometry.ts';
const viewport = { baseWidth: 1000, baseHeight: 500 };
const image = {
	width: 4000,
	height: 4000,
	detections: [
		{ class: 'anchor', confidence: 0.95, bbox: [900, 400, 1100, 600] },
		{ class: 'bolt', confidence: 0.6, bbox: [2900, 2400, 3100, 2600] }
	]
};

it('places detections in the centered image when letterboxed', () => {
	expect(photoCandidates(image, viewport, 'contain')).toMatchObject([
		{ type: 'belay', x: 0.375, y: 0.125, width: 0.025, height: 0.05 },
		{ type: 'bolt', x: 0.625, y: 0.625, width: 0.025, height: 0.05 }
	]);
});
it('excludes centers cropped by cover fit and invalid boxes', () => {
	const detections = [
		...image.detections,
		{ class: 'bolt', confidence: 0.9, bbox: [200, 1500, 100, 1700] }
	];
	expect(photoCandidates({ ...image, detections }, viewport, 'cover')).toMatchObject([
		{ type: 'bolt', x: 0.75, y: 0.75, width: 0.05, height: 0.1 }
	]);
});
it('adds corrected symbols without duplicates or detector fields in one undoable edit', () => {
	const editor = createTopo2DEditorState();
	const candidates = photoCandidates(image, viewport);
	candidates[1].x = 0.7;
	editor.commit('accept', (doc) =>
		addPhotoFixpoints(doc.fixPoints, [...candidates, ...candidates])
	);
	expect(editor.topo.fixPoints).toMatchObject([
		{ type: 'belay', position2D: [0.375, 0.125] },
		{ type: 'bolt', position2D: [0.7, 0.625] }
	]);
	expect(editor.topo.fixPoints[1]).not.toHaveProperty('confidence');
	expect(editor.undo()).toBe(true);
	expect(editor.topo.fixPoints).toHaveLength(0);
	expect(editor.redo()).toBe(true);
	expect(editor.topo.fixPoints).toHaveLength(2);
});
