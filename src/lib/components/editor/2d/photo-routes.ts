import type { FixPoint, Point2D } from '@vorstieg/fels-types/types';
import { isLinePath } from '$lib/assets/js/path-geometry.ts';
import { generateRouteId } from '$lib/assets/js/id-utils.ts';
import { suggestBoltChains } from '$lib/assets/js/bolt-chains.ts';
import type { Point3 } from '$lib/state/clustering-types.ts';
import type { createTopo2DEditorState } from '$lib/state/topo-2d-editor-state.svelte.ts';

type Editor = ReturnType<typeof createTopo2DEditorState>;
export type Link = { id: FixPoint['id']; position: Point2D; class: string; anchor: Point3 };

export function photoLinks(fixPoints: FixPoint[], { baseWidth, baseHeight }: Editor['viewport']) {
	const points: Link[] = [];
	for (const { id, type, position2D: position } of fixPoints) {
		if (!position || position.length !== 2 || !position.every(Number.isFinite)) continue;
		const isBelay = ['belay', 'anchor', 'abseil', 'abseil-left', 'abseil-right'].includes(type);
		if (!isBelay && type !== 'bolt') continue;
		// Compare angles and distances in canvas units. Photo Y increases downward.
		points.push({
			id,
			position,
			class: isBelay ? 'belay' : 'bolt',
			anchor: [position[0] * baseWidth, -position[1] * baseHeight, 0]
		});
	}
	return points;
}

export function photoRoutes(fixPoints: FixPoint[], viewport: Editor['viewport']) {
	return suggestBoltChains(photoLinks(fixPoints, viewport), 1, { perspective: true });
}

export function hasPhotoRoute(topo: Editor['topo'], chain: Link[]) {
	return topo.routes.some(
		({ fixPoints, points2D }) =>
			// A shorter line ending at an intermediate station can be a separate pitch.
			(fixPoints &&
				(fixPoints.length === chain.length || fixPoints.at(-1) === chain.at(-1)?.id) &&
				chain.every(({ id }) => fixPoints.includes(id))) ||
			(points2D?.length === chain.length &&
				points2D.every(([x, y], i) => chain[i].position[0] === x && chain[i].position[1] === y))
	);
}

export function addPhotoRoute(editor: Editor, chain: Link[], name: string, label: string) {
	if (
		chain.length < 2 ||
		chain[0].class !== 'bolt' ||
		chain.at(-1)?.class !== 'belay' ||
		hasPhotoRoute(editor.topo, chain) ||
		editor.ui.layers.routes.locked
	)
		return false;
	const current = new Map(photoLinks(editor.topo.fixPoints, editor.viewport).map((p) => [p.id, p]));
	if (
		new Set(chain.map((p) => p.id)).size !== chain.length ||
		chain.some(({ id, position, class: kind }) => {
			const point = current.get(id);
			return (
				point?.class !== kind ||
				point.position[0] !== position[0] ||
				point.position[1] !== position[1]
			);
		})
	)
		return false;
	const points2D = chain.map(({ position }): Point2D => [...position]);
	if (!isLinePath(points2D)) return false;
	let id = generateRouteId();
	while (editor.topo.routes.some((route) => route.id === id)) id = generateRouteId();
	return editor.commit(label, (topo) => {
		topo.routes.push({
			id,
			name,
			tags: [],
			points2D,
			fixPoints: chain.map((link) => link.id),
			boltAmount: chain.filter((link) => link.class === 'bolt').length
		});
		return true;
	});
}

type Id = Link['id'];
type Path = { cost: number; chain: Link[] };
const alternatives = 3;

function step(a: Link, b: Link) {
	const dx = b.anchor[0] - a.anchor[0];
	const dy = b.anchor[1] - a.anchor[1];
	const length = Math.hypot(dx, dy);
	return { x: dx / length, y: dy / length, length };
}

type Direction = ReturnType<typeof step>;
function cosine(a: Direction, b: Direction) {
	return a.x * b.x + a.y * b.y;
}

function projection(a: Link, direction: Direction, point: Link) {
	return (
		(point.anchor[0] - a.anchor[0]) * direction.x + (point.anchor[1] - a.anchor[1]) * direction.y
	);
}

type Candidate = { link: Link; along: number; penalty?: number };

