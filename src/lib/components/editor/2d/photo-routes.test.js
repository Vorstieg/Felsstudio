// @vitest-environment node
import { expect, it } from 'vitest';
import { createTopo2DEditorState } from '$lib/state/topo-2d-editor-state.svelte.ts';
import {
	photoRoutes,
	addPhotoRoute,
	hasPhotoRoute,
	guidedRoutes,
	sketchRoutes,
	photoLinks
} from './photo-routes.ts';

const viewport = { baseWidth: 500, baseHeight: 1000 };
const chain = (x, ys = [0.1, 0.15, 0.23, 0.38, 0.69]) =>
	ys.map((y, i) => ({ id: x + '-' + i, position2D: [x, y], type: i ? 'bolt' : 'belay' }));

it('adapts to apparent spacing and bridges a missing bolt without joining distant points', () => {
	const a = chain(0.4);
	const b = chain(0.7);
	const routes = photoRoutes(
		[...a, ...b, ...chain(0.4, [0.95]).map((p) => ({ ...p, type: 'piton' }))],
		viewport
	);
	expect(routes.map((r) => r.map((l) => l.id))).toEqual(
		[a, b].map((route) => route.map((p) => p.id).reverse())
	);
	const isolated = chain(0.5, [0.05, 0.1, 0.15, 0.2, 0.95]);
	expect(photoRoutes(isolated, viewport)[0]).toHaveLength(4);
});
it('preserves directions through crossings using the canvas aspect ratio', () => {
	const line = (side) =>
		[-2, -1, 0.3, 1, 2].map((x, i) => ({
			id: side + ':' + i,
			type: i === 4 ? 'abseil' : 'bolt',
			position2D: [0.5 + x * side * 0.1, 0.8 - i * 0.1]
		}));
	const a = line(1),
		b = line(-1);
	expect(photoRoutes([...a, ...b], viewport).map((chain) => chain.map((l) => l.id))).toEqual(
		[a, b].map((r) => r.map((p) => p.id))
	);
});
it('requires a belay, follows manual corrections and adds one linked editable route per chain', () => {
	const points = chain(0.5, [0.1, 0.25, 0.4]);
	const editor = createTopo2DEditorState({ topo: { fixPoints: points } });
	expect(photoRoutes(points.slice(1), viewport)).toEqual([]);
	editor.topo.fixPoints[1].position2D = [0.52, 0.24];
	const [route] = photoRoutes(editor.topo.fixPoints, viewport);
	expect(addPhotoRoute(editor, route, 'Draft', 'Accept')).toBe(true);
	expect(editor.topo.routes[0]).toMatchObject({
		name: 'Draft',
		boltAmount: 2,
		fixPoints: points.map((p) => p.id).reverse(),
		points2D: [
			[0.5, 0.4],
			[0.52, 0.24],
			[0.5, 0.1]
		]
	});
	expect(editor.undo()).toBe(true);
	expect(editor.topo.routes).toHaveLength(0);
	expect(editor.topo.fixPoints).toHaveLength(3);
	expect(editor.redo()).toBe(true);
	editor.topo.routes[0].points2D[1][0] = 0.58;
	expect(hasPhotoRoute(editor.topo, route)).toBe(true);
	expect(addPhotoRoute(editor, route, 'Duplicate', 'Accept')).toBe(false);
});

function wall(coords) {
	return coords.map(([x, y, type = 'bolt'], i) => ({
		id: String(i),
		type,
		position2D: [x / 500, y / 1000]
	}));
}
function paths(points, ...args) {
	return guidedRoutes(photoLinks(points, viewport), ...args).map((route) =>
		route.map((p) => Number(p.id))
	);
}

