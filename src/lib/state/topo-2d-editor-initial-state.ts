import { Vector3 } from 'three';
import type { FixPoint, FelsTopoDocument, Route, TextLabel } from '@vorstieg/fels-types/types';
import type { OutlineDraft } from '$lib/assets/js/outline-geometry.ts';
import type {
	ClusterOverride,
	ClusteringHit,
	DetectionRay,
	TopoCluster
} from './clustering-types.ts';
import type { TopoDrawingTarget } from './topo-drawing-target.ts';

export type CustomTopoIcon = {
	id: string;
	name: string;
	icon: string;
	width: number;
	height: number;
};

export type TopoOverlayImage = {
	id: string;
	name: string;
	src: string;
	position2D: [number, number];
	width: number;
	height: number;
	rotation2D?: number;
	scale2D?: number;
	scaleX2D?: number;
	scaleY2D?: number;
	opacity?: number;
	placement?: 'behind' | 'above';
	visible?: boolean;
	locked?: boolean;
};

export type Topo2DEditorDocument = Pick<
	FelsTopoDocument,
	| 'id'
	| 'description'
	| 'tags'
	| 'image2D'
	| 'backgroundFit'
	| 'imageAspectRatio'
	| 'wallAzimuth'
	| 'date'
	| 'updated'
	| 'author'
	| 'coordinates'
	| 'paths'
> & {
	backgroundFit?: 'contain' | 'cover';
	routes: Route[];
	fixPoints: FixPoint[];
	outlines: OutlineDraft[];
	textLabels: TextLabel[];
	customIcons?: CustomTopoIcon[];
	overlayImages?: TopoOverlayImage[];
};

export interface Topo2DEditorDrafts {
	route: { points: number[][]; fixPointIds: Array<string | number>; mode: string };
	multipitch: {
		points: number[][];
		fixPointIds: Array<string | number>;
		target: { routeId: string | number; pitchId?: string | number } | null;
	};
	outline: {
		points: number[][];
		temporaryPoints: number[][];
		preview: OutlineDraft['shape'] | null;
		brushPoints: number[][];
		brushOutlinePoints: number[][];
		mode: string | null;
	};
	text: { id: string | number | null; value: string; originalValue: string; isNew: boolean };
	pathEdit: {
		target: unknown | null;
		points: number[][];
		selectedPointIndex: number | null;
	};
}

export type Topo2DLayerKey = 'background' | 'images' | 'outlines' | 'routes' | 'symbols' | 'text';
export type Topo2DLayerState = { visible: boolean; locked: boolean };
export type Topo2DLayers = Record<Topo2DLayerKey, Topo2DLayerState>;

export function createInitialTopo2DLayers(): Topo2DLayers {
	return {
		background: { visible: true, locked: false },
		images: { visible: true, locked: false },
		outlines: { visible: true, locked: false },
		routes: { visible: true, locked: false },
		symbols: { visible: true, locked: false },
		text: { visible: true, locked: false }
	};
}

export interface Topo2DEditorUi {
	workspace: string | null;
	editorMode: '2d' | '3d';
	has3DTopoAvailable: boolean;
	entryPath: string | null;
	topoFileName: string | null;
	name: string;
	modelOffset: [number, number, number];
	modelRotation: [number, number, number];
	modelScale: [number, number, number];
	scale: number;
	canvasAspectRatio: number;
	activeTool: string;
	selectedSymbol: string;
	selectedOutlineStyle: string;
	snapRoutesToAnchors: boolean;
	snapRoutesToVertices: boolean;
	backgroundOpacity: number;
	previewMode: boolean;
	layers: Topo2DLayers;
	drawingTarget: TopoDrawingTarget | null;
	mobileSelectionMode: boolean;
	isShiftPressed: boolean;
	selectedRouteId: string | number | null;
	selectedPathId: string | number | null;
	selectedPitchId: string | number | null;
	selectedVariantId: string | number | null;
	selectedOutlineId: string | number | null;
	selectedFixpointId: string | number | null;
	selectedTextLabelId: string | number | null;
	selectedImageId: string | number | null;
}

export interface Topo2DEditorClustering {
	radius: number;
	minConfidence: number;
	maxEdgeDist: number;
	minAngleCos: number;
	maxCamDist: number;
	minViewSpread: number;
	minObservations: number;
	initializedHits: number;
	detectionRays: DetectionRay[];
	rawHits: ClusteringHit[];
	clusters: TopoCluster[];
	clusterOverrides: ClusterOverride[];
	selectedClusterId: string | number | null;
	lockedClusterId: string | number | null;
	cropsMap: Record<string, string>;
	cameraPositions: Record<string, [number, number, number]>;
	gpsData: Record<string, TopoGpsPosition>;
	registrationCsv: string | null;
	showRawHits: boolean;
	showAnnotations: boolean;
	showCameraTrail: boolean;
	showDebugRays: boolean;
	stats: {
		totalHits: number;
		confCut: number;
		edgeCut: number;
		angleCut: number;
		distCut: number;
		finalHits: number;
		initialClusters: number;
		spreadCut: number;
		obsCut: number;
		finalClusters: number;
	};
}