// Estimate local spacing from forward neighbours, ignoring close sideways
// pairs on adjacent routes. The moving median tolerates isolated missing bolts.
function spacing(nodes: Candidate[], direction: Direction) {
	const samples = nodes.slice(0, -1).map(({ link }, i) => {
		let distance = Infinity;
		for (let j = i + 1; j < nodes.length; j++) {
			if (nodes[j].along - nodes[i].along >= distance) break;
			const delta = step(link, nodes[j].link);
			if (cosine(delta, direction) >= 0.7) distance = Math.min(distance, delta.length);
		}
		return distance;
	});
	const finite = samples.filter(Number.isFinite).sort((a, b) => a - b);
	const fallback = finite[Math.floor((finite.length - 1) / 2)] ?? direction.length;
	const local = nodes.map((_, i) => {
		const window = samples
			.slice(Math.max(0, i - 2), i + 3)
			.filter(Number.isFinite)
			.sort((a, b) => a - b);
		return window[Math.floor((window.length - 1) / 2)] ?? fallback;
	});
	// Integrate along the axis. Competing bolts at the same height should
	// not get different costs just because their local windows differ.
	const progress = [0];
	for (let i = 1; i < nodes.length; i++) {
		progress.push(
			progress[i - 1] + (2 * (nodes[i].along - nodes[i - 1].along)) / (local[i - 1] + local[i])
		);
	}
	return progress;
}

// K shortest paths on an acyclic graph ordered along each guide segment.
// Keep K prefixes per incoming edge, since turn cost depends on that edge.
// A pinned point resets the heading so contributors can force a sharp bend.
function extend(paths: Path[], a: Link, b: Link, candidates: Candidate[]) {
	const direction = step(a, b);
	const nodes: Candidate[] = [
		{ link: a, along: 0 },
		...candidates.sort((u, v) => u.along - v.along),
		{ link: b, along: direction.length }
	];
	const progress = spacing(nodes, direction);
	const incoming: Path[][] = nodes.map(() => []);
	incoming[0] = paths;
	for (let i = 0; i < nodes.length - 1; i++) {
		const from = nodes[i];
		if (!incoming[i].length) continue;
		// Limit fan-out on dense walls, always keeping the direct station edge.
		let neighbours = 0;
		for (let j = i + 1; j < nodes.length; j++) {
			const to = nodes[j];
			if (to.along <= from.along) continue;
			const delta = step(from.link, to.link);
			const heading = cosine(direction, delta);
			if (heading < 0.45) continue;
			// Fixed cost discourages tiny steps. Quadratic distance favours
			// regular spacing, becoming linear across large detection gaps.
			const d = (progress[j] - progress[i]) / heading;
			const edge = 0.65 + (to.penalty ?? 0) + (d < 2 ? d * d : 4 * (d - 1)) + 2 * d * (1 - heading);
			const choices = incoming[i]
				.map(({ cost, chain }) => {
					const turn = i ? 1 - cosine(step(chain[chain.length - 2], from.link), delta) : 0;
					return { cost: cost + edge + turn, chain };
				})
				.sort((u, v) => u.cost - v.cost)
				.slice(0, alternatives);
			for (const { cost, chain } of choices) incoming[j].push({ cost, chain: [...chain, to.link] });
			if (++neighbours === 12) j = Math.max(j, nodes.length - 2);
		}
	}
	return incoming[nodes.length - 1].sort((u, v) => u.cost - v.cost).slice(0, alternatives);
}

/** Match a user-selected bolt and station, independent of click order. */
export function guidedRoutes(
	links: Link[],
	start: Id,
	end: Id,
	include: Id[] = [],
	exclude: Id[] = []
): Link[][] {
	const blocked = new Set(exclude);
	const available = new Map(links.filter((p) => !blocked.has(p.id)).map((p) => [p.id, p]));
	let a = available.get(start);
	let b = available.get(end);
	if (!a || !b || a.class === b.class) return [];
	if (a.class !== 'bolt') [a, b] = [b, a];
	const axis = step(a, b);
	if (!axis.length) return [];
	const required = new Set([start, end, ...include]);
	const pins: Link[] = [];
	for (const id of required) {
		const point = available.get(id);
		if (!point) return [];
		if (point !== a && point !== b) pins.push(point);
	}
	const origin = a;
	pins.sort((u, v) => projection(origin, axis, u) - projection(origin, axis, v));
	const guides = [a, ...pins, b];
	const segments = guides.slice(1).map((to, i) => ({
		from: guides[i],
		to,
		direction: step(guides[i], to),
		candidates: [] as Candidate[]
	}));
	if (segments.some((s) => !s.direction.length)) return [];

	// Assign each optional bolt to at most one segment, including traverses.
	for (const link of available.values()) {
		if (required.has(link.id) || link.class !== 'bolt') continue;
		let best = Infinity;
		let match;
		for (const segment of segments) {
			const { from, direction } = segment;
			const along = projection(from, direction, link);
			if (along <= 0 || along >= direction.length) continue;
			const offset = Math.abs(
				(link.anchor[0] - from.anchor[0]) * direction.y -
					(link.anchor[1] - from.anchor[1]) * direction.x
			);
			if (offset < best && offset <= direction.length * 0.35) {
				best = offset;
				match = { segment, along };
			}
		}
		if (match) match.segment.candidates.push({ link, along: match.along });
	}
	let paths: Path[] = [{ cost: 0, chain: [a] }];
	for (const { from, to, candidates } of segments) paths = extend(paths, from, to, candidates);
	return paths.map((p) => p.chain);
}

