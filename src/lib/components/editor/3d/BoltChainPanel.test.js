import { fireEvent, render } from '@testing-library/svelte';
import { tick } from 'svelte';
import { expect, it, vi } from 'vitest';
import { createTopo2DEditorState } from '$lib/state/topo-2d-editor-state.svelte.ts';
import BoltChainPanel from './BoltChainPanel.svelte';

function setup() {
	const editor = createTopo2DEditorState();
	editor.ui.modelRotation = [-Math.PI / 2, 0, 0];
	editor.ui.modelOffset = [100, 50, 0];
	editor.clustering.clusters = ['bolt', 'bolt', 'anchor'].map((type, i) => ({
		id: String(i),
		class: type,
		anchor: [1, 2, i],
		members: [],
		conf: 90
	}));
	const onPreview = vi.fn();
	const view = render(BoltChainPanel, { props: { editor, onPreview } });
	return { editor, view, onPreview };
}

it('previews Z-up detections in local coordinates and adds only on confirmation', async () => {
	const { editor, view, onPreview } = setup();
	await fireEvent.click(view.getByText('Route suggestions'));
	await fireEvent.click(view.getByText('Preview 1'));
	const points = [
		[1, 2, 0],
		[1, 2, 1],
		[1, 2, 2]
	];
	expect(onPreview).toHaveBeenLastCalledWith(points);
	expect(editor.topo.routes).toHaveLength(0);
	expect(editor.topo.fixPoints).toHaveLength(0);
	await fireEvent.click(view.getByText('Add route to draft'));
	expect(editor.topo.routes[0].points3D).toEqual(points);
	expect(onPreview).toHaveBeenLastCalledWith([]);
	expect(view.queryByText('Preview 1')).toBeNull();
	editor.undo();
	await tick();
	expect(view.getByText('Preview 1')).toBeVisible();
	expect(view.queryByText('Add route to draft')).toBeNull();
});

it('cancels the preview on reclustering even when cluster IDs are reused', async () => {
	const { editor, view, onPreview } = setup();
	await fireEvent.click(view.getByText('Route suggestions'));
	await fireEvent.click(view.getByText('Preview 1'));
	editor.clustering.clusters = editor.clustering.clusters.map((c) => ({
		...c,
		anchor: [2, 2, c.anchor[2]]
	}));
	await tick();
	expect(onPreview).toHaveBeenLastCalledWith([]);
	expect(view.queryByText('Add route to draft')).toBeNull();
	await fireEvent.click(view.getByText('Preview 1'));
	view.unmount();
	expect(onPreview).toHaveBeenLastCalledWith([]);
});
