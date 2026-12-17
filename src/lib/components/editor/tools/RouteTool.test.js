// @vitest-environment node

import { describe, expect, it, vi } from 'vitest';
import { RouteTool } from './RouteTool.svelte.ts';
import { createTopo2DEditorState } from '$lib/state/topo-2d-editor-state.svelte.ts';

function createTool() {
	const state = createTopo2DEditorState({
		topo: { routes: [], fixPoints: [], outlines: [], textLabels: [] }
	});
	const tool = new RouteTool(state, {
		snapPoint: (point) => ({ point, anchorId: point.anchorId || null }),
		referenceFixpoint: vi.fn()
	});
	return { state, tool, target: () => state.ui.drawingTarget };
}

describe('RouteTool', () => {
	it('builds a sports route from a two-point draft and selects it', () => {
		const { state, tool } = createTool();

		tool.appendPoint('route', { x: 0.1, y: 0.2 });
		tool.appendPoint('route', { x: 0.8, y: 0.9 });
		tool.finish('route');

		expect(state.topo.routes).toHaveLength(1);
		expect(state.topo.routes[0]).toMatchObject({
			type: 'sports-climbing',
			grade: { scale: 'french', value: '5a', standardizedValue: '5a' },
			points2D: [
				[0.1, 0.2],
				[0.8, 0.9]
			]
		});
		expect(state.ui.selectedRouteId).toBeNull();
		expect(tool.draftPoints).toEqual([]);
	});

	it('finalizes a route when the store provides nested selection commands', () => {
		const { state, tool } = createTool();
		tool.selectPath = vi.fn();

		tool.appendPoint('route', { x: 0.1, y: 0.2 });
		tool.appendPoint('route', { x: 0.8, y: 0.9 });
		tool.finish('route');

		expect(state.topo.routes).toHaveLength(1);
		expect(tool.selectPath).not.toHaveBeenCalled();
		expect(state.ui.selectedRouteId).toBeNull();
	});

	it('keeps a store-backed two-point route draft pending until it is finished', () => {
		const editor = createTopo2DEditorState({
			topo: { routes: [], fixPoints: [], outlines: [], textLabels: [] }
		});
		const tool = new RouteTool(editor);

		tool.appendPoint('route', { x: 0.1, y: 0.2 });
		tool.appendPoint('route', { x: 0.8, y: 0.9 });
		expect(editor.hasPendingChanges).toBe(true);
		expect(tool.draftPoints).toHaveLength(2);
	});

	it('uses the current draft after the editor reloads its session', () => {
		const editor = createTopo2DEditorState({
			topo: { routes: [], fixPoints: [], outlines: [], textLabels: [] }
		});
		const tool = new RouteTool(editor);

		editor.load({ routes: [], fixPoints: [], outlines: [], textLabels: [] });
		tool.appendPoint('route', { x: 0.1, y: 0.2 });
		tool.appendPoint('route', { x: 0.8, y: 0.9 });

		expect(editor.drafts.route.points).toEqual([
			[0.1, 0.2],
			[0.8, 0.9]
		]);
		expect(editor.hasPendingChanges).toBe(true);
	});

	it('creates the second pitch through the centralized store', () => {
		const editor = createTopo2DEditorState({
			topo: { routes: [], fixPoints: [], outlines: [], textLabels: [] }
		});
		const tool = new RouteTool(editor);
		tool.mode = tool.id = 'multipitch';

		tool.appendPoint('multipitch', { x: 0, y: 0 });
		tool.appendPoint('multipitch', { x: 1, y: 1 });
		tool.finish('multipitch');
		const route = editor.topo.routes[0];
		expect(editor.ui.drawingTarget).toEqual({ type: 'newPitch', routeId: route.id });

		tool.appendPoint('multipitch', { x: 0.2, y: 0.2 });
		tool.appendPoint('multipitch', { x: 0.3, y: 0.3 });
		tool.finish('multipitch');

		expect(route.pitches).toHaveLength(2);
		expect(route.pitches[1].pitchNumber).toBe(2);
	});

	it('does not commit a one-point draft and can undo the last point', () => {
		const { state, tool } = createTool();

		tool.appendPoint('route', { x: 0.2, y: 0.3 });
		tool.finish('route');
		expect(state.topo.routes).toEqual([]);

		tool.appendPoint('route', { x: 0.4, y: 0.5 });
		tool.undoLastPoint();
		expect(tool.draftPoints).toEqual([[0.2, 0.3]]);
	});

	it('keeps an incomplete draft when approval is pressed early', () => {
		const { state, tool } = createTool();

		tool.appendPoint('route', { x: 0.2, y: 0.3 });
		tool.finish('route');

		expect(state.topo.routes).toEqual([]);
		expect(tool.draftPoints).toEqual([[0.2, 0.3]]);
	});

	it('creates a multipitch pitch and advances to a new pitch target', () => {
		const { state, tool, target } = createTool();

		tool.appendPoint('multipitch', { x: 0, y: 0 });
		tool.appendPoint('multipitch', { x: 1, y: 1 });
		tool.finish('multipitch');

		const route = state.topo.routes[0];
		expect(route).toMatchObject({
			type: 'multi-pitch',
			pitches: [
				{ pitchNumber: 1, grade: { scale: 'french', value: '5a', standardizedValue: '5a' } }
			]
		});
		expect(target()).toEqual({ type: 'newPitch', routeId: route.id });

		tool.appendPoint('multipitch', { x: 0.2, y: 0.2 });
		tool.appendPoint('multipitch', { x: 0.3, y: 0.3 });
		tool.finish('multipitch');
		expect(route.pitches).toHaveLength(2);
		expect(route.pitches[1].pitchNumber).toBe(2);
	});

	it('draws the first pitch for a multi-pitch route imported from the crag editor', () => {
		const { state, tool, target } = createTool();
		state.topo.routes.push({
			id: 'crag-route-1',
			type: ['multi-pitch'],
			pitches: [{ id: 'pitch-1', pitchNumber: 1, points2D: [] }]
		});
		tool.setDrawingTarget({ type: 'pitch', routeId: 'crag-route-1', pitchId: 'pitch-1' });

		tool.appendPoint('multipitch', { x: 0.2, y: 0.3 });
		tool.appendPoint('multipitch', { x: 0.6, y: 0.7 });
		tool.finish('multipitch');

		expect(state.topo.routes[0].pitches).toHaveLength(1);
		expect(state.topo.routes[0].pitches[0]).toMatchObject({
			pitchNumber: 1,
			points2D: [
				[0.2, 0.3],
				[0.6, 0.7]
			]
		});
		expect(target()).toEqual({ type: 'newPitch', routeId: 'crag-route-1' });
	});

	it('de-conflicts labelOffset2D on route drawing without moving existing route labels', () => {
		const { state, tool } = createTool();

		// Draw first route starting at (0.5, 0.8) — no collision, labelOffset2D stays unset.
		tool.appendPoint('route', { x: 0.5, y: 0.8 });
		tool.appendPoint('route', { x: 0.45, y: 0.2 });
		tool.finish('route');
		expect(state.topo.routes[0].labelOffset2D).toBeUndefined();

		// Draw second route sharing the exact same start point — receives a non-colliding labelOffset2D.
		tool.appendPoint('route', { x: 0.5, y: 0.8 });
		tool.appendPoint('route', { x: 0.55, y: 0.2 });
		tool.finish('route');
		expect(state.topo.routes[0].labelOffset2D).toBeUndefined();
		const offset2 = state.topo.routes[1].labelOffset2D;
		expect(offset2).toBeDefined();
		const dx2 = Math.abs(offset2[0] * 1000);
		expect(dx2).toBeGreaterThanOrEqual(28);

		// Draw third route also at (0.5, 0.8) — avoids both route 1 and route 2 labels.
		tool.appendPoint('route', { x: 0.5, y: 0.8 });
		tool.appendPoint('route', { x: 0.6, y: 0.2 });
		tool.finish('route');
		const offset3 = state.topo.routes[2].labelOffset2D;
		expect(offset3).toBeDefined();
		expect(Math.abs((offset3[0] - offset2[0]) * 1000)).toBeGreaterThanOrEqual(28);

		// Draw fourth route far away — no collision, labelOffset2D stays unset.
		tool.appendPoint('route', { x: 0.1, y: 0.8 });
		tool.appendPoint('route', { x: 0.1, y: 0.2 });
		tool.finish('route');
		expect(state.topo.routes[3].labelOffset2D).toBeUndefined();
	});
});
