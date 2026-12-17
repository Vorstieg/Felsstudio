import { describe, expect, it, vi } from 'vitest';
import { createTopo2DEditorState } from '$lib/state/topo-2d-editor-state.svelte.ts';
import { createTopoKeyboardController } from './create-topo-keyboard-controller.ts';
import { snapRoutePointWithContext } from './route-fixpoint-snap.ts';
import { buildTopo2DRenderModel } from './topo-2d-render-model.ts';

function makeKeyEvent(key, extra = {}) {
	return {
		key,
		code: extra.code || (key === ' ' ? 'Space' : key),
		ctrlKey: false,
		metaKey: false,
		shiftKey: false,
		altKey: false,
		target: null,
		preventDefault: vi.fn(),
		...extra
	};
}

describe('2D editor keyboard productivity & fixes', () => {
	it('maps Ctrl+Shift+Z to redo and Ctrl+Z to undo', () => {
		const undo = vi.fn();
		const redo = vi.fn();
		const controller = createTopoKeyboardController({ undo, redo });

		const undoEvt = makeKeyEvent('z', { ctrlKey: true });
		controller.handleKeyDown(undoEvt);
		expect(undo).toHaveBeenCalledTimes(1);
		expect(redo).not.toHaveBeenCalled();

		const redoEvt = makeKeyEvent('z', { ctrlKey: true, shiftKey: true });
		controller.handleKeyDown(redoEvt);
		expect(redo).toHaveBeenCalledTimes(1);
		expect(undo).toHaveBeenCalledTimes(1);
	});

	it('supports single-key tool switching, H background toggle, P preview toggle, Ctrl+D, Ctrl+A, Ctrl+0, Space pan, and arrow nudging', () => {
		const setActiveTool = vi.fn();
		const onToggleBackground = vi.fn();
		const onTogglePreview = vi.fn();
		const selectAll = vi.fn(() => 2);
		const duplicateSelection = vi.fn(() => [{ type: 'symbol', id: 's2' }]);
		const nudgeSelection = vi.fn(() => true);
		const onResetZoom = vi.fn();
		const setSpacePanActive = vi.fn();

		const controller = createTopoKeyboardController({
			setActiveTool,
			onToggleBackground,
			onTogglePreview,
			selectAll,
			duplicateSelection,
			nudgeSelection,
			onResetZoom,
			setSpacePanActive,
			getCanvasSize: () => ({ baseWidth: 1000, baseHeight: 500 })
		});

		controller.handleKeyDown(makeKeyEvent('r'));
		expect(setActiveTool).toHaveBeenCalledWith('route');

		controller.handleKeyDown(makeKeyEvent('v'));
		expect(setActiveTool).toHaveBeenCalledWith('select');

		controller.handleKeyDown(makeKeyEvent('h'));
		expect(onToggleBackground).toHaveBeenCalledTimes(1);

		controller.handleKeyDown(makeKeyEvent('p'));
		expect(onTogglePreview).toHaveBeenCalledTimes(1);

		controller.handleKeyDown(makeKeyEvent('a', { ctrlKey: true }));
		expect(selectAll).toHaveBeenCalledTimes(1);

		controller.handleKeyDown(makeKeyEvent('d', { ctrlKey: true }));
		expect(duplicateSelection).toHaveBeenCalledTimes(1);

		controller.handleKeyDown(makeKeyEvent('0', { ctrlKey: true }));
		expect(onResetZoom).toHaveBeenCalledTimes(1);

		controller.handleKeyDown(makeKeyEvent(' ', { code: 'Space' }));
		expect(setSpacePanActive).toHaveBeenCalledWith(true);

		controller.handleKeyDown(makeKeyEvent('ArrowRight', { shiftKey: true }));
		expect(nudgeSelection).toHaveBeenCalledWith(0.01, 0, { baseWidth: 1000, baseHeight: 500 });
	});
});