function distanceTo(link: Link, [x, y]: Point2D) {
	return Math.hypot(link.anchor[0] - x, link.anchor[1] + y);
}

// Try both stroke directions. Only explicit endpoints can lie outside the brush.
function sketchEnds(links: Link[], stroke: Point2D[], tolerance: number, fixed: Link[]) {
	function nearest(kind: string, point: Point2D) {
		const selected = fixed.find((p) => p.class === kind);
		if (selected) return selected;
		let best;
		let limit = tolerance;
		for (const p of links) {
			if (p.class !== kind) continue;
			const d = distanceTo(p, point);
			if (d <= limit) {
				best = p;
				limit = d;
			}
		}
		return best;
	}
	let best;
	for (const path of [stroke, [...stroke].reverse()]) {
		const first = path[0],
			last = path[path.length - 1];
		const bolt = nearest('bolt', first);
		const station = nearest('belay', last);
		if (!bolt || !station) continue;
		const cost = distanceTo(bolt, first) + distanceTo(station, last);
		if (!best || cost < best.cost) best = { bolt, station, path, cost };
	}
	return best;
}

/** Unroll the brush stroke into arc length and signed lateral distance.
 * Running the same graph there allows a route to turn back on itself. */
export function sketchRoutes(
	links: Link[],
	stroke: Point2D[],
	tolerance: number,
	start: Id | null,
	end: Id | null,
	include: Id[] = [],
	exclude: Id[] = []
): Link[][] {
	if (
		!(tolerance > 0) ||
		!Number.isFinite(tolerance) ||
		stroke.length < 2 ||
		stroke.some((p) => !p.every(Number.isFinite))
	)
		return [];
	const blocked = new Set(exclude);
	const available = links.filter((p) => !blocked.has(p.id));
	const original = new Map(available.map((p) => [p.id, p]));
	const fixed: Link[] = [];
	for (const id of [start, end]) {
		if (id === null) continue;
		const point = original.get(id);
		if (!point || fixed.some((p) => p.class === point.class)) return [];
		fixed.push(point);
	}
	const ends = sketchEnds(available, stroke, tolerance, fixed);
	if (!ends) return [];
	const { bolt, station, path } = ends;
	if (!step(bolt, station).length) return [];
	const pins = new Set(include);
	for (const id of pins) if (!original.has(id)) return [];

	let length = 0;
	const spans = [];
	for (let i = 1; i < path.length; i++) {
		const [x, y] = path[i - 1];
		const dx = path[i][0] - x,
			dy = path[i][1] - y;
		const size = Math.hypot(dx, dy);
		if (!size) continue;
		spans.push({ x, y, ux: dx / size, uy: dy / size, size, base: length });
		length += size;
	}
	if (!length) return [];
	const projected: Candidate[] = [];
	for (const link of available) {
		if (link === bolt || link === station || (!pins.has(link.id) && link.class !== 'bolt'))
			continue;
		let distance = Infinity,
			along = 0,
			offset = 0;
		for (const { x, y, ux, uy, size, base } of spans) {
			const dx = link.anchor[0] - x,
				dy = -link.anchor[1] - y;
			const t = Math.max(0, Math.min(size, dx * ux + dy * uy));
			const d = Math.hypot(dx - t * ux, dy - t * uy);
			if (d >= distance) continue;
			distance = d;
			along = base + t;
			offset = dx * uy - dy * ux;
		}
		const pinned = pins.has(link.id);
		if (!pinned && (distance > tolerance || along <= 0 || along >= length)) continue;
		// Pins reset the search direction. A gradual departure from the
		// stroke still incurs a cost even when successive steps are parallel.
		projected.push({
			link: { ...link, anchor: [along, pinned ? 0 : offset, 0] },
			along,
			penalty: (distance / tolerance) ** 2
		});
	}
	// The first turn must also be measured in stroke coordinates.
	let from: Link = { ...bolt, anchor: [0, 0, 0] };
	let paths: Path[] = [{ cost: 0, chain: [from] }];
	let candidates: Candidate[] = [];
	projected.sort((a, b) => a.along - b.along);
	projected.push({ link: { ...station, anchor: [length, 0, 0] }, along: length });
	for (const { link, along, penalty } of projected) {
		if (link.id !== station.id && !pins.has(link.id)) {
			candidates.push({ link, along: along - from.anchor[0], penalty });
			continue;
		}
		paths =
			along === from.anchor[0]
				? paths.map(({ chain, cost }) => ({ chain: [...chain, link], cost }))
				: extend(paths, from, link, candidates);
		from = link;
		candidates = [];
	}
	return paths.map(({ chain }) => chain.map((p) => original.get(p.id)!));
}
