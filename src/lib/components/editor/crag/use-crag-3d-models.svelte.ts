import maplibregl, {
	type CustomLayerInterface,
	type CustomRenderMethodInput,
	type Map as MapLibreMap
} from 'maplibre-gl';
import * as THREE from 'three';
import { loadGltf } from '$lib/assets/js/gltf-loader.ts';
import {
	applyGroundSeamBlendShader,
	buildRockSeamUniforms,
	buildTerrainCarveGridFromObject,
	computeReferencedBoundingBox,
	registerDemCarveTarget,
	unregisterDemCarveTarget,
	updateRockSeamUniforms,
	type RockSeamUniforms,
	type TerrainCarveGrid
} from '$lib/assets/js/dem-carve.ts';
import { fileUrl } from '$lib/api/felslager.ts';
import { getGeometryCenter } from '$lib/assets/js/sector-utils.ts';
import { workspaceNodeDocumentPaths } from '$lib/assets/js/workspace-paths.ts';
import type { CragEditorSession, FelsEntryWorkspace } from '$lib/types/crag';
import type { DraftController } from '../use-draft-editor.svelte';
import {
	applyYawDelta,
	getYawDegrees,
	projectGizmoAxes,
	setYawDegrees,
	type Point2,
	type Point3,
	type ProjectedGizmo
} from './crag-3d-model-math.ts';

type LoadedModelEntry = {
	key: string;
	scene: THREE.Group;
	pivot: THREE.Group;
	minY: number;
	maxY: number;
	seamUniforms?: RockSeamUniforms;
};

type ModelCustomLayer = CustomLayerInterface & {
	camera?: THREE.PerspectiveCamera;
	renderer?: THREE.WebGLRenderer;
	scene?: THREE.Scene;
	rootGroup?: THREE.Group;
};

const EMPTY_GIZMO: ProjectedGizmo = {
	visible: false,
	origin: [0, 0],
	east: [1, 0],
	up: [0, -1],
	north: [0, -1]
};

const LAYER_ID = 'crag-3d-models';
const ROTATION_X_UP = new THREE.Matrix4().makeRotationAxis(new THREE.Vector3(1, 0, 0), Math.PI / 2);

function hasValidLngLat(
	coords: number[] | null | undefined
): coords is [number, number, ...number[]] {
	return (
		Array.isArray(coords) &&
		coords.length >= 2 &&
		Number.isFinite(coords[0]) &&
		Number.isFinite(coords[1]) &&
		(coords[0] !== 0 || coords[1] !== 0)
	);
}

function point3(value: unknown, fallback: Point3): Point3 {
	return Array.isArray(value) &&
		value.length >= 3 &&
		value.slice(0, 3).every((n) => typeof n === 'number' && Number.isFinite(n))
		? [value[0], value[1], value[2]]
		: fallback;
}

function gizmoChanged(a: ProjectedGizmo, b: ProjectedGizmo): boolean {
	if (a.visible !== b.visible) return true;
	if (!a.visible) return false;
	const eps = 0.25;
	return (
		Math.abs(a.origin[0] - b.origin[0]) > eps ||
		Math.abs(a.origin[1] - b.origin[1]) > eps ||
		Math.abs(a.east[0] - b.east[0]) > eps ||
		Math.abs(a.east[1] - b.east[1]) > eps ||
		Math.abs(a.up[0] - b.up[0]) > eps ||
		Math.abs(a.up[1] - b.up[1]) > eps ||
		Math.abs(a.north[0] - b.north[0]) > eps ||
		Math.abs(a.north[1] - b.north[1]) > eps
	);
}

