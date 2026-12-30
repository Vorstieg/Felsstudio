import { fireEvent, render } from '@testing-library/svelte';
import { tick } from 'svelte';
import { expect, it, vi } from 'vitest';
import ClusteringPanel from '../ClusteringPanel.svelte';
import { getClusteringParams } from '$lib/assets/js/clustering.ts';
import {
	createTopo2DEditorState,
	TOPO_2D_EDITOR_STATE
} from '$lib/state/topo-2d-editor-state.svelte.ts';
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

function setupWithHits(views) {
	const session = setup();
	const { editor } = session;
	editor.clustering.rawHits = ['bolt', 'bolt', 'anchor'].flatMap((type, z) =>
		Array.from({ length: views }, (_, x) => ({
			class: type,
			pos: [1, 2, z],
			cam_pos: [x, -2, z],
			img: 'photo-' + x,
			conf: 0.85,
			normal_dot: 0.95,
			edge_dist: 0.1,
			cam_dist: 5,
			crop: ''
		}))
	);
	render(ClusteringPanel, { context: new Map([[TOPO_2D_EDITOR_STATE, editor]]) });
	return session;
}

it('tries and restores global clustering settings without editing the model draft', async () => {
	const { editor, view, onPreview } = setupWithHits(3);
	await fireEvent.click(view.getByText('Route suggestions'));
	const original = getClusteringParams(editor.clustering);
	expect(editor.clustering.clusters).toHaveLength(0);
	await fireEvent.click(view.getByText('Try adaptive filters'));
	expect(editor.clustering.minObservations).toBe(3);
	expect(editor.clustering.clusters).toHaveLength(3);
	await fireEvent.click(view.getByText('Preview 1'));
	expect(onPreview).toHaveBeenLastCalledWith([
		[1, 2, 0],
		[1, 2, 1],
		[1, 2, 2]
	]);
	await fireEvent.click(view.getByText('Restore previous filters'));
	expect(getClusteringParams(editor.clustering)).toEqual(original);
	expect(editor.clustering.clusters).toHaveLength(0);
	expect(onPreview).toHaveBeenLastCalledWith([]);
	expect(view.queryByText('Add route to draft')).toBeNull();
	expect(editor.topo.routes).toHaveLength(0);
	expect(editor.topo.fixPoints).toHaveLength(0);
	expect(editor.undo()).toBe(false);
});

it('preserves filters on failure and lets the user retry after a manual adjustment', async () => {
	const { editor, view } = setupWithHits(1);
	await fireEvent.click(view.getByText('Route suggestions'));
	const original = getClusteringParams(editor.clustering);
	await fireEvent.click(view.getByText('Try adaptive filters'));
	expect(getClusteringParams(editor.clustering)).toEqual(original);
	expect(view.getByText(/Your filters are unchanged/)).toBeVisible();
	editor.clustering.minViewSpread = 0.25;
	await tick();
	expect(view.getByText('Try adaptive filters')).toBeVisible();
});

it('includes manually placed fixpoints and switches route sensitivity presets', async () => {
	const editor = createTopo2DEditorState({
		topo: {
			fixPoints: [{ id: 'manual-anchor', type: 'belay', position3D: [1, 2, 2] }]
		}
	});
	editor.ui.modelRotation = [-Math.PI / 2, 0, 0];
	// Only 1 AI bolt + 1 manual anchor: needs Sensitive preset to suggest the 2-point route
	editor.clustering.clusters = [
		{ id: 'b0', class: 'bolt', anchor: [1, 2, 0], members: [], conf: 90 }
	];
	const onPreview = vi.fn();
	const view = render(BoltChainPanel, { props: { editor, onPreview } });
	await fireEvent.click(view.getByText('Route suggestions'));
	expect(view.queryByText('Preview 1')).toBeNull();
	await fireEvent.click(view.getByRole('button', { name: 'Sensitive' }));
	await fireEvent.click(view.getByText('Preview 1'));
	expect(onPreview).toHaveBeenLastCalledWith([
		[1, 2, 0],
		[1, 2, 2]
	]);
	await fireEvent.click(view.getByText('Add route to draft'));
	expect(editor.topo.routes).toHaveLength(1);
	expect(editor.topo.routes[0].fixPoints).toContain('manual-anchor');
});