describe('2D editor route authoring & layer state actions', () => {
	it('reorders routes, sorts left-to-right, reverses path, adds belay at top, and auto-spaces/resets labels', () => {
		const editor = createTopo2DEditorState({
			topo: {
				routes: [
					{
						id: 'r-right',
						name: 'Right',
						type: 'sports-climbing',
						points2D: [
							[0.7, 0.8],
							[0.7, 0.2]
						],
						fixPoints: []
					},
					{
						id: 'r-left-1',
						name: 'Left 1',
						type: 'sports-climbing',
						points2D: [
							[0.2, 0.85],
							[0.2, 0.25]
						],
						fixPoints: []
					},
					{
						id: 'r-left-2',
						name: 'Left 2',
						type: 'sports-climbing',
						points2D: [
							[0.21, 0.85],
							[0.25, 0.25]
						],
						fixPoints: []
					}
				],
				fixPoints: [],
				outlines: [
					{
						id: 'o1',
						points2D: [
							[0.1, 0.1],
							[0.2, 0.2]
						]
					},
					{
						id: 'o2',
						points2D: [
							[0.3, 0.3],
							[0.4, 0.4]
						]
					}
				],
				textLabels: []
			}
		});

		// Sort left-to-right
		editor.sortRoutesLeftToRight();
		expect(editor.topo.routes.map((r) => r.id)).toEqual(['r-left-1', 'r-left-2', 'r-right']);

		// Move route down
		editor.moveRoute('r-left-1', 1);
		expect(editor.topo.routes.map((r) => r.id)).toEqual(['r-left-2', 'r-left-1', 'r-right']);

		// Reverse route
		editor.reverseRoute('r-right');
		expect(editor.topo.routes.find((r) => r.id === 'r-right').points2D).toEqual([
			[0.7, 0.2],
			[0.7, 0.8]
		]);

		// Add belay at route top (picks the highest point even if route was reversed)
		const belayId = editor.addBelayAtRouteTop('r-right');
		expect(belayId).toBeTruthy();
		expect(editor.topo.fixPoints.length).toBe(1);
		expect(editor.topo.fixPoints[0].type).toBe('belay');
		expect(editor.topo.fixPoints[0].position2D).toEqual([0.7, 0.2]);
		expect(editor.topo.routes.find((r) => r.id === 'r-right').fixPoints).toContain(belayId);

		// Auto-space overlapping labels r-left-1 (0.20) & r-left-2 (0.21)
		editor.autoSpaceRouteLabels({ baseWidth: 1000, baseHeight: 667 });
		const l1 = editor.topo.routes.find((r) => r.id === 'r-left-1');
		const l2 = editor.topo.routes.find((r) => r.id === 'r-left-2');
		expect(l1.labelOffset2D).toBeTruthy();
		expect(l2.labelOffset2D).toBeTruthy();
		const x1 = l1.points2D[0][0] + l1.labelOffset2D[0];
		const x2 = l2.points2D[0][0] + l2.labelOffset2D[0];
		expect(Math.abs(x2 - x1) * 1000).toBeGreaterThanOrEqual(27);

		// Reset labels
		editor.resetRouteLabels();
		expect(editor.topo.routes.find((r) => r.id === 'r-left-1').labelOffset2D).toBeUndefined();

		// Outline Z-order
		editor.reorderOutline('o1', 'front');
		expect(editor.topo.outlines.map((o) => o.id)).toEqual(['o2', 'o1']);

		// Symbol flip & reset
		editor.flipSymbol(belayId, 'x');
		expect(editor.topo.fixPoints[0].scaleX2D).toBe(-1);
		editor.resetSymbolTransform(belayId);
		expect(editor.topo.fixPoints[0].scaleX2D).toBe(1);
		expect(editor.topo.fixPoints[0].rotation2D).toBe(0);

		// Layers & selectAll respects locks
		editor.toggleLayerLocked('outlines');
		editor.selectAll();
		expect(editor.isSelected('outline', 'o1')).toBe(false);
		expect(editor.isSelected('route', 'r-right')).toBe(true);
	});
});

describe('2D editor vertex snapping & zoom-invariant handle scaling', () => {
	it('snaps to existing route vertices when snapToVertices is enabled and anchors take priority', () => {
		const routes = [
			{
				id: 'r1',
				points2D: [
					[0.3, 0.8],
					[0.32, 0.5]
				]
			}
		];
		const anchors = [{ id: 'b1', type: 'belay', position2D: [0.3, 0.2] }];
		const canvasSize = { baseWidth: 1000, baseHeight: 667 };

		const snappedVertex = snapRoutePointWithContext({ x: 0.304, y: 0.802 }, anchors, {
			enabled: true,
			snapToVertices: true,
			routes,
			canvasSize
		});
		expect(snappedVertex).toEqual({
			point: { x: 0.3, y: 0.8 },
			anchorId: null,
			snappedKind: 'vertex'
		});

		const snappedAnchor = snapRoutePointWithContext({ x: 0.304, y: 0.204 }, anchors, {
			enabled: true,
			snapToVertices: true,
			routes,
			canvasSize
		});
		expect(snappedAnchor).toEqual({
			point: { x: 0.3, y: 0.2 },
			anchorId: 'b1',
			snappedKind: 'anchor'
		});
	});

	it('scales route/outline handles inversely with zoom and hides them in previewMode', () => {
		const topo = {
			routes: [
				{
					id: 'r1',
					points2D: [
						[0.2, 0.8],
						[0.2, 0.2]
					]
				}
			],
			outlines: []
		};
		const at1x = buildTopo2DRenderModel({
			topo,
			isSelected: (t, id) => t === 'route' && id === 'r1',
			selectionSize: 1,
			activeTool: 'select',
			drawingTarget: null,
			isInteractionActive: false,
			baseWidth: 1000,
			baseHeight: 667,
			currentRoutePoints: [],
			currentOutlinePoints: [],
			zoomScale: 1
		});
		const at4x = buildTopo2DRenderModel({
			topo,
			isSelected: (t, id) => t === 'route' && id === 'r1',
			selectionSize: 1,
			activeTool: 'select',
			drawingTarget: null,
			isInteractionActive: false,
			baseWidth: 1000,
			baseHeight: 667,
			currentRoutePoints: [],
			currentOutlinePoints: [],
			zoomScale: 4
		});
		const preview = buildTopo2DRenderModel({
			topo,
			isSelected: (t, id) => t === 'route' && id === 'r1',
			selectionSize: 1,
			activeTool: 'select',
			drawingTarget: null,
			isInteractionActive: false,
			baseWidth: 1000,
			baseHeight: 667,
			currentRoutePoints: [],
			currentOutlinePoints: [],
			zoomScale: 1,
			previewMode: true
		});

		expect(at4x.routePointHandles[0].handleSize).toBeLessThan(at1x.routePointHandles[0].handleSize);
		expect(preview.routePointHandles).toHaveLength(0);
	});
});