it('keeps the selected direction through two crossing lines and an adjacent route', () => {
	const points = wall([
		[100, 500],
		[150, 400],
		[200, 300],
		[250, 200],
		[300, 100, 'anchor'],
		[310, 500],
		[260, 400],
		[210, 300],
		[160, 200],
		[110, 100, 'anchor'],
		[140, 500],
		[190, 400],
		[240, 300],
		[290, 200],
		[340, 100, 'belay']
	]);
	expect(paths(points, '4', '0')[0]).toEqual([0, 1, 2, 3, 4]);
	expect(paths(points, '5', '9')[0]).toEqual([5, 6, 7, 8, 9]);
	expect(paths(points, '10', '14')[0]).toEqual([10, 11, 12, 13, 14]);
});
it('offers both sides of a fork and applies hard constraints to every alternative', () => {
	const points = wall([
		[100, 500],
		[100, 400],
		[90, 300],
		[110, 300],
		[100, 200],
		[100, 100, 'abseil']
	]);
	expect(paths(points, '0', '5').slice(0, 2)).toEqual([
		[0, 1, 2, 4, 5],
		[0, 1, 3, 4, 5]
	]);
	for (const ids of paths(points, '0', '5', ['3'], ['2'])) {
		expect(ids).toContain(3);
		expect(ids).not.toContain(2);
	}
	expect(paths(points, '0', '5', ['3'], ['3'])).toEqual([]);
	expect(paths(points, '0', '5', ['missing'])).toEqual([]);
	expect(paths(points, '0', '5', [], ['5'])).toEqual([]);
	expect(paths(points, '0', '1')).toEqual([]);
});
it('adapts to perspective and bridges missing detections without adding phantom points', () => {
	const points = chain(0.5);
	expect(
		guidedRoutes(photoLinks(points, viewport), points[4].id, points[0].id)[0].map((l) => l.id)
	).toEqual(points.map((p) => p.id).reverse());
	expect(
		paths(
			wall([
				[100, 650],
				[100, 550],
				[100, 450],
				[170, 350],
				[100, 250],
				[100, 150, 'belay']
			]),
			'0',
			'5'
		)[0]
	).toEqual([0, 1, 2, 4, 5]);
});
it('supports horizontal traverses, forced bends and explicit intermediate stations', () => {
	const points = wall([
		[50, 500],
		[150, 500],
		[250, 500, 'abseil-left'],
		[250, 400],
		[250, 300, 'belay']
	]);
	expect(paths(points, '0', '2')[0]).toEqual([0, 1, 2]);
	expect(paths(points, '0', '4')[0]).not.toContain(2);
	const [route] = guidedRoutes(photoLinks(points, viewport), '4', '0', ['2']);
	expect(route.map((p) => p.id)).toEqual(['0', '1', '2', '3', '4']);
	const editor = createTopo2DEditorState({ topo: { fixPoints: points } });
	expect(addPhotoRoute(editor, route, 'Draft', 'Accept')).toBe(true);
	expect(editor.topo.routes[0].boltAmount).toBe(3);
});
it('allows shared starts and stations and rejects identical routes even after metadata changes', () => {
	const points = wall([
		[150, 500],
		[150, 400],
		[100, 300],
		[200, 300],
		[150, 200, 'belay']
	]);
	const links = photoLinks(points, viewport);
	const editor = createTopo2DEditorState({ topo: { fixPoints: points } });
	for (const id of ['2', '3']) {
		const [route] = guidedRoutes(links, '0', '4', ['1', id]);
		expect(addPhotoRoute(editor, route, 'Draft', 'Accept')).toBe(true);
		editor.topo.routes.at(-1).name = 'Custom name';
		expect(addPhotoRoute(editor, route, 'Duplicate', 'Accept')).toBe(false);
	}
	expect(editor.topo.routes.map((r) => r.name)).toEqual(['Custom name', 'Custom name']);
});
it('accepts a single explicit bolt with a station when all intervening points are excluded', () => {
	const points = wall([
		[100, 500],
		[100, 400],
		[100, 300, 'belay']
	]);
	const [route] = guidedRoutes(photoLinks(points, viewport), '0', '2', [], ['1']);
	const editor = createTopo2DEditorState({ topo: { fixPoints: points } });
	expect(addPhotoRoute(editor, route, 'Draft', 'Accept')).toBe(true);
	expect(editor.topo.routes[0]).toMatchObject({ fixPoints: ['0', '2'], boltAmount: 1 });
});

it('allows a separate pitch ending below a shared final station, and rejects stale previews', () => {
	const points = wall([
		[50, 500],
		[150, 500],
		[250, 500, 'abseil-left'],
		[250, 400],
		[250, 300, 'belay']
	]);
	const editor = createTopo2DEditorState({ topo: { fixPoints: points } });
	const links = photoLinks(editor.topo.fixPoints, viewport);
	const [full] = guidedRoutes(links, '0', '4', ['2']);
	const [pitch] = guidedRoutes(links, '0', '2');
	expect(addPhotoRoute(editor, full, 'Draft', 'Accept')).toBe(true);
	expect(hasPhotoRoute(editor.topo, pitch)).toBe(false);
	editor.topo.fixPoints[1].position2D = [0.6, 0.8];
	expect(addPhotoRoute(editor, pitch, 'Stale', 'Accept')).toBe(false);
});
it('searches a dense 300-point wall without switching to adjacent lines', () => {
	const points = wall(
		Array.from({ length: 300 }, (_, i) => [
			50 + 40 * (i % 10),
			950 - 30 * Math.floor(i / 10),
			i >= 290 ? 'belay' : 'bolt'
		])
	);
	const routes = paths(points, '4', '294');
	expect(routes[0]).toEqual(Array.from({ length: 30 }, (_, i) => 10 * i + 4));
	expect(routes).toHaveLength(3);
});