export function useCrag3DModels({
	state,
	draft,
	getMap,
	getActiveTool
}: {
	state: CragEditorSession;
	draft: DraftController;
	getMap: () => MapLibreMap | null;
	getActiveTool: () => string;
}) {
	let gizmo = $state<ProjectedGizmo>(EMPTY_GIZMO);
	let loadingCount = $state(0);
	let modelRevision = $state(0);
	let terrainElevation = $state<number | null>(null);

	const loadedModels = new Map<string, LoadedModelEntry>();
	const loadingKeys = new Map<string, string>();
	const blobKeys = new WeakMap<Blob, string>();
	const carveGridCache = new Map<string, { transformKey: string; grid: TerrainCarveGrid | null }>();
	const registeredCarveIds = new Set<string>();
	const baseTerrainAltitudes = new Map<string, { lng: number; lat: number; alt: number }>();
	let carveRefreshTimer: ReturnType<typeof setTimeout> | null = null;
	let lastCarveSignature = '';
	let nextBlobKey = 1;
	let disposed = false;

	function getBlobKey(blob: Blob): string {
		let key = blobKeys.get(blob);
		if (!key) {
			key = `blob:${nextBlobKey++}`;
			blobKeys.set(blob, key);
		}
		return key;
	}

	function visibleNodes(): FelsEntryWorkspace[] {
		const active = state.getActiveWorkspaceEntry();
		if (!active) return [];
		const list: FelsEntryWorkspace[] = [active, ...(active.childEntries || [])];
		return list.filter((node) => Boolean(node?.clientId));
	}

	function modelSourceForNode(
		node: FelsEntryWorkspace
	): { key: string; blob?: Blob; url?: string } | null {
		if (!node.clientId) return null;
		const ctx = draft.getNodeContext(node.clientId);
		if (ctx?.glbBlob) {
			return { key: getBlobKey(ctx.glbBlob), blob: ctx.glbBlob };
		}
		const path = node.modelSourcePath || node.modelPath;
		if (path) {
			return { key: `path:${path}`, url: fileUrl(path) };
		}
		return null;
	}

	function getNodeCoordinates(node: FelsEntryWorkspace): Point3 | null {
		const topoCoords = node.topo?.coordinates;
		if (hasValidLngLat(topoCoords)) {
			return [topoCoords[0], topoCoords[1], Number(topoCoords[2]) || 0];
		}
		const geomCenter = getGeometryCenter(node.entry?.geometry);
		if (hasValidLngLat(geomCenter)) {
			return [geomCenter[0], geomCenter[1], Number(topoCoords?.[2]) || 0];
		}
		return null;
	}

	function resolveRenderAltitude(
		map: MapLibreMap,
		nodeId: string,
		lngLat: Point2,
		storedAltitude: number,
		entry: Pick<LoadedModelEntry, 'minY' | 'maxY'>
	): number {
		if (storedAltitude !== 0) return storedAltitude;
		const cached = baseTerrainAltitudes.get(nodeId);
		if (
			cached &&
			Math.abs(cached.lng - lngLat[0]) < 1e-6 &&
			Math.abs(cached.lat - lngLat[1]) < 1e-6
		) {
			return cached.alt;
		}
		const terrain = map.queryTerrainElevation(lngLat);
		if (typeof terrain === 'number' && Number.isFinite(terrain) && terrain > 0) {
			const alt = terrain - 0.5 * (entry.minY + entry.maxY);
			baseTerrainAltitudes.set(nodeId, { lng: lngLat[0], lat: lngLat[1], alt });
			return alt;
		}
		return Math.max(0, -entry.minY);
	}

	function applyDemCarve() {
		carveRefreshTimer = null;
		const map = getMap();
		if (disposed || !map) return;

		const hasTerrainSource = Boolean(map.getSource('terrainSource'));
		const nodes = visibleNodes();
		const activeCarveIds = new Set<string>();
		const parts: string[] = [];

		for (const node of nodes) {
			if (!node.clientId) continue;
			const entry = loadedModels.get(node.clientId);
			if (!entry) continue;

			const { rotation, scale } = getNodeTransform(node);
			const transformKey = `${entry.key}|${rotation.map((n) => n.toFixed(4)).join(',')}|${scale.map((n) => n.toFixed(4)).join(',')}`;

			let cached = carveGridCache.get(node.clientId);
			if (!cached || cached.transformKey !== transformKey) {
				entry.pivot.position.set(0, 0, 0);
				entry.pivot.rotation.set(rotation[0], rotation[1], rotation[2]);
				entry.pivot.scale.set(scale[0], scale[1], scale[2]);
				cached = {
					transformKey,
					grid: buildTerrainCarveGridFromObject(entry.pivot)
				};
				carveGridCache.set(node.clientId, cached);
				if (entry.seamUniforms && cached.grid) {
					updateRockSeamUniforms(entry.seamUniforms, cached.grid);
					map.triggerRepaint();
				}
			}

			if (!hasTerrainSource || !cached.grid) continue;
			const coords = getNodeCoordinates(node);
			if (!coords) continue;

			const lngLat: Point2 = [coords[0], coords[1]];
			const renderAlt = resolveRenderAltitude(map, node.clientId, lngLat, coords[2], entry);
			registerDemCarveTarget({
				id: node.clientId,
				lng: coords[0],
				lat: coords[1],
				altitude: renderAlt,
				grid: cached.grid
			});
			activeCarveIds.add(node.clientId);
			registeredCarveIds.add(node.clientId);
			parts.push(
				`${node.clientId}:${coords[0].toFixed(6)},${coords[1].toFixed(6)},${renderAlt.toFixed(2)}:${transformKey}`
			);
		}

		for (const id of [...registeredCarveIds]) {
			if (!activeCarveIds.has(id)) {
				unregisterDemCarveTarget(id);
				registeredCarveIds.delete(id);
				carveGridCache.delete(id);
				baseTerrainAltitudes.delete(id);
			}
		}

		const signature = parts.sort().join(';');
		if (signature === lastCarveSignature) return;
		lastCarveSignature = signature;

		const src = map.getSource('terrainSource') as
			{ tiles?: string[]; setTiles?: (tiles: string[]) => void } | undefined;
		if (src?.tiles && typeof src.setTiles === 'function') {
			src.setTiles([...src.tiles]);
		}
	}

	function scheduleDemCarveRefresh(immediate = false) {
		if (carveRefreshTimer) {
			clearTimeout(carveRefreshTimer);
			carveRefreshTimer = null;
		}
		if (immediate) {
			applyDemCarve();
		} else {
			carveRefreshTimer = setTimeout(applyDemCarve, 180);
		}
	}

	function getNodeTransform(node: FelsEntryWorkspace): { rotation: Point3; scale: Point3 } {
		const ctx = draft.getNodeContext(node.clientId);
		return {
			rotation: point3(ctx?.modelRotation, [0, 0, 0]),
			scale: point3(ctx?.modelScale, [1, 1, 1])
		};
	}

	async function loadModelForNode(
		node: FelsEntryWorkspace,
		source: { key: string; blob?: Blob; url?: string }
	) {
		const nodeId = node.clientId!;
		if (loadedModels.get(nodeId)?.key === source.key) return;
		if (loadingKeys.get(nodeId) === source.key) return;
		loadingKeys.set(nodeId, source.key);
		loadingCount += 1;

		try {
			const file = source.blob ?? (await draft.modelFile(source.url!));
			if (disposed || loadingKeys.get(nodeId) !== source.key) return;
			const gltf = await loadGltf(file);
			if (disposed || loadingKeys.get(nodeId) !== source.key) return;

			const box = computeReferencedBoundingBox(gltf.scene);
			const minY = box.isEmpty() ? 0 : box.min.y;
			const maxY = box.isEmpty() ? 0 : box.max.y;

			const pivot = new THREE.Group();
			pivot.add(gltf.scene);

			const { rotation, scale } = getNodeTransform(node);
			pivot.rotation.set(rotation[0], rotation[1], rotation[2]);
			pivot.scale.set(scale[0], scale[1], scale[2]);
			const initialGrid = buildTerrainCarveGridFromObject(pivot);
			const seamUniforms = initialGrid ? buildRockSeamUniforms(initialGrid) : undefined;
			const transformKey = `${source.key}|${rotation.map((n) => n.toFixed(4)).join(',')}|${scale.map((n) => n.toFixed(4)).join(',')}`;
			carveGridCache.set(nodeId, { transformKey, grid: initialGrid });

			gltf.scene.traverse((child) => {
				if (!(child instanceof THREE.Mesh)) return;
				child.renderOrder = 0;
				child.frustumCulled = false;
				if (child.geometry && !child.geometry.attributes.normal) {
					child.geometry.computeVertexNormals();
				}
				if (!child.material) return;
				const mats = Array.isArray(child.material) ? child.material : [child.material];
				for (const mat of mats) {
					if (!mat || !('roughness' in mat)) continue;
					const stdMat = mat as THREE.MeshStandardMaterial;
					stdMat.side = THREE.FrontSide;
					stdMat.roughness = 0.92;
					stdMat.metalness = 0.04;
					if (seamUniforms) applyGroundSeamBlendShader(stdMat, seamUniforms);
					stdMat.needsUpdate = true;
				}
			});

			loadedModels.get(nodeId)?.seamUniforms?.uRockSeamTex.value.dispose();
			loadedModels.set(nodeId, {
				key: source.key,
				scene: gltf.scene,
				pivot,
				minY,
				maxY,
				seamUniforms
			});
			modelRevision += 1;
			scheduleDemCarveRefresh(true);
			getMap()?.triggerRepaint();
		} catch (error) {
			if (!disposed && loadingKeys.get(nodeId) === source.key)
				console.error('Failed to load 3D model for map layer', source.key, error);
		} finally {
			if (loadingKeys.get(nodeId) === source.key) loadingKeys.delete(nodeId);
			loadingCount = Math.max(0, loadingCount - 1);
		}
	}

	function syncLoadedModels() {
		const nodes = visibleNodes();
		const activeIds = new Set<string>();
		for (const node of nodes) {
			const source = modelSourceForNode(node);
			if (!source || !node.clientId) continue;
			activeIds.add(node.clientId);
			void loadModelForNode(node, source);
		}
		for (const id of [...loadedModels.keys()]) {
			if (!activeIds.has(id)) {
				loadedModels.get(id)?.seamUniforms?.uRockSeamTex.value.dispose();
				loadedModels.delete(id);
				modelRevision += 1;
			}
		}
	}

	const customLayer: ModelCustomLayer = {
		id: LAYER_ID,
		type: 'custom',
		renderingMode: '3d',
		onAdd(
			this: ModelCustomLayer,
			map: MapLibreMap,
			gl: WebGLRenderingContext | WebGL2RenderingContext
		) {
			this.camera = new THREE.PerspectiveCamera();
			this.scene = new THREE.Scene();

			const keyLight = new THREE.DirectionalLight(0xfff7e6, 0.45);
			keyLight.position.set(60, 120, 80);
			this.scene.add(new THREE.HemisphereLight(0xeef4fa, 0x3b4a34, 1.35), keyLight);

			this.rootGroup = new THREE.Group();
			this.scene.add(this.rootGroup);

			this.renderer = new THREE.WebGLRenderer({
				canvas: map.getCanvas(),
				context: gl,
				antialias: true
			});
			this.renderer.autoClear = false;
			this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
			this.renderer.toneMappingExposure = 0.92;
		},
		render(
			this: ModelCustomLayer,
			_gl: WebGLRenderingContext | WebGL2RenderingContext,
			args: CustomRenderMethodInput
		) {
			const map = getMap();
			if (!map || !this.renderer || !this.scene || !this.camera || !this.rootGroup) return;

			const activeNode = state.getActiveWorkspaceEntry();
			const activeId = activeNode?.clientId || null;
			const nodes = visibleNodes();
			const mainMatrix = new THREE.Matrix4().fromArray(args.defaultProjectionData.mainMatrix);
			const container = map.getContainer();
			let nextGizmo = EMPTY_GIZMO;

			this.renderer.resetState();

			for (const node of nodes) {
				if (!node.clientId) continue;
				const entry = loadedModels.get(node.clientId);
				if (!entry) continue;
				const coords = getNodeCoordinates(node);
				if (!coords) continue;

				const lngLat: Point2 = [coords[0], coords[1]];
				const renderAlt = resolveRenderAltitude(map, node.clientId, lngLat, coords[2], entry);
				if (node.clientId === activeId) {
					const sampled = map.queryTerrainElevation(lngLat);
					const rounded =
						typeof sampled === 'number' && Number.isFinite(sampled)
							? Math.round(sampled * 10) / 10
							: null;
					if (rounded !== terrainElevation) terrainElevation = rounded;
				}

				const getMatrixForModel = (
					map as unknown as {
						transform?: {
							getMatrixForModel?: (loc: [number, number], alt?: number) => ArrayLike<number>;
						};
					}
				).transform?.getMatrixForModel;
				let modelMatrix: THREE.Matrix4;
				if (typeof getMatrixForModel === 'function') {
					modelMatrix = new THREE.Matrix4().fromArray(getMatrixForModel(lngLat, renderAlt));
				} else {
					const mercator = maplibregl.MercatorCoordinate.fromLngLat(lngLat, renderAlt);
					const scale = mercator.meterInMercatorCoordinateUnits();
					modelMatrix = new THREE.Matrix4()
						.makeTranslation(mercator.x, mercator.y, mercator.z)
						.scale(new THREE.Vector3(scale, -scale, scale))
						.multiply(ROTATION_X_UP);
				}

				const projection = mainMatrix.clone().multiply(modelMatrix);
				this.camera.projectionMatrix = projection;

				const { rotation, scale: modelScale } = getNodeTransform(node);
				entry.pivot.rotation.set(rotation[0], rotation[1], rotation[2]);
				entry.pivot.scale.set(modelScale[0], modelScale[1], modelScale[2]);

				this.rootGroup.clear();
				this.rootGroup.add(entry.pivot);
				this.renderer.render(this.scene, this.camera);

				if (node.clientId === activeId && getActiveTool() === 'geometry') {
					nextGizmo = projectGizmoAxes(projection, container.offsetWidth, container.offsetHeight);
				}
			}

			if (gizmoChanged(gizmo, nextGizmo)) {
				gizmo = nextGizmo;
			}
		},
		onRemove(this: ModelCustomLayer) {
			this.rootGroup?.clear();
			this.renderer?.dispose();
			this.renderer = undefined;
			this.scene = undefined;
			this.camera = undefined;
			this.rootGroup = undefined;
		}
	};

	function ensureLayer() {
		const map = getMap();
		if (!map) return;
		if (!map.getLayer(LAYER_ID)) {
			map.addLayer(customLayer);
		}
		lastCarveSignature = '';
		syncLoadedModels();
		scheduleDemCarveRefresh(true);
		map.triggerRepaint();
	}

	function triggerRepaint() {
		getMap()?.triggerRepaint();
	}

	function activeNodeWithModel(): FelsEntryWorkspace | null {
		const node = state.getActiveWorkspaceEntry();
		if (!node?.clientId) return null;
		return modelSourceForNode(node) ? node : null;
	}

	function ensureNodeTopoDirty(node: FelsEntryWorkspace) {
		const topoPath = workspaceNodeDocumentPaths(node).topo;
		if (!node.dirtyPaths.includes(topoPath)) node.dirtyPaths.push(topoPath);
	}

	function setActiveCoordinates(lng: number, lat: number, altitude?: number) {
		const node = state.getActiveWorkspaceEntry();
		if (!node) return;
		if (!Number.isFinite(lng) || !Number.isFinite(lat)) return;
		node.topo ||= { routes: [] };
		const currentAlt =
			altitude !== undefined && Number.isFinite(altitude)
				? altitude
				: Number(node.topo.coordinates?.[2]) || 0;
		node.topo.coordinates = [lng, lat, currentAlt];
		ensureNodeTopoDirty(node);

		if (node.entry && (!node.entry.geometry || node.entry.geometry.type === 'Point')) {
			node.entry.geometry = { type: 'Point', coordinates: [lng, lat] };
			const entryPath = workspaceNodeDocumentPaths(node).entry;
			if (!node.dirtyPaths.includes(entryPath)) node.dirtyPaths.push(entryPath);
		}
		scheduleDemCarveRefresh();
		triggerRepaint();
	}

	function setActiveAltitude(altitude: number) {
		const node = state.getActiveWorkspaceEntry();
		if (!node || !Number.isFinite(altitude)) return;
		const coords = getNodeCoordinates(node);
		if (!coords) return;
		setActiveCoordinates(coords[0], coords[1], altitude);
	}

	function snapToTerrain() {
		const map = getMap();
		const node = state.getActiveWorkspaceEntry();
		if (!map || !node) return false;
		const coords = getNodeCoordinates(node);
		if (!coords) return false;
		const sampled = map.queryTerrainElevation([coords[0], coords[1]]);
		if (typeof sampled !== 'number' || !Number.isFinite(sampled)) return false;
		setActiveCoordinates(coords[0], coords[1], Math.round(sampled * 10) / 10);
		return true;
	}

	function moveToMapCenter() {
		const map = getMap();
		const node = state.getActiveWorkspaceEntry();
		if (!map || !node) return;
		const center = map.getCenter();
		const sampled = map.queryTerrainElevation([center.lng, center.lat]);
		const alt =
			typeof sampled === 'number' && Number.isFinite(sampled)
				? Math.round(sampled * 10) / 10
				: Number(node.topo?.coordinates?.[2]) || 0;
		setActiveCoordinates(center.lng, center.lat, alt);
	}

	function setActiveRotation(rotation: Point3) {
		const node = state.getActiveWorkspaceEntry();
		if (!node?.clientId) return;
		draft.patchNodeContext(node.clientId, { modelRotation: rotation });
		scheduleDemCarveRefresh();
		triggerRepaint();
	}

	function applyActiveYaw(initialRotation: Point3, deltaRadians: number) {
		setActiveRotation(applyYawDelta(initialRotation, deltaRadians));
	}

	function setActiveYawDegrees(yawDegrees: number) {
		const node = state.getActiveWorkspaceEntry();
		if (!node?.clientId || !Number.isFinite(yawDegrees)) return;
		const { rotation } = getNodeTransform(node);
		setActiveRotation(setYawDegrees(rotation, yawDegrees));
	}

	function setActiveUniformScale(scale: number) {
		const node = state.getActiveWorkspaceEntry();
		if (!node?.clientId || !Number.isFinite(scale) || scale <= 0) return;
		draft.patchNodeContext(node.clientId, { modelScale: [scale, scale, scale] });
		scheduleDemCarveRefresh();
		triggerRepaint();
	}

	function resetTransform() {
		const node = state.getActiveWorkspaceEntry();
		if (!node?.clientId) return;
		const { rotation } = getNodeTransform(node);
		draft.patchNodeContext(node.clientId, {
			modelRotation: setYawDegrees(rotation, 0),
			modelScale: [1, 1, 1]
		});
		scheduleDemCarveRefresh();
		triggerRepaint();
	}

	function focusActiveModelIn3D() {
		const map = getMap();
		const node = state.getActiveWorkspaceEntry();
		if (!map || !node) return;
		const coords = getNodeCoordinates(node);
		if (!coords) return;
		map.easeTo({
			center: [coords[0], coords[1]],
			zoom: Math.max(map.getZoom(), 18),
			pitch: Math.max(map.getPitch(), 55),
			duration: 600
		});
	}

	function cleanup() {
		disposed = true;
		if (carveRefreshTimer) {
			clearTimeout(carveRefreshTimer);
			carveRefreshTimer = null;
		}
		for (const id of registeredCarveIds) unregisterDemCarveTarget(id);
		registeredCarveIds.clear();
		carveGridCache.clear();
		baseTerrainAltitudes.clear();
		for (const entry of loadedModels.values()) {
			entry.seamUniforms?.uRockSeamTex.value.dispose();
		}
		loadedModels.clear();
		loadingKeys.clear();
	}

	return {
		get gizmo() {
			return gizmo;
		},
		get loadingCount() {
			return loadingCount;
		},
		get modelRevision() {
			return modelRevision;
		},
		get terrainElevation() {
			return terrainElevation;
		},
		get hasActiveModel() {
			void draft.contextRevision;
			return Boolean(activeNodeWithModel());
		},
		get activeCoordinates(): Point3 | null {
			const node = state.getActiveWorkspaceEntry();
			return node ? getNodeCoordinates(node) : null;
		},
		get activeRotation(): Point3 {
			void draft.contextRevision;
			const node = state.getActiveWorkspaceEntry();
			return node ? getNodeTransform(node).rotation : [0, 0, 0];
		},
		get activeYawDegrees(): number {
			void draft.contextRevision;
			const node = state.getActiveWorkspaceEntry();
			return node ? getYawDegrees(getNodeTransform(node).rotation) : 0;
		},
		get activeUniformScale(): number {
			void draft.contextRevision;
			const node = state.getActiveWorkspaceEntry();
			return node ? getNodeTransform(node).scale[0] : 1;
		},
		ensureLayer,
		syncLoadedModels,
		triggerRepaint,
		setActiveCoordinates,
		setActiveAltitude,
		snapToTerrain,
		moveToMapCenter,
		setActiveRotation,
		applyActiveYaw,
		setActiveYawDegrees,
		setActiveUniformScale,
		resetTransform,
		focusActiveModelIn3D,
		cleanup
	};
}
