// @vitest-environment node
import { describe, expect, it } from 'vitest';
import type { TopoCluster } from '$lib/state/clustering-types.ts';
import { createTopo2DEditorState } from '$lib/state/topo-2d-editor-state.svelte.ts';
import { applyBoltChain, hasBoltChain } from './apply-bolt-chain.ts';

function proposal(): TopoCluster[] {
	return ['bolt', 'bolt', 'anchor'].map((type, i) => ({
		id: String(i),
		class: type,
		anchor: [1, 2, i],
		members: [],
		conf: 90,
		color: '',
		spread_val: 0,
		avg_angle: 0
	}));
}

describe('applyBoltChain', () => {
	it('links existing and new symbols in one undoable route edit', () => {
		const editor = createTopo2DEditorState({
			topo: {
				fixPoints: [
					{ id: 7, type: 'bolt', position3D: [1, 2, 0] },
					{ id: 'old', type: 'belay', position: [1, 2, 2] }
				]
			}
		});
		const chain = proposal();
		expect(applyBoltChain(editor, chain)).toBe(true);
		const route = editor.topo.routes[0];
		expect(editor.ui.selectedRouteId).toBe(route.id);
		expect(editor.topo.fixPoints).toHaveLength(3);
		const bolt = editor.topo.fixPoints[2];
		expect(bolt).toMatchObject({ type: 'bolt', position3D: [1, 2, 1], meta: { ai_source: true } });
		expect(editor.topo.fixPoints[1].position3D).toEqual([1, 2, 2]);
		expect(route).toMatchObject({
			boltAmount: 2,
			fixPoints: [7, bolt.id, 'old'],
			points3D: chain.map((c) => c.anchor)
		});
		expect(applyBoltChain(editor, chain)).toBe(false);
		expect(editor.undo()).toBe(true);
		expect(editor.topo.routes).toHaveLength(0);
		expect(editor.topo.fixPoints).toHaveLength(2);
		expect(editor.topo.fixPoints[1].position3D).toBeUndefined();
		expect(editor.redo()).toBe(true);
		expect(hasBoltChain(editor.topo, chain)).toBe(true);
	});

	it('preserves independent editable geometry and recognizes the chain after line edits', () => {
		const editor = createTopo2DEditorState();
		const chain = proposal();
		applyBoltChain(editor, chain);
		editor.topo.routes[0].points3D![1][0] = 4;
		expect(chain[1].anchor[0]).toBe(1);
		expect(editor.topo.fixPoints[1].position3D).toEqual([1, 2, 1]);
		expect(applyBoltChain(editor, chain)).toBe(false);
	});

	it('ignores malformed proposals without creating history', () => {
		const editor = createTopo2DEditorState();
		const chain = proposal();
		expect(applyBoltChain(editor, chain.slice(0, 2))).toBe(false);
		expect(applyBoltChain(editor, chain.slice().reverse())).toBe(false);
		chain[0].anchor[0] = NaN;
		expect(applyBoltChain(editor, chain)).toBe(false);
		expect(editor.undo()).toBe(false);
		expect(editor.topo.fixPoints).toHaveLength(0);
	});
});