it('follows a freehand traverse that doubles back, in either drawing direction', () => {
	const links = photoLinks(
		wall([
			[100, 500],
			[200, 500],
			[300, 500],
			[300, 400],
			[300, 300],
			[200, 300],
			[100, 300, 'belay'],
			[100, 400]
		]),
		viewport
	);
	const stroke = [
		[104, 501],
		[300, 500],
		[300, 500],
		[300, 300],
		[99, 300]
	];
	for (const path of [stroke, [...stroke].reverse()]) {
		const [route] = sketchRoutes(links, path, 24, null, null);
		expect(route).toEqual(links.slice(0, 7));
		expect(route[2]).toBe(links[2]);
	}
});

it('snaps only within the brush, honours explicit endpoints and rejects invalid gestures', () => {
	const links = photoLinks(
		wall([
			[100, 500],
			[100, 400],
			[100, 300, 'belay'],
			[100, 250, 'belay']
		]),
		viewport
	);
	const stroke = [
		[100, 500],
		[100, 300]
	];
	expect(sketchRoutes(links, stroke, 24, null, null)[0]).toEqual(links.slice(0, 3));
	expect(sketchRoutes(links, stroke, 24, '3', null)[0]).toEqual([links[0], links[1], links[3]]);
	expect(sketchRoutes(links, stroke, 24, '0', '3')[0]).toEqual([links[0], links[1], links[3]]);
	expect(sketchRoutes(links, stroke, 24, '0', '3', [], ['3'])).toEqual([]);
	expect(sketchRoutes(links, stroke, 24, '0', '1')).toEqual([]);
	expect(sketchRoutes(links, stroke, 24, 'missing', null)).toEqual([]);
	expect(
		sketchRoutes(
			links,
			[
				[100, 530],
				[100, 300]
			],
			24,
			null,
			null
		)
	).toEqual([]);
	expect(
		sketchRoutes(
			links,
			[
				[100, 500],
				[100, 330]
			],
			24,
			null,
			null
		)
	).toEqual([]);
	expect(sketchRoutes(links, [stroke[0], stroke[0]], 24, '0', '2')).toEqual([]);
	expect(sketchRoutes(links, [], 24, '0', '2')).toEqual([]);
});

it('keeps alternatives on the stroke, supports off-stroke pins, exclusions and intermediate stations', () => {
	const links = photoLinks(
		wall([
			[100, 500],
			[95, 400],
			[110, 400],
			[100, 300],
			[100, 200, 'belay'],
			[150, 400],
			[100, 350, 'abseil']
		]),
		viewport
	);
	const stroke = [
		[100, 500],
		[100, 200]
	];
	const routes = sketchRoutes(links, stroke, 24, null, null);
	expect(routes.slice(0, 2).map((r) => r.map((p) => p.id))).toEqual([
		['0', '1', '3', '4'],
		['0', '2', '3', '4']
	]);
	const corrected = sketchRoutes(links, stroke, 24, '0', '4', ['5', '6'], ['3']);
	expect(corrected[0]).toEqual([links[0], links[5], links[6], links[4]]);
	expect(sketchRoutes(links, stroke, 24, '0', '4', ['5'], ['5'])).toEqual([]);
});

it('keeps an on-stroke bolt after an exclusion regardless of the guide location', () => {
	for (const x of [30, 420]) {
		const links = photoLinks(
			wall([
				[x, 200],
				[x, 150],
				[x, 100],
				[x, 0, 'belay']
			]),
			viewport
		);
		const [route] = sketchRoutes(
			links,
			[
				[x, 200],
				[x, 0]
			],
			24,
			'0',
			'3',
			[],
			['1']
		);
		expect(route.map((p) => p.id)).toEqual(['0', '2', '3']);
	}
});