describe('2D editor custom icons and additional image layers', () => {
	it('adds, renames, places, and removes custom icons on the topo document', () => {
		const editor = createTopo2DEditorState();
		const iconId = editor.addCustomIcon({
			name: 'Parking P',
			icon: 'data:image/svg+xml,<svg/>',
			width: 32,
			height: 32
		});
		expect(iconId).toBeTruthy();
		expect(editor.topo.customIcons).toHaveLength(1);
		expect(editor.topo.customIcons[0].name).toBe('Parking P');

		editor.renameCustomIcon(iconId, 'Trailhead P');
		expect(editor.topo.customIcons[0].name).toBe('Trailhead P');

		const fpId = editor.createSymbol({ x: 0.4, y: 0.5 }, iconId);
		expect(editor.topo.fixPoints.find((f) => f.id === fpId)?.type).toBe(iconId);

		editor.ui.selectedSymbol = iconId;
		editor.removeCustomIcon(iconId);
		expect(editor.topo.customIcons).toHaveLength(0);
		expect(editor.ui.selectedSymbol).toBe('bolt');
	});

	it('adds, updates, reorders, flips, duplicates, nudges, locks, and deletes overlay images', () => {
		const editor = createTopo2DEditorState();
		const img1 = editor.addOverlayImage({
			name: 'Inset Map',
			src: 'data:image/png;base64,AAA',
			width: 200,
			height: 150,
			placement: 'above',
			opacity: 0.9
		});
		const img2 = editor.addOverlayImage({
			name: 'Stitched Photo',
			src: 'data:image/png;base64,BBB',
			width: 300,
			height: 200,
			placement: 'behind',
			opacity: 0.7
		});
		expect(editor.topo.overlayImages).toHaveLength(2);
		expect(editor.ui.selectedImageId).toBe(img2);
		expect(editor.selectedImageInstance?.name).toBe('Stitched Photo');

		// Reorder
		editor.reorderOverlayImage(img1, 'front');
		expect(editor.topo.overlayImages.map((i) => i.id)).toEqual([img2, img1]);

		// Flip & reset
		editor.flipOverlayImage(img1, 'x');
		expect(editor.topo.overlayImages.find((i) => i.id === img1).scaleX2D).toBe(-1);
		editor.resetOverlayImageTransform(img1);
		expect(editor.topo.overlayImages.find((i) => i.id === img1).scaleX2D).toBe(1);

		// Nudge & duplicate
		editor.selectObject('image', img1);
		const startX = editor.selectedImageInstance.position2D[0];
		editor.nudgeSelection(0.05, -0.02);
		expect(editor.selectedImageInstance.position2D[0]).toBeCloseTo(startX + 0.05, 6);

		const dup = editor.duplicateSelection({ baseWidth: 1000, baseHeight: 667 });
		expect(Array.isArray(dup) && dup.length).toBe(1);
		expect(editor.topo.overlayImages).toHaveLength(3);

		// Delete selection removes duplicated image
		editor.deleteSelection();
		expect(editor.topo.overlayImages).toHaveLength(2);

		// Locking images layer excludes them from selectAll
		editor.toggleLayerLocked('images');
		editor.selectAll();
		expect(editor.isSelected('image', img1)).toBe(false);
		expect(editor.isSelected('image', img2)).toBe(false);
	});
});