it('groups route suggestions by top anchor in collapsible sections', async () => {
	const editor = createTopo2DEditorState();
	editor.ui.modelRotation = [-Math.PI / 2, 0, 0];
	// Two separate anchors, each with a 2-bolt + anchor route
	editor.clustering.clusters = [
		{ id: 'a0', class: 'bolt', anchor: [0, 0, 0], members: [], conf: 90 },
		{ id: 'a1', class: 'bolt', anchor: [0, 0, 2], members: [], conf: 90 },
		{ id: 'a2', class: 'anchor', anchor: [0, 0, 4], members: [], conf: 90 },
		{ id: 'b0', class: 'bolt', anchor: [5, 0, 0], members: [], conf: 90 },
		{ id: 'b1', class: 'bolt', anchor: [5, 0, 2], members: [], conf: 90 },
		{ id: 'b2', class: 'anchor', anchor: [5, 0, 4], members: [], conf: 90 }
	];
	const onPreview = vi.fn();
	const view = render(BoltChainPanel, { props: { editor, onPreview } });
	await fireEvent.click(view.getByText('Route suggestions'));

	expect(view.getByText('Anchor 1')).toBeVisible();
	expect(view.getByText('Anchor 2')).toBeVisible();
	await fireEvent.click(view.getByText('Preview 1'));
	expect(onPreview).toHaveBeenLastCalledWith([
		[0, 0, 0],
		[0, 0, 2],
		[0, 0, 4]
	]);

	// Collapsing Anchor 1 hides Preview 1 and clears the active preview
	await fireEvent.click(view.getByText('Anchor 1'));
	expect(view.queryByText('Preview 1')).toBeNull();
	expect(view.getByText('Preview 2')).toBeVisible();
	expect(onPreview).toHaveBeenLastCalledWith([]);
});

it('supports hover preview, inline add/dismiss, length display, and 3D bolt filtering', async () => {
	const editor = createTopo2DEditorState();
	editor.ui.modelRotation = [-Math.PI / 2, 0, 0];
	editor.clustering.clusters = [
		{ id: 'a0', class: 'bolt', anchor: [0, 0, 0], members: [], conf: 90 },
		{ id: 'a1', class: 'bolt', anchor: [0, 0, 2], members: [], conf: 90 },
		{ id: 'a2', class: 'anchor', anchor: [0, 0, 4], members: [], conf: 90 },
		{ id: 'b0', class: 'bolt', anchor: [5, 0, 0], members: [], conf: 90 },
		{ id: 'b1', class: 'bolt', anchor: [5, 0, 3], members: [], conf: 90 },
		{ id: 'b2', class: 'anchor', anchor: [5, 0, 6], members: [], conf: 90 }
	];
	const onPreview = vi.fn();
	const onPreviewNodes = vi.fn();
	const view = render(BoltChainPanel, { props: { editor, onPreview, onPreviewNodes } });
	await fireEvent.click(view.getByText('Route suggestions'));

	// Estimated route lengths are shown (4.0 m and 6.0 m)
	expect(view.getByText('4.0 m')).toBeVisible();
	expect(view.getByText('6.0 m')).toBeVisible();

	// Hovering a row previews the chain and passes preview nodes
	const row1 = view.getByText('Preview 1').closest('[role="listitem"]');
	await fireEvent.mouseEnter(row1);
	expect(onPreview).toHaveBeenLastCalledWith([
		[0, 0, 0],
		[0, 0, 2],
		[0, 0, 4]
	]);
	expect(onPreviewNodes).toHaveBeenLastCalledWith([
		[0, 0, 0],
		[0, 0, 2],
		[0, 0, 4]
	]);

	// Clicking a bolt in 3D filters suggestions to chains containing that bolt
	editor.clustering.lockedClusterId = 'b1';
	await tick();
	expect(view.getByText('Filtered by selected bolt')).toBeVisible();
	expect(view.queryByText('4.0 m')).toBeNull();
	expect(view.getByText('6.0 m')).toBeVisible();
	await fireEvent.click(view.getByText('Clear'));
	expect(view.getByText('4.0 m')).toBeVisible();

	// Inline dismiss hides a suggestion and offers restore
	const dismissButtons = view.getAllByRole('button', { name: 'Dismiss suggestion' });
	await fireEvent.click(dismissButtons[0]);
	expect(view.getByText('Restore 1 dismissed')).toBeVisible();
	await fireEvent.click(view.getByText('Restore 1 dismissed'));
	expect(view.getAllByRole('button', { name: 'Dismiss suggestion' })).toHaveLength(2);

	// Inline '+' adds the route directly
	const addButtons = view.getAllByRole('button', { name: 'Add route to draft' });
	await fireEvent.click(addButtons[0]);
	expect(editor.topo.routes).toHaveLength(1);
});
