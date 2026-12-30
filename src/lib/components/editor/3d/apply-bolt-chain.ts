import type { FixPoint } from '@vorstieg/fels-types/types';
import { generateRouteId, generateSymbolId } from '$lib/assets/js/id-utils.ts';
import { isLinePath } from '$lib/assets/js/path-geometry.ts';
import type { Point3, TopoCluster } from '$lib/state/clustering-types.ts';
import type { createTopo2DEditorState } from '$lib/state/topo-2d-editor-state.svelte.ts';
import { createAiFixpoint } from '../topo-properties/topo-properties-utils.ts';

type Editor = ReturnType<typeof createTopo2DEditorState>;
type Chain = readonly TopoCluster[];

function samePosition(point: unknown, anchor: Point3) {
	return Array.isArray(point) && point.length === 3 && anchor.every((v, i) => point[i] === v);
}

function matches(point: FixPoint, cluster: TopoCluster) {
	// Individually accepted AI suggestions may still use the legacy position field.
	return (
		point.type === (cluster.class === 'bolt' ? 'bolt' : 'belay') &&
		samePosition(point.position3D ?? point.position, cluster.anchor)
	);
}

export function hasBoltChain(topo: Editor['topo'], chain: Chain): boolean {
	if (chain.length < 2) return false;
	return topo.routes.some(({ points3D, fixPoints }) => {
		if (
			points3D?.length === chain.length &&
			points3D.every((p, i) => samePosition(p, chain[i].anchor))
		)
			return true;
		// Editing the route line should not cause the same suggestion to reappear.
		return (
			fixPoints?.length === chain.length &&
			fixPoints.every((id, i) =>
				topo.fixPoints.some((point) => point.id === id && matches(point, chain[i]))
			)
		);
	});
}

export function applyBoltChain(
	editor: Editor,
	chain: Chain,
	customPoints3D?: readonly Point3[]
): boolean {
	if (
		chain.length < 2 ||
		!['anchor', 'belay'].includes(chain[chain.length - 1].class) ||
		chain.slice(0, -1).some((cluster) => cluster.class !== 'bolt')
	)
		return false;
	const points3D = (customPoints3D ?? chain.map(({ anchor }) => anchor)).map(
		(p): Point3 => [...p]
	);
	if (
		!isLinePath(points3D) ||
		points3D.some((p) => p.length !== 3 || !p.every(Number.isFinite)) ||
		new Set(points3D.map(String)).size !== points3D.length ||
		hasBoltChain(editor.topo, chain)
	)
		return false;

	const added = editor.commit('Add route from bolt chain', (topo) => {
		const fixPoints = chain.map((cluster) => {
			const existing = topo.fixPoints.find((point) => matches(point, cluster));
			if (existing) {
				existing.position3D ??= [...cluster.anchor];
				return existing.id;
			}
			const { id, type, meta } = createAiFixpoint(cluster);
			let uniqueId = id;
			while (topo.fixPoints.some((point) => point.id === uniqueId)) uniqueId = generateSymbolId();
			topo.fixPoints.push({ id: uniqueId, type, meta, position3D: [...cluster.anchor] });
			return uniqueId;
		});
		let id = generateRouteId();
		while (topo.routes.some((route) => route.id === id)) id = generateRouteId();
		topo.routes.push({
			id,
			name: 'New Route',
			tags: [],
			points3D,
			boltAmount: chain.length - 1,
			fixPoints
		});
		return id;
	});
	if (added === false) return false;
	editor.selectObject('route', added);
	return true;
}