export interface TopoGpsPosition {
	latitude: number;
	longitude: number;
	abs_alt?: number;
	rel_alt?: number;
}

export interface Topo2DEditorTransientState {
	modelUrl: string | null;
	glbBlob: Blob | File | null;
	modelRevision: number;
	targetCameraPosition: Vector3;
	targetControlsTarget: Vector3;
}

export function createInitialTopo(
	topo: Partial<FelsTopoDocument | Topo2DEditorDocument> = {
		description: '',
		tags: [],
		date: '',
		updated: '',
		coordinates: [0, 0, 0],
		image2D: null,
		imageAspectRatio: 1.5,
		backgroundFit: 'contain'
	}
): Topo2DEditorDocument {
	const { customIcons: rawCustomIcons, overlayImages: rawOverlayImages, ...rest } = topo;
	const customIcons = rawCustomIcons?.map((item) => ({
		id: item.id,
		name: item.name || item.id,
		icon: item.icon,
		width: item.width ?? 24,
		height: item.height ?? 24
	}));
	const overlayImages = rawOverlayImages?.map((item) => ({
		...item,
		name: item.name || item.id
	}));
	return {
		...rest,
		routes: rest.routes ?? [],
		fixPoints: rest.fixPoints ?? [],
		outlines: (rest.outlines ?? []) as OutlineDraft[],
		textLabels: rest.textLabels ?? [],
		...(customIcons ? { customIcons } : {}),
		...(overlayImages ? { overlayImages } : {})
	};
}

export function createInitialClustering(): Topo2DEditorClustering {
	return {
		radius: 0.2,
		minConfidence: 0.23,
		maxEdgeDist: 1,
		minAngleCos: 0.66,
		maxCamDist: 50,
		minViewSpread: 0.4,
		minObservations: 4,
		initializedHits: 0,
		detectionRays: [],
		rawHits: [],
		clusters: [],
		clusterOverrides: [],
		selectedClusterId: null,
		lockedClusterId: null,
		cropsMap: {},
		cameraPositions: {},
		gpsData: {},
		registrationCsv: null,
		showRawHits: false,
		showAnnotations: false,
		showCameraTrail: false,
		showDebugRays: true,
		stats: {
			totalHits: 0,
			confCut: 0,
			edgeCut: 0,
			angleCut: 0,
			distCut: 0,
			finalHits: 0,
			initialClusters: 0,
			spreadCut: 0,
			obsCut: 0,
			finalClusters: 0
		}
	};
}

export function createInitialTopo2DEditorDrafts(): Topo2DEditorDrafts {
	return {
		route: { points: [], fixPointIds: [], mode: 'route' },
		multipitch: { points: [], fixPointIds: [], target: null },
		outline: {
			points: [],
			temporaryPoints: [],
			preview: null,
			brushPoints: [],
			brushOutlinePoints: [],
			mode: null
		},
		text: { id: null, value: '', originalValue: '', isNew: false },
		pathEdit: { target: null, points: [], selectedPointIndex: null }
	};
}

export function createInitialTopo2DEditorUi(): Topo2DEditorUi {
	return {
		workspace: null,
		editorMode: '3d',
		has3DTopoAvailable: false,
		entryPath: null,
		topoFileName: null,
		name: '',
		modelOffset: [0, 0, 0],
		modelRotation: [0, 0, 0],
		modelScale: [1, 1, 1],
		scale: 1,
		canvasAspectRatio: 1.5,
		activeTool: 'select',
		selectedSymbol: 'bolt',
		selectedOutlineStyle: 'rock',
		snapRoutesToAnchors: false,
		snapRoutesToVertices: true,
		backgroundOpacity: 1,
		previewMode: false,
		layers: createInitialTopo2DLayers(),
		drawingTarget: null,
		mobileSelectionMode: false,
		isShiftPressed: false,
		selectedRouteId: null,
		selectedPathId: null,
		selectedPitchId: null,
		selectedVariantId: null,
		selectedOutlineId: null,
		selectedFixpointId: null,
		selectedTextLabelId: null,
		selectedImageId: null
	};
}

export function createInitialTopo2DEditorTransientState(): Topo2DEditorTransientState {
	return {
		modelUrl: null,
		glbBlob: null,
		modelRevision: 0,
		targetCameraPosition: new Vector3(0, 1, 5),
		targetControlsTarget: new Vector3(0, 0, 0)
	};
}
