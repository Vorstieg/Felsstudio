import type {
	ClusterOverride,
	ClusteringHit,
	Point3,
	TopoCluster
} from '$lib/state/clustering-types.ts';
import type {
	Topo2DEditorClustering,
	TopoGpsPosition
} from '$lib/state/topo-2d-editor-initial-state.ts';

export function getClusteringParams({
	radius,
	minConfidence,
	maxEdgeDist,
	minAngleCos,
	maxCamDist,
	minViewSpread,
	minObservations
}: Topo2DEditorClustering) {
	return {
		radius,
		minConfidence,
		maxEdgeDist,
		minAngleCos,
		maxCamDist,
		minViewSpread,
		minObservations
	};
}

type ClusteringParams = ReturnType<typeof getClusteringParams>;
type ClusteringStats = Topo2DEditorClustering['stats'];
type CandidateCluster = {
	anchor: Point3;
	class: string;
	members: ClusteringHit[];
	spread_val?: number;
};

export function dist(p1: Point3, p2: Point3): number {
	return Math.sqrt(
		Math.pow(p1[0] - p2[0], 2) + Math.pow(p1[1] - p2[1], 2) + Math.pow(p1[2] - p2[2], 2)
	);
}

export function getHSL(q: number): string {
	let h: number;
	if (q < 40) h = (q / 40) * 20;
	else if (q < 80) h = 20 + ((q - 40) / 40) * 70;
	else h = 90 + ((q - 80) / 20) * 10;
	return 'hsl(' + h * 1.2 + ', 100%, 50%)';
}

export const BOLT_CLUSTER_COLOR = '#0075de';
export const ANCHOR_CLUSTER_COLOR = '#f97316';

export function clusterColorForClass(cls: string): string {
	return cls === 'anchor' || cls === 'belay' ? ANCHOR_CLUSTER_COLOR : BOLT_CLUSTER_COLOR;
}

function resolveClusterClass(hits: ClusteringHit[]): string {
	let anchorWeight = 0;
	let totalWeight = 0;
	const weights = new Map<string, number>();
	for (const hit of hits) {
		const w = Math.max(0.05, hit.conf || 0.1);
		totalWeight += w;
		const normalized = hit.class === 'belay' ? 'anchor' : hit.class;
		if (normalized === 'anchor') anchorWeight += w;
		weights.set(normalized, (weights.get(normalized) || 0) + w);
	}
	// Anchors are often only recognized as anchors from select angles while other views look like a bolt.
	if (anchorWeight > 0 && anchorWeight / Math.max(totalWeight, 1e-6) >= 0.35) {
		return 'anchor';
	}
	let bestClass = hits[0]?.class || 'bolt';
	let bestWeight = -1;
	for (const [cls, w] of weights.entries()) {
		if (w > bestWeight) {
			bestWeight = w;
			bestClass = cls;
		}
	}
	return bestClass;
}

export function applyClusterOverrides(
	clusters: TopoCluster[],
	overrides: readonly ClusterOverride[] | null | undefined,
	matchRadius = 0.5
): TopoCluster[] {
	if (!overrides?.length) return clusters;
	const result: TopoCluster[] = [];
	for (const cluster of clusters) {
		let best: ClusterOverride | null = null;
		let bestDist = matchRadius;
		for (const ov of overrides) {
			const d = dist(cluster.anchor, ov.anchor);
			if (d <= bestDist) {
				bestDist = d;
				best = ov;
			}
		}
		if (best?.dismissed) continue;
		if (best?.class) {
			result.push({
				...cluster,
				class: best.class,
				color: clusterColorForClass(best.class)
			});
		} else {
			result.push(cluster);
		}
	}
	return result;
}

export function upsertClusterOverride(
	overrides: readonly ClusterOverride[],
	anchor: Point3,
	patch: { class?: 'bolt' | 'anchor'; dismissed?: boolean },
	matchRadius = 0.5
): ClusterOverride[] {
	const next = overrides.map((o) => ({ ...o, anchor: [...o.anchor] as Point3 }));
	let bestIdx = -1;
	let bestDist = matchRadius;
	for (let i = 0; i < next.length; i++) {
		const d = dist(next[i].anchor, anchor);
		if (d <= bestDist) {
			bestDist = d;
			bestIdx = i;
		}
	}
	if (bestIdx >= 0) {
		next[bestIdx] = { ...next[bestIdx], ...patch };
	} else {
		next.push({ anchor: [...anchor] as Point3, ...patch });
	}
	return next;
}

