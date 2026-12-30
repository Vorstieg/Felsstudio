<script lang="ts">
	import { _ } from 'svelte-i18n';
	import { onMount, untrack } from 'svelte';
	import maplibregl from 'maplibre-gl';
	import type {
		GeoJSONSource,
		Map as MapLibreMap,
		MapMouseEvent,
		Marker,
		PointLike
	} from 'maplibre-gl';
	import 'maplibre-gl/dist/maplibre-gl.css';
	import * as turf from '@turf/turf';
	import { snapToNearestWay } from '../track/track-snapping.ts';
	import {
		createCragEditorSession,
		createImageToken,
		provideCragEditorSession
	} from '$lib/state/crag-session.svelte.ts';
	import { provideCragEditorTools } from '$lib/state/crag-controller-context.svelte.ts';
	import { viewport } from '$lib/state/viewport.svelte.ts';
	import { base } from '$app/paths';
	import { goto } from '$app/navigation';

	import CragEditorMap from '$lib/components/editor/crag/CragEditorMap.svelte';
	import CragEditorLayout from '$lib/components/editor/crag/CragEditorLayout.svelte';
	import CragModel3DGizmo from '$lib/components/editor/crag/CragModel3DGizmo.svelte';
	import RouteDetailModal from '$lib/components/editor/crag/RouteDetailModal.svelte';
	import { useCrag3DModels } from '$lib/components/editor/crag/use-crag-3d-models.svelte.ts';
	import { publishDraftModels, publishTopoDocument } from '$lib/assets/js/publish-draft-assets';
	import { writeJson } from '$lib/api/felslager';
	import type { FelsTopoDocument } from '@vorstieg/fels-types/types';
	import { authState } from '$lib/api/auth.svelte.ts';
	import { useDraftEditor, cragDraftAdapter } from '../use-draft-editor.svelte';
	import { Topo } from '$lib/assets/js/topo-paths.ts';
	import { workspaceNodeDocumentPaths } from '$lib/assets/js/workspace-paths.ts';
	import { loadFelsEntryWorkspaceDetails } from '$lib/assets/js/load-crag-editor-entry.ts';
	import { saveCragWorkspace } from '$lib/assets/js/save-crag-workspace.ts';
	import {
		addEquipment,
		removeEquipment
	} from '$lib/components/editor/crag/crag-editor-equipment.ts';
	import { createCragTrackPersistence } from './create-crag-track-persistence.ts';
	import { useCragTrackEditor } from '$lib/components/editor/crag/use-crag-track-editor.svelte.ts';
	import type { RoutePathTarget } from './crag-track-types.ts';
	import { createCragRouteTool } from '$lib/components/editor/crag/CragRouteTool.svelte.ts';
	import type { CragSelection } from '$lib/components/editor/crag/crag-route-types.ts';
	import { createCragSelectTool } from '$lib/components/editor/crag/CragSelectTool.svelte.ts';
	import { createCragSectorTool } from '$lib/components/editor/crag/CragSectorTool.svelte.ts';
	import { useCragGeometryEditor } from '$lib/components/editor/crag/use-crag-geometry-editor.svelte.ts';
	import { useCragSectorMarkers } from '$lib/components/editor/crag/use-crag-sector-markers.svelte.ts';
	import { useCragAccessEditor } from '$lib/components/editor/crag/use-crag-access-editor.svelte.ts';
	import {
		createIconMarkerElement,
		ensureCragEditorLayers,
		syncFlightPlanPreview
	} from '$lib/components/editor/crag/crag-editor-map.ts';
	import type { FlightPlan } from '$lib/assets/js/flight-plan-types.ts';
	import { buildEditorFeatureCollection } from '$lib/components/editor/crag/crag-editor-data.ts';
	import { getPrimaryPathRole } from '$lib/components/editor/crag/route-path-roles.ts';
	import { getMapHitRadius, getMapMarkerSize } from '$lib/assets/js/mobile-utils.ts';
	import { createRouteEditController } from './route-editing.ts';
	import { getGeometryCenter } from '$lib/assets/js/sector-utils.ts';

	type Point2 = [number, number];
	type Selection = CragSelection;
	type RoutePathDraft = RoutePathTarget;
	let {
		inspectorShadow = true,
		entryPath = null
	}: { inspectorShadow?: boolean; entryPath?: string | null } = $props();

	const cragEditorState = provideCragEditorSession(createCragEditorSession());

	// Layout flags
	let isExpanded = $derived(viewport.isExpanded);

	const initialUrlParams =
		typeof window !== 'undefined' ? new URL(window.location.href).searchParams : null;
	const requestedStyle = initialUrlParams?.get('style');
	const requestedTool = initialUrlParams?.get('tool');

	let map = $state<MapLibreMap | null>(null);
	let cragMarker: Marker | null = null;
	let mapStyle = $state<'transport' | 'satellite' | 'terrain'>(
		requestedStyle === 'satellite' || requestedStyle === 'terrain' || requestedStyle === 'transport'
			? requestedStyle
			: 'transport'
	);
	let isMapLoaded = $state(false);
	let pendingFocusModel3D = $state(requestedTool === 'geometry' && requestedStyle === 'satellite');
	let saveStatus = $state<'idle' | 'saving' | 'success' | 'error'>('idle');
	let saveError = $state('');

	let activeTool = $state('select'); // 'select' | 'geometry' | 'transit' | 'parking' | 'hut' | 'track'
	let toolOptionsOpen = $state(false);
	let activeTab = $state('info'); // 'info' | 'registry'
	let selectedObject = $state<Selection | null>(null);
	// Preview state is replaced whenever the user generates another mission.
	let flightPlan = $state<FlightPlan | null>(null);
	let routeTool: ReturnType<typeof createCragRouteTool>;
	let geometryEditor: ReturnType<typeof useCragGeometryEditor>;
	let activeWorkspace = $derived(cragEditorState.getActiveWorkspaceEntry());
	let activeEntry = $derived(activeWorkspace?.entry || null);
	let activeSectors = $derived(activeWorkspace?.childEntries || []);
	let activeAccess = $derived(
		activeWorkspace?.access || { type: 'FeatureCollection', version: 1, features: [] }
	);
	let workspaceTopos = $derived.by(() =>
		[activeWorkspace, ...activeSectors].flatMap((node) =>
			node?.entry?.properties.id && node.topo
				? [
						{
							node,
							path: workspaceNodeDocumentPaths(node).topo,
							data: node.topo
						}
					]
				: []
		)
	);

	let selectedRouteEntry = $derived.by(() => {
		const selection = selectedObject;
		if (selection?.type !== 'route') return null;
		return (
			workspaceTopos
				.flatMap((document) => (document.data?.routes || []).map((route) => ({ document, route })))
				.find(({ document, route }) => `${document.path}:${route.id}` === selection.key) ?? null
		);
	});
	let routeEditDraft = $state<RoutePathDraft | null>(null);
	let areTrackViewportSyncHandlersReady = false;
	let suppressNextMapClick = false;
	let cragMarkerDragging = false;
	let cragMarkerDragged = false;

	const trackEditor = useCragTrackEditor({
		persistence: createCragTrackPersistence(cragEditorState, {
			save: (target, segments) => routeTool.saveRouteSegments(target, segments),
			join: (base, append, coordinates, name) =>
				routeTool.joinRoutePaths({ base, candidate: append, points: coordinates, name }),
			remove: (target) =>
				routeTool.deleteRoutePath(target.documentPath, target.pathId, target.pathIndex ?? null)
		}),
		getMap: () => map,
		getActiveTool: () => activeTool,
		setActiveTool: (value) => (activeTool = value),
		setActiveTab: (value) => (activeTab = value),
		getRoutePathTarget: () => routeEditDraft,
		onShowOptions: () => {
			toolOptionsOpen = true;
		},
		onTransitionBlocked: () => {
			toolOptionsOpen = true;
		},
		onRoutePathDrawingEnd: () => (routeEditDraft = null),
		onPathFinished: () => selectObject(null),
		onPathCancelled: () => selectObject(null),
		onTrackPointDragStart: () => syncEditorData(),
		onTrackPointDragEnd: () => syncEditorData()
	});

	const routeEditController = createRouteEditController<Selection, RoutePathTarget>({
		getSelection: () => selectedObject,
		requestLeave: (next) => {
			trackEditor.requestLeave(next);
		},
		setSelection: (value) => {
			selectedObject = value;
		},
		setDraft: (value) => {
			routeEditDraft = value;
		}
	});

	async function activateWorkspaceEntry(target: string) {
		if (!target || !cragEditorState.workspace) return;
		try {
			await loadFelsEntryWorkspaceDetails(cragEditorState.workspace, target);
		} catch (error) {
			saveStatus = 'error';
			saveError = $_('editor.load_entry_failed', {
				values: { target, reason: error instanceof Error ? error.message : String(error) }
			});
			return false;
		}
		saveError = '';
		if (!cragEditorState.getWorkspaceEntry(target)?.entry)
			cragEditorState.materializeWorkspaceEntry(target);
		cragEditorState.activeWorkspaceEntryPath = target;
		cragEditorState.setActiveMetadataTarget(target);
		return true;
	}

	async function selectObject(value: Selection | null) {
		if (trackEditor.sessionActive && JSON.stringify(value) !== JSON.stringify(selectedObject)) {
			trackEditor.requestLeave(() => {
				void selectObject(value);
			});
			return;
		}
		if (value?.type === 'entry') {
			if (typeof value.key !== 'string' || !(await activateWorkspaceEntry(value.key))) return;
			activeTab = 'info';
		}
		routeEditController.selectObject(value);
	}

	function enterGeometryTool() {
		geometryEditor?.clearSelection();
		activeTool = 'geometry';
		toolOptionsOpen = true;
	}

	async function selectMetadataTarget(
		target: string | null,
		{ focus = true, edit = false }: { focus?: boolean; edit?: boolean } = {}
	) {
		if (!target) return;
		await selectObject({ type: 'entry', key: target });
		geometryEditor?.clearSelection();
		if (edit) {
			activeTool = 'geometry';
			toolOptionsOpen = true;
		}
		if (focus) geometryEditor?.focusTarget(target);
	}

	const startRoutePathDraft = (value: RoutePathTarget | null) => {
		routeEditDraft = value;
	};
	let currentTrackPoints = $derived(trackEditor.currentTrackPoints);
	let trackDraftMode = $derived(trackEditor.trackDraftMode);
	let activeTrackTarget = $derived(trackEditor.activeTrackTarget);
	let selectedTrackPointIndexes = $derived(trackEditor.selectedTrackPointIndexes);

	const addTrackPoint = trackEditor.addTrackPoint;
	const startRoutingDraft = trackEditor.startRoutingDraft;
	const editTrack = (...args: Parameters<typeof trackEditor.editTrack>) => {
		toolOptionsOpen = true;
		return trackEditor.editTrack(...args);
	};
	const editRoutePathTrack = (...args: Parameters<typeof trackEditor.editRoutePath>) => {
		toolOptionsOpen = true;
		return trackEditor.editRoutePath(...args);
	};
	const cancelTrackEdit = trackEditor.cancelTrackEdit;

	const accessEditor = useCragAccessEditor({
		state: cragEditorState,
		getMap: () => map,
		getIsMapLoaded: () => isMapLoaded,
		getActiveTool: () => activeTool
	});
	let detectedAssets = $derived(accessEditor.detectedAssets);
	let isDetectionLoading = $derived(accessEditor.isDetectionLoading);
	let isDetectionZoomLimited = $derived(accessEditor.isDetectionZoomLimited);
	const addDetectedAsset = accessEditor.addDetectedAsset;
	const addTransitPoint = accessEditor.addTransitPoint;
	const addParkingPoint = accessEditor.addParkingPoint;
	const addHutPoint = accessEditor.addHutPoint;

	const sectorTool = createCragSectorTool({
		state: cragEditorState,
		getMap: () => map,
		getSelection: () => selectedObject,
		selectObject,
		setActiveTool: (value) => (activeTool = value),
		setActiveTab: (value) => (activeTab = value)
	});

	geometryEditor = useCragGeometryEditor({
		state: cragEditorState,
		getMap: () => map,
		getActiveTool: () => activeTool,
		setSuppressNextMapClick: (value) => (suppressNextMapClick = value)
	});
	const sectorMarkers = useCragSectorMarkers({
		state: cragEditorState,
		getMap: () => map,
		getActiveTool: () => activeTool,
		getSelection: () => selectedObject,
		selectObject,
		setActiveTab: (value) => (activeTab = value),
		onEditGeometry: enterGeometryTool
	});
	const syncSectorMarkers = () => sectorMarkers.sync();

	routeTool = createCragRouteTool({
		state: cragEditorState,
		getSelection: () => selectedObject,
		selectObject,
		getRouteDraft: () => routeEditDraft,
		cancelTrackEdit,
		startRouteDraft: startRoutePathDraft,
		startRoutingDraft,
		editRoutePathTrack,
		setActiveTool: (value) => (activeTool = value),
		requestTrackTransition: (action) => {
			trackEditor.requestLeave(action);
		}
	});

	const selectTool = createCragSelectTool({
		getMap: () => map,
		selectObject,
		setActiveTab: (value) => (activeTab = value),
		getRouteDocuments: () => workspaceTopos,
		onEditRoutePath: (path, routeId, pathId) => routeTool.editRoutePath(path, routeId, pathId),
		onEditTrack: editTrack,
		onEditGeometry: enterGeometryTool
	});

	const draft = useDraftEditor({
		mode: 'crag',
		entryPath: untrack(() => entryPath),
		adapter: cragDraftAdapter(cragEditorState),
		prepareTrackForReview: () => {
			if (!trackEditor.sessionActive) return { autoFinalizedTrack: false };
			const hadValidChanges = trackEditor.isDirty && trackEditor.currentTrackPoints.length >= 2;
			if (trackEditor.requestLeave(() => {})) {
				return { autoFinalizedTrack: hadValidChanges };
			}
			return {
				autoFinalizedTrack: false,
				blockedMessage: trackEditor.message
					? $_(trackEditor.message)
					: $_('track.completeOperation'),
				discardTrack: () => {
					trackEditor.cancelTrackEdit();
				}
			};
		},
		beforeReview: () => {
			if (!trackEditor.requestLeave(() => {})) throw new Error($_(trackEditor.message));
			if (cragEditorState.hierarchyErrors.length)
				throw new Error(cragEditorState.hierarchyErrors[0].message);
		},
		onReady: () => {
			selectedObject = { type: 'entry', key: cragEditorState.activeWorkspaceEntryPath! };
			const workspace = cragEditorState.getActiveWorkspaceEntry();
			if (requestedTool === 'geometry') {
				activeTool = 'geometry';
				toolOptionsOpen = true;
				if (typeof window !== 'undefined') {
					const cleanUrl = new URL(window.location.href);
					cleanUrl.searchParams.delete('tool');
					cleanUrl.searchParams.delete('style');
					window.history.replaceState(window.history.state, '', cleanUrl);
				}
			} else if (!entryPath && !workspace?.sourcePath && !workspace?.entry?.properties?.name) {
				activeTool = 'geometry';
				toolOptionsOpen = isExpanded;
			}
		}
	});

	const model3DEditor = useCrag3DModels({
		state: cragEditorState,
		draft,
		getMap: () => map,
		getActiveTool: () => activeTool
	});

	function visibleDrawingPointIndexes(points: Point2[]): number[] {
		const bounds = map?.getBounds?.();
		if (!bounds) return [];
		const indexes: number[] = [];
		for (let index = 0; index < points.length; index += 1) {
			if (bounds.contains(points[index])) indexes.push(index);
		}
		return indexes;
	}

	function initTrackViewportSyncHandlers() {
		if (!map || areTrackViewportSyncHandlersReady) return;
		areTrackViewportSyncHandlersReady = true;
		for (const event of ['moveend', 'zoomend', 'resize']) map.on(event, syncEditorData);
	}

	onMount(() => {
		const handleKeyDown = (event: KeyboardEvent) => {
			trackEditor.handleKeyDown(event);
		};

		window.addEventListener('keydown', handleKeyDown);
		return () => {
			window.removeEventListener('keydown', handleKeyDown);
			trackEditor.cleanup();
			geometryEditor.cleanup();
			sectorMarkers.cleanup();
			accessEditor.cleanup();
			model3DEditor.cleanup();
		};
	});

	async function handleMapClick(e: MapMouseEvent) {
		if (!map) return;
		if (trackEditor.handleMapClick(e)) return;
		if (suppressNextMapClick) {
			suppressNextMapClick = false;
			return;
		}

		if (activeTool === 'select') {
			selectTool.handleMapClick(e);
			return;
		}

		if (activeTool === 'geometry') {
			geometryEditor.handleMapClick(e);
			return;
		}

		if (map.getLayer('detection-points')) {
			const hitRadius = getMapHitRadius(30);
			const bbox = [
				[e.point.x - hitRadius, e.point.y - hitRadius],
				[e.point.x + hitRadius, e.point.y + hitRadius]
			];
			const features = map.queryRenderedFeatures(bbox as [PointLike, PointLike], {
				layers: ['detection-points']
			});
			if (features.length > 0) {
				const distanceTo = (feature: (typeof features)[number]) =>
					feature.geometry.type === 'Point'
						? turf.distance(
								turf.point(e.lngLat.toArray()),
								turf.point(feature.geometry.coordinates)
							)
						: Infinity;
				const closest = features.reduce((prev, curr) => {
					const prevDist = distanceTo(prev);
					const currDist = distanceTo(curr);
					return currDist < prevDist ? curr : prev;
				});
				const assetId = closest.properties.id;
				const asset = detectedAssets.find((a) => a.id === assetId);
				if (asset) {
					addDetectedAsset(asset);
					return;
				}
			}
		}

		let lngLat: Point2 = [e.lngLat.lng, e.lngLat.lat];
		if (activeTool === 'track' && trackDraftMode === 'routing') {
			lngLat = snapToNearestWay(map, e.point, lngLat);
		}

		if (activeTool === 'transit') {
			addTransitPoint(lngLat);
		} else if (activeTool === 'parking') {
			addParkingPoint(lngLat);
		} else if (activeTool === 'hut') {
			addHutPoint(lngLat);
		} else if (activeTool === 'track') {
			await addTrackPoint(lngLat);
		}
	}

	$effect(() => {
		const target = cragEditorState.activeMetadataTarget;
		if (selectedObject?.type === 'entry' && target && selectedObject.key !== target)
			selectedObject = { type: 'entry', key: target };
	});

	$effect(() => {
		if (!isMapLoaded || !map) return;
		syncEditorData();
		JSON.stringify(cragEditorState.activeMetadataTarget);
		JSON.stringify(cragEditorState.getMetadataTarget()?.geometry || null);
		const tool = activeTool;
		untrack(() => {
			geometryEditor.syncDrawing();
			sectorMarkers.syncInteractivity();
			const currentCenter = getGeometryCenter(activeEntry?.geometry);
			if (cragMarker) {
				if (currentCenter && !cragMarkerDragging) cragMarker.setLngLat(currentCenter);
				cragMarker.setDraggable(tool === 'geometry');
				const markerEl = cragMarker.getElement();
				markerEl.classList.toggle('cursor-grab', tool === 'geometry');
				markerEl.classList.toggle('cursor-pointer', tool === 'select');
				markerEl.classList.toggle('pointer-events-none', tool !== 'select' && tool !== 'geometry');
			}
		});
	});

	$effect(() => {
		if (!isMapLoaded || !map) return;
		JSON.stringify(activeSectors);
		JSON.stringify(workspaceTopos);
		selectedObject;
		untrack(() => {
			syncSectorMarkers();
			syncEditorData();
			geometryEditor.syncDrawing();
		});
	});

	$effect(() => {
		const tool = activeTool;
		if (tool === 'parking' || tool === 'transit' || tool === 'hut') {
			untrack(() => accessEditor.startNearbyAssetScan(tool));
		} else {
			untrack(() => accessEditor.clearDetectedAssets());
		}
	});

	$effect(() => {
		if (!isMapLoaded || !map) return;
		accessEditor.syncDetectionHighlights();
	});

	$effect(() => {
		if (!isMapLoaded || !map) return;
		void activeWorkspace;
		void activeSectors;
		void draft.contextRevision;
		void activeTool;
		untrack(() => {
			model3DEditor.syncLoadedModels();
			model3DEditor.triggerRepaint();
			if (pendingFocusModel3D) {
				pendingFocusModel3D = false;
				model3DEditor.focusActiveModelIn3D();
			}
		});
	});

	function centerMapOnUser() {
		if (!navigator.geolocation || !map) return;
		const activeMap = map;
		navigator.geolocation.getCurrentPosition(
			(position) => {
				const coordinates: Point2 = [position.coords.longitude, position.coords.latitude];
				activeMap.easeTo({
					center: coordinates,
					zoom: Math.max(activeMap.getZoom(), 15),
					duration: 500
				});
			},
			() => {},
			{ enableHighAccuracy: true, timeout: 12000, maximumAge: 30000 }
		);
	}

	function initMarkersAndLayers(loadedMap: MapLibreMap | null = map) {
		if (!loadedMap) return;
		map = loadedMap;
		sectorTool.ensureMapLayers(loadedMap);
		ensureCragEditorLayers(loadedMap);
		geometryEditor.ensureMapLayers(loadedMap);
		model3DEditor.ensureLayer();

		const markerPos: [number, number] = $state.snapshot(
			getGeometryCenter(activeEntry?.geometry) || ([0, 0] as [number, number])
		);
		if (cragMarker) cragMarker.remove();
		cragMarker = new maplibregl.Marker({
			element: createIconMarkerElement({
				className: `crag-marker ${
					activeTool === 'geometry'
						? 'cursor-grab'
						: activeTool === 'select'
							? 'cursor-pointer'
							: 'pointer-events-none'
				}`,
				iconUrl: `${base}/icons/sports-climbing.png`,
				size: getMapMarkerSize(32)
			}),
			draggable: activeTool === 'geometry'
		})
			.setLngLat(markerPos)
			.addTo(loadedMap);
		cragMarker.on('dragstart', () => {
			cragMarkerDragging = true;
			cragMarkerDragged = true;
			geometryEditor.beginTranslateDrag();
		});
		cragMarker.on('drag', () => {
			if (!cragMarker) return;
			const pos = cragMarker.getLngLat();
			geometryEditor.updateTranslateDrag([pos.lng, pos.lat]);
		});
		cragMarker.on('dragend', () => {
			if (!cragMarker) return;
			const pos = cragMarker.getLngLat();
			geometryEditor.commitTranslateDrag([pos.lng, pos.lat]);
			suppressNextMapClick = true;
			cragMarkerDragging = false;
			setTimeout(() => {
				cragMarkerDragged = false;
			}, 0);
		});
		cragMarker.getElement().addEventListener('click', (event) => {
			if (cragMarkerDragged) {
				event.stopPropagation();
				cragMarkerDragged = false;
				return;
			}
			if (activeTool !== 'select') {
				if (activeTool === 'geometry') event.stopPropagation();
				return;
			}
			event.stopPropagation();
			if (cragEditorState.activeWorkspaceEntryPath)
				void selectMetadataTarget(cragEditorState.activeWorkspaceEntryPath, {
					focus: false,
					edit: true
				});
		});

		syncSectorMarkers();
		accessEditor.syncAccessMarkers();

		trackEditor.initTrackPointDragHandlers();
		initTrackViewportSyncHandlers();
		geometryEditor.initHandlers(loadedMap);
		accessEditor.initDetectionPointHandlers();
		syncEditorData();
	}

	function syncEditorData() {
		// Sector geometry has its own source. Keep it synchronized even while the
		// shared route/access source is being recreated after a map style change.
		sectorTool.syncDrawing();
		geometryEditor.syncDrawing();
		const source = map?.getSource('crag-editor-data') as GeoJSONSource | undefined;
		if (!source) return;
		const drawingPoints = $state.snapshot(currentTrackPoints) || [];
		const editingRoutePath = routeEditDraft || null;
		source.setData(
			buildEditorFeatureCollection({
				savedAccessFeatures: $state.snapshot(activeAccess.features) || [],
				routePaths: workspaceTopos.flatMap((document) =>
					(document.data?.paths?.features || []).map((feature, pathIndex) => ({
						documentPath: document.path,
						pathIndex,
						feature,
						role: getPrimaryPathRole(document.data, feature),
						assignedRouteIds: (document.data?.routes || [])
							.filter((route) =>
								(route.pathRefs || []).some((ref) => String(ref.pathId) === String(feature.id))
							)
							.map((route) => route.id)
					}))
				),
				selectedObject,
				editingRoutePath,
				drawingPoints,
				visibleDrawingPointIndexes:
					trackEditor.operation.kind === 'join' ? [] : visibleDrawingPointIndexes(drawingPoints),
				editingDrawingPath: trackDraftMode === 'select' && trackEditor.operation.kind === 'idle',
				joinPreview: trackEditor.joinPreview,
				drawingTails: trackEditor.draftTails,
				removedDrawingPoints: trackEditor.operation.kind === 'trim' ? trackEditor.draftPoints : [],
				midpointSelected: trackEditor.midpointSelected,
				selectedTrackPointIndex: trackEditor.selectedTrackPointIndex,
				selectedTrackPointIndexes,
				activeTrackTarget
			})
		);
		syncFlightPlanPreview(map, $state.snapshot(flightPlan));
	}

	// Entry navigation and geometry edits invalidate the current mission.
	$effect(() => {
		cragEditorState.activeWorkspaceEntryPath;
		JSON.stringify(activeEntry?.geometry);
		untrack(() => handleFlightPlanGenerated(null));
	});

	function handleFlightPlanGenerated(plan: FlightPlan | null) {
		flightPlan = plan;
		syncEditorData();
	}

	async function saveToServer() {
		if (!trackEditor.requestLeave(() => {})) {
			toolOptionsOpen = true;
			saveStatus = 'error';
			saveError = $_(trackEditor.message);
			return;
		}
		if (!authState.requireAuth(() => saveToServer())) return;
		if (cragEditorState.hierarchyErrors.length) {
			saveStatus = 'error';
			saveError = cragEditorState.hierarchyErrors[0].message;
			return;
		}

		saveStatus = 'saving';
		saveError = '';

		try {
			if (!cragEditorState.workspace) throw new Error($_('editor.no_entry_workspace_is_open'));
			try {
				await saveCragWorkspace(cragEditorState.workspace, {
					write: (path, data) =>
						path.endsWith('-topo.json')
							? publishTopoDocument(path, data as FelsTopoDocument)
							: writeJson(path, data),
					getPendingImages: (node) => cragEditorState.getPendingImages(node),
					finishUpload: (node, image) => cragEditorState.removePendingImage(node, image.clientId)
				});
			} finally {
				// A failed save may have completed earlier operations on the server.
				cragEditorState.clearHistory();
			}
			await draft.flush();
			if (draft.id) await publishDraftModels(draft.id);
			saveStatus = 'success';
			setTimeout(() => {
				if (saveStatus === 'success') saveStatus = 'idle';
			}, 3000);
		} catch (err) {
			console.error('Save failed:', err);
			saveStatus = 'error';
			saveError = err instanceof Error ? err.message : String(err);
		}
	}

	function addEquipmentItem() {
		const target = cragEditorState.getMetadataTarget();
		cragEditorState.setMetadataEquipment(addEquipment(target?.equipment || []));
	}

	function removeEquipmentItem(idx: number) {
		const target = cragEditorState.getMetadataTarget();
		cragEditorState.setMetadataEquipment(removeEquipment(target?.equipment || [], idx));
	}

	function getActiveImageWorkspace() {
		return cragEditorState.getWorkspaceEntry();
	}

	function addCragImages(files: File[] = []) {
		const node = getActiveImageWorkspace();
		const entry = node?.entry;
		if (!node || !entry) return;
		const uploads = files
			.filter((file) => file?.type?.startsWith('image/'))
			.map((file) => {
				const imagePath = new Topo(node.path, entry.properties.id).getImagePath(
					file.name,
					createImageToken()
				);
				return {
					file,
					previewUrl: URL.createObjectURL(file),
					path: imagePath,
					clientId: createImageToken()
				};
			});
		if (!uploads.length) return;
		cragEditorState.commit($_('editor.add_images'), () => {
			node.images = [
				...(node.images || []),
				...uploads.map(({ file, path, clientId }) => ({
					name: file.name,
					path,
					clientId
				}))
			];
			for (const upload of uploads) cragEditorState.addPendingImage(node, upload);
		});
	}

	function removeCragImage(index: number) {
		const node = getActiveImageWorkspace();
		if (!node) return;
		const images = node.images || [];
		const image = images[index];
		if (!image) return;
		cragEditorState.commit($_('editor.remove_image'), () => {
			if (
				!cragEditorState
					.getPendingImages(node)
					.some((pending) => pending.clientId === image.clientId)
			)
				node.removedPaths.push(image.sourcePath || image.path);
			node.images = images.filter((_, i) => i !== index);
			node.pendingImages = cragEditorState.getPendingImages(node);
		});
	}

	function setActiveMetadataId(value: string) {
		const target = cragEditorState.activeMetadataTarget;
		const node = cragEditorState.getWorkspaceEntry(target);
		cragEditorState.setMetadataField('id', value);
		if (selectedObject?.type === 'entry' && target && selectedObject.key === target && node)
			selectedObject = { type: 'entry', key: cragEditorState.getWorkspaceEntryPath(node) };
	}

	function undoCragEdit() {
		return cragEditorState.undo();
	}

	provideCragEditorTools({
		trackEditor,
		sectorTool,
		geometryEditor,
		routeTool,
		accessEditor,
		model3DEditor,
		actions: {
			back: () => goto(base + '/'),
			undo: undoCragEdit,
			redo: () => cragEditorState.redo(),
			export: saveToServer,
			centerMapOnUser,
			addCragImages,
			removeCragImage,
			addEquipmentItem,
			removeEquipmentItem,
			setActiveMetadataId,
			selectObject,
			selectMetadataTarget,
			handleFlightPlanGenerated
		}
	});