export function runClusteringPipeline(
	allHits: ClusteringHit[],
	params: ClusteringParams,
	gpsData: Record<string, TopoGpsPosition> | null = null,
	overrides: readonly ClusterOverride[] | null = null
): { clusters: TopoCluster[]; stats: ClusteringStats } {
	const {
		radius,
		minConfidence,
		maxEdgeDist,
		minAngleCos,
		maxCamDist,
		minViewSpread,
		minObservations
	} = params;

	const stats: ClusteringStats = {
		totalHits: allHits.length,
		confCut: 0,
		edgeCut: 0,
		angleCut: 0,
		distCut: 0,
		finalHits: 0,
		initialClusters: 0,
		spreadCut: 0,
		obsCut: 0,
		finalClusters: 0
	};

	// 1. Hard Cutoffs
	const h1 = allHits.filter((h) => h.conf >= minConfidence);
	stats.confCut = stats.totalHits - h1.length;

	const h2 = h1.filter((h) => h.edge_dist <= maxEdgeDist);
	stats.edgeCut = h1.length - h2.length;

	const h3 = h2.filter((h) => h.normal_dot >= minAngleCos);
	stats.angleCut = h2.length - h3.length;

	const h4 = h3.filter((h) => dist(h.pos, h.cam_pos) <= maxCamDist);
	stats.distCut = h3.length - h4.length;
	stats.finalHits = h4.length;

	// Enrich hits with GPS if available
	if (gpsData) {
		h4.forEach((h) => {
			const imgName = h.img || '';
			// Try to find an integer key in the image name
			const match =
				imgName.match(/[fF](\d+)/) || imgName.match(/frame(\d+)/) || imgName.match(/(\d+)/);
			const fIdx = match ? parseInt(match[1]).toString() : null;

			if (fIdx && gpsData[fIdx]) {
				h.gps = [
					gpsData[fIdx].latitude,
					gpsData[fIdx].longitude,
					gpsData[fIdx].abs_alt || gpsData[fIdx].rel_alt || 0
				];
			}
		});
	}

	// 2. Spatial Clustering (merge nearby detections regardless of mixed bolt/anchor predictions)
	const tempClusters: CandidateCluster[] = [];
	h4.forEach((h) => {
		let found = false;
		for (const c of tempClusters) {
			if (dist(h.pos, c.anchor) < radius) {
				if (!c.members.some((m) => m.img === h.img)) {
					c.members.push(h);
					found = true;
					break;
				}
			}
		}
		if (!found) tempClusters.push({ anchor: h.pos, class: h.class, members: [h] });
	});
	stats.initialClusters = tempClusters.length;

	// 3. Cluster Filters
	const c1 = tempClusters.filter((c) => {
		let ms = 0;
		for (let i = 0; i < c.members.length; i++) {
			for (let j = i + 1; j < c.members.length; j++) {
				ms = Math.max(ms, dist(c.members[i].cam_pos, c.members[j].cam_pos));
			}
		}
		c.spread_val = ms;
		return ms >= minViewSpread;
	});
	stats.spreadCut = tempClusters.length - c1.length;

	const finalCandidates = c1.filter((c) => c.members.length >= minObservations);
	stats.obsCut = c1.length - finalCandidates.length;
	stats.finalClusters = finalCandidates.length;

	// 4. Finalize Cluster properties
	const rawFinalClusters: TopoCluster[] = finalCandidates.map((c, idx) => {
		const hts = c.members;
		const conf = (hts.reduce((a, b) => a + b.conf, 0) / hts.length) * 100;
		const resolvedClass = resolveClusterClass(hts);
		return {
			id: `cluster-${idx}`,
			class: resolvedClass,
			members: hts,
			spread_val: c.spread_val ?? 0,
			conf,
			avg_angle: hts.reduce((a, b) => a + b.normal_dot, 0) / hts.length,
			anchor: [
				hts.reduce((sum, hit) => sum + hit.pos[0], 0) / hts.length,
				hts.reduce((sum, hit) => sum + hit.pos[1], 0) / hts.length,
				hts.reduce((sum, hit) => sum + hit.pos[2], 0) / hts.length
			],
			color: clusterColorForClass(resolvedClass)
		};
	});

	const finalClusters = applyClusterOverrides(
		rawFinalClusters,
		overrides,
		Math.max(0.5, radius * 1.5)
	);
	stats.finalClusters = finalClusters.length;

	return { clusters: finalClusters, stats };
}

type PlacedFixPointLike = { position3D?: unknown; position?: unknown };

export function isClusterPlaced(
	cluster: Pick<TopoCluster, 'anchor'>,
	fixPoints: readonly PlacedFixPointLike[],
	tolerance = 0.1
): boolean {
	return fixPoints.some((fp) => {
		const pos = Array.isArray(fp.position3D) ? fp.position3D : fp.position;
		if (!Array.isArray(pos) || pos.length < 3) return false;
		const dx = Number(pos[0]) - cluster.anchor[0];
		const dy = Number(pos[1]) - cluster.anchor[1];
		const dz = Number(pos[2]) - cluster.anchor[2];
		return (
			Number.isFinite(dx) &&
			Number.isFinite(dy) &&
			Number.isFinite(dz) &&
			Math.hypot(dx, dy, dz) < tolerance
		);
	});
}

export function filterUnplacedClusters<T extends Pick<TopoCluster, 'anchor'>>(
	clusters: readonly T[],
	fixPoints: readonly PlacedFixPointLike[],
	tolerance = 0.1
): T[] {
	if (!fixPoints.length) return [...clusters];
	return clusters.filter((c) => !isClusterPlaced(c, fixPoints, tolerance));
}