</script>

{#if draft.ready}
	<CragEditorMap
		bind:map
		bind:isMapLoaded
		{mapStyle}
		initialCoordinates={$state.snapshot(getGeometryCenter(activeEntry?.geometry) || [0, 0])}
		pointPlacementMode={activeTool === 'geometry' &&
			(!activeEntry?.geometry || activeEntry.geometry.type === 'Point')}
		onStyleLoad={initMarkersAndLayers}
		onMapClick={handleMapClick}
		onGpxFileDrop={(file) => void trackEditor.importGpxFile(file)}
	/>

	{#if activeTool === 'geometry' && model3DEditor.hasActiveModel}
		<CragModel3DGizmo
			{map}
			gizmo={model3DEditor.gizmo}
			coordinates={model3DEditor.activeCoordinates}
			rotation={model3DEditor.activeRotation}
			onMove={(lng, lat, alt) => model3DEditor.setActiveCoordinates(lng, lat, alt)}
			onRotateYaw={(initial, delta) => model3DEditor.applyActiveYaw(initial, delta)}
		/>
	{/if}

	<CragEditorLayout
		{inspectorShadow}
		{map}
		{isExpanded}
		bind:activeTool
		bind:toolOptionsOpen
		bind:mapStyle
		bind:flightPlan
		bind:activeTab
		{detectedAssets}
		{isDetectionLoading}
		{isDetectionZoomLimited}
		bind:selectedObject
		{saveStatus}
		{saveError}
	/>

	<RouteDetailModal
		routeEntry={trackEditor.sessionActive ? null : selectedRouteEntry}
		onClose={() => selectObject(null)}
	/>
{/if}

{#if !draft.ready && draft.error}
	<p role="alert" class="fixed top-2 left-2 right-2 z-50 panel bg-white p-2 text-rose-600">
		{draft.error}
	</p>
{/if}
