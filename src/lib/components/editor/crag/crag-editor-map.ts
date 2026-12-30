import {
	HIKING_DIFFICULTY_SNAP_LAYER_ID,
	TRACK_SNAP_LAYER_ID,
	VIA_FERRATA_SNAP_LAYER_ID
} from '../track/track-snapping.ts';
import { getMapHitRadius, getTouchTargetSize } from '$lib/assets/js/mobile-utils.ts';
import { maptilerTilesUrl } from '$lib/map-style.ts';
import { PathLayer, ScatterplotLayer } from '@deck.gl/layers';
import { MapboxOverlay } from '@deck.gl/mapbox';
import type { Feature, FeatureCollection } from 'geojson';
import type { GeoJSONSource, Map as MapLibreMap } from 'maplibre-gl';
import { cameraFootprint } from '$lib/assets/js/flight-plan-camera.ts';
import type { FlightPlan, FlightWaypoint } from '$lib/assets/js/flight-plan-types.ts';

type Coordinate2D = [longitude: number, latitude: number];
type Coordinate3D = [longitude: number, latitude: number, altitude: number];
type ElevatedWaypoint = FlightWaypoint & { id: string; order: number; heightAgl: number };
type IconMarkerOptions = {
	className: string;
	iconUrl?: string | null;
	iconClass?: string | null;
	size?: number;
};
type DeckLeg = { color: [number, number, number, number]; path: Coordinate3D[] };
type DeckGuide = { path: Coordinate3D[] };

export function createIconMarkerElement({
	className,
	iconUrl,
	iconClass = null,
	size = 24
}: IconMarkerOptions): HTMLDivElement {
	const el = document.createElement('div');
	el.className = className;
	el.style.width = `${size}px`;
	el.style.height = `${size}px`;
	if (iconClass) {
		el.classList.add(
			'flex',
			'items-center',
			'justify-center',
			'rounded-full',
			'bg-white',
			'text-amber-700',
			'shadow'
		);
		el.innerHTML = `<i class="${iconClass}" aria-hidden="true"></i>`;
	} else {
		el.style.backgroundImage = `url(${iconUrl})`;
		el.style.backgroundSize = 'cover';
	}
	return el;
}

// A mission has one source of truth: its ordered waypoints.  Every map feature below is
// rebuilt from that list, rather than updating a path separately from its waypoint markers.
const FLIGHT_PATH_LEGS_SOURCE_ID = 'flight-path-legs';
const FLIGHT_PATH_SHADOW_SOURCE_ID = 'flight-path-ground-shadow';
const FLIGHT_PATH_GUIDES_SOURCE_ID = 'flight-path-vertical-guides';
const FLIGHT_PATH_WAYPOINTS_SOURCE_ID = 'flight-path-waypoints';
const FLIGHT_PATH_CAMERA_SOURCE_ID = 'flight-path-camera-view';
const DETECTED_WALL_SOURCE_ID = 'detected-wall';
const EMPTY_FEATURE_COLLECTION: FeatureCollection = { type: 'FeatureCollection', features: [] };
const flightPathDeckOverlays = new WeakMap<MapLibreMap, MapboxOverlay>();

function detectedWallFeatureCollection(flightPlan: FlightPlan | null): FeatureCollection {
	const wallDetection = flightPlan?.wallDetection;
	const coordinates = (wallDetection?.coordinates || []).filter(
		(coordinate) =>
			Array.isArray(coordinate) && Number.isFinite(coordinate[0]) && Number.isFinite(coordinate[1])
	);
	if (coordinates.length < 2) return EMPTY_FEATURE_COLLECTION;
	const topCoordinates = (wallDetection?.topCoordinates || []).filter(
		(coordinate) =>
			Array.isArray(coordinate) && Number.isFinite(coordinate[0]) && Number.isFinite(coordinate[1])
	);
	const samples: Feature[] = (wallDetection?.samples || [])
		.filter(
			(sample) =>
				Array.isArray(sample?.coordinates) &&
				Number.isFinite(sample.coordinates[0]) &&
				Number.isFinite(sample.coordinates[1])
		)
		.map((sample, index) => ({
			type: 'Feature',
			properties: { feature: 'detected-wall-sample', id: index, slope: sample.slope },
			geometry: { type: 'Point', coordinates: sample.coordinates }
		}));
	return {
		type: 'FeatureCollection',
		features: [
			{
				type: 'Feature',
				properties: {
					boundary: 'base',
					confidence: wallDetection?.confidence,
					averageSlope: wallDetection?.averageSlope
				},
				geometry: { type: 'LineString', coordinates }
			},
			...(topCoordinates.length > 1
				? [
						{
							type: 'Feature' as const,
							properties: { boundary: 'top' },
							geometry: { type: 'LineString' as const, coordinates: topCoordinates }
						}
					]
				: []),
			...samples
		]
	};
}

function waypointColor(waypoint: FlightWaypoint): string {
	if (waypoint.rowBoundary === 'start' || waypoint.rowBoundary === 'single') return '#16a34a';
	if (waypoint.rowBoundary === 'end') return '#ef4444';
	return waypoint.phase === 'transit' ? '#0aa6eb' : '#f59e0b';
}

function deckColor(waypoint: FlightWaypoint, alpha = 255): [number, number, number, number] {
	const hex = waypointColor(waypoint).slice(1);
	return [
		parseInt(hex.slice(0, 2), 16),
		parseInt(hex.slice(2, 4), 16),
		parseInt(hex.slice(4, 6), 16),
		alpha
	];
}

function terrainElevation(map: MapLibreMap | null, waypoint: FlightWaypoint): number {
	const elevation = map?.queryTerrainElevation?.([waypoint.longitude, waypoint.latitude]);
	return typeof elevation === 'number' && Number.isFinite(elevation) ? elevation : 0;
}

function flightPlanWaypoints(
	flightPlan: FlightPlan | null,
	map: MapLibreMap | null
): ElevatedWaypoint[] {
	return (flightPlan?.waypoints || [])
		.filter(
			({ longitude, latitude, altitude }) =>
				Number.isFinite(longitude) && Number.isFinite(latitude) && Number.isFinite(altitude)
		)
		.map((waypoint, order) => ({
			...waypoint,
			id: String(waypoint.id ?? waypoint.index ?? order),
			order,
			heightAgl: Math.max(0, waypoint.altitude - terrainElevation(map, waypoint))
		}));
}

function offsetLngLat(
	longitude: number,
	latitude: number,
	eastMeters: number,
	northMeters: number
): Coordinate2D {
	return [
		longitude + eastMeters / (111320 * Math.cos((latitude * Math.PI) / 180)),
		latitude + northMeters / 110540
	];
}

export function buildFlightPathFeatureCollections(
	flightPlan: FlightPlan | null,
	map: MapLibreMap | null
): {
	legs: FeatureCollection;
	shadow: FeatureCollection;
	guides: FeatureCollection;
	camera: FeatureCollection;
	waypoints: FeatureCollection;
} {
	const waypoints = flightPlanWaypoints(flightPlan, map);
	const coordinates = waypoints.map(({ longitude, latitude }) => [longitude, latitude]);
	const legs: Feature[] = waypoints.slice(0, -1).map((start, index) => {
		const end = waypoints[index + 1];
		return {
			type: 'Feature',
			properties: {
				id: `${start.id}:${end.id}`,
				color: waypointColor(start),
				zStart: start.heightAgl,
				zEnd: end.heightAgl
			},
			geometry: {
				type: 'LineString',
				coordinates: [
					[start.longitude, start.latitude],
					[end.longitude, end.latitude]
				]
			}
		};
	});
	const verticalGuides: Feature[] = waypoints.map((waypoint) => ({
		type: 'Feature',
		properties: { id: waypoint.id, zStart: 0, zEnd: waypoint.heightAgl },
		// line-progress requires non-zero length. The height values remain available for a
		// Mapbox renderer while MapLibre renders this as a compact ground guide.
		geometry: {
			type: 'LineString',
			coordinates: [
				[waypoint.longitude, waypoint.latitude],
				[waypoint.longitude + 0.00000001, waypoint.latitude + 0.00000001]
			]
		}
	}));
	const selectedCameraWaypoint = waypoints.find(
		(waypoint) => waypoint.index === flightPlan?.previewWaypointIndex
	);
	let camera = EMPTY_FEATURE_COLLECTION;
	if (selectedCameraWaypoint?.phase === 'capture') {
		const heading = (selectedCameraWaypoint.heading * Math.PI) / 180;
		const captureTarget = selectedCameraWaypoint.captureTarget;
		const distance =
			Math.hypot(
				(captureTarget ? captureTarget.longitude - selectedCameraWaypoint.longitude : 0) *
					111320 *
					Math.cos((selectedCameraWaypoint.latitude * Math.PI) / 180),
				(captureTarget ? captureTarget.latitude - selectedCameraWaypoint.latitude : 0) * 111320,
				(captureTarget?.altitude ?? selectedCameraWaypoint.altitude) -
					selectedCameraWaypoint.altitude
			) || 12;
		const target = captureTarget
			? [captureTarget.longitude, captureTarget.latitude]
			: offsetLngLat(
					selectedCameraWaypoint.longitude,
					selectedCameraWaypoint.latitude,
					Math.sin(heading) * distance,
					Math.cos(heading) * distance
				);
		const halfWidth = cameraFootprint(selectedCameraWaypoint.camera || 'wide', distance).width / 2;
		const left = offsetLngLat(
			target[0],
			target[1],
			Math.cos(heading) * -halfWidth,
			Math.sin(heading) * halfWidth
		);
		const right = offsetLngLat(
			target[0],
			target[1],
			Math.cos(heading) * halfWidth,
			Math.sin(heading) * -halfWidth
		);
		camera = {
			type: 'FeatureCollection',
			features: [
				{
					type: 'Feature',
					properties: {},
					geometry: {
						type: 'MultiLineString',
						coordinates: [
							[[selectedCameraWaypoint.longitude, selectedCameraWaypoint.latitude], left],
							[[selectedCameraWaypoint.longitude, selectedCameraWaypoint.latitude], right],
							[left, right]
						]
					}
				}
			]
		};
	}
	return {
		legs: { type: 'FeatureCollection', features: legs },
		shadow:
			coordinates.length > 1
				? {
						type: 'FeatureCollection',
						features: [
							{ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates } }
						]
					}
				: EMPTY_FEATURE_COLLECTION,
		guides: { type: 'FeatureCollection', features: verticalGuides },
		camera,
		waypoints: {
			type: 'FeatureCollection',
			features: waypoints.map((waypoint) => ({
				type: 'Feature',
				properties: {
					id: waypoint.id,
					order: waypoint.order,
					heightAgl: waypoint.heightAgl,
					color: waypointColor(waypoint)
				},
				geometry: { type: 'Point', coordinates: [waypoint.longitude, waypoint.latitude] }
			}))
		}
	};
}

function ensureFlightPathDeckOverlay(map: MapLibreMap): MapboxOverlay {
	let overlay = flightPathDeckOverlays.get(map);
	if (overlay) return overlay;
	overlay = new MapboxOverlay({ interleaved: true, layers: [] });
	map.addControl(overlay);
	flightPathDeckOverlays.set(map, overlay);
	return overlay;
}

function syncFlightPathDeckOverlay(map: MapLibreMap, waypoints: ElevatedWaypoint[]): void {
	if (!waypoints.length) {
		const overlay = flightPathDeckOverlays.get(map);
		if (overlay) {
			map.removeControl(overlay);
			flightPathDeckOverlays.delete(map);
		}
		return;
	}
	const overlay = ensureFlightPathDeckOverlay(map);
	const legs: DeckLeg[] = waypoints.slice(0, -1).map((start, index) => {
		const end = waypoints[index + 1];
		return {
			color: deckColor(start),
			path: [
				[start.longitude, start.latitude, start.altitude],
				[end.longitude, end.latitude, end.altitude]
			]
		};
	});
	const guides: DeckGuide[] = waypoints.map((waypoint) => ({
		path: [
			[waypoint.longitude, waypoint.latitude, terrainElevation(map, waypoint)],
			[waypoint.longitude, waypoint.latitude, waypoint.altitude]
		]
	}));
	overlay.setProps({
		layers: [
			new PathLayer({
				id: 'flight-path-elevated-legs',
				data: legs,
				getPath: (leg) => leg.path,
				getColor: (leg) => leg.color,
				getWidth: 3,
				widthUnits: 'pixels',
				capRounded: true,
				jointRounded: true,
				pickable: false
			}),
			new PathLayer({
				id: 'flight-path-elevated-guides',
				data: guides,
				getPath: (guide) => guide.path,
				getColor: [148, 163, 184, 150],
				getWidth: 2,
				widthUnits: 'pixels',
				pickable: false
			}),
			new ScatterplotLayer({
				id: 'flight-path-elevated-waypoints',
				data: waypoints,
				getPosition: (waypoint) => [waypoint.longitude, waypoint.latitude, waypoint.altitude],
				getRadius: 7,
				radiusUnits: 'pixels',
				radiusMinPixels: 7,
				stroked: true,
				getFillColor: (waypoint) => deckColor(waypoint),
				getLineColor: [255, 255, 255, 255],
				getLineWidth: 2,
				lineWidthUnits: 'pixels',
				billboard: true,
				pickable: false
			})
		]
	});
}

function addFlightPathLayers(map: MapLibreMap): void {
	if (!map.getSource(FLIGHT_PATH_LEGS_SOURCE_ID))
		map.addSource(FLIGHT_PATH_LEGS_SOURCE_ID, {
			type: 'geojson',
			data: EMPTY_FEATURE_COLLECTION,
			lineMetrics: true
		});
	if (!map.getSource(FLIGHT_PATH_SHADOW_SOURCE_ID))
		map.addSource(FLIGHT_PATH_SHADOW_SOURCE_ID, {
			type: 'geojson',
			data: EMPTY_FEATURE_COLLECTION
		});
	if (!map.getSource(FLIGHT_PATH_GUIDES_SOURCE_ID))
		map.addSource(FLIGHT_PATH_GUIDES_SOURCE_ID, {
			type: 'geojson',
			data: EMPTY_FEATURE_COLLECTION,
			lineMetrics: true
		});
	if (!map.getSource(FLIGHT_PATH_WAYPOINTS_SOURCE_ID))
		map.addSource(FLIGHT_PATH_WAYPOINTS_SOURCE_ID, {
			type: 'geojson',
			data: EMPTY_FEATURE_COLLECTION
		});
	if (!map.getSource(FLIGHT_PATH_CAMERA_SOURCE_ID))
		map.addSource(FLIGHT_PATH_CAMERA_SOURCE_ID, {
			type: 'geojson',
			data: EMPTY_FEATURE_COLLECTION
		});
	if (!map.getSource(DETECTED_WALL_SOURCE_ID))
		map.addSource(DETECTED_WALL_SOURCE_ID, {
			type: 'geojson',
			data: EMPTY_FEATURE_COLLECTION
		});
	if (!map.getLayer('detected-wall-halo'))
		map.addLayer({
			id: 'detected-wall-halo',
			type: 'line',
			source: DETECTED_WALL_SOURCE_ID,
			filter: ['==', ['get', 'boundary'], 'base'],
			layout: { 'line-cap': 'round', 'line-join': 'round' },
			paint: { 'line-color': '#ffffff', 'line-width': 7, 'line-opacity': 0.9 }
		});
	if (!map.getLayer('detected-wall-line'))
		map.addLayer({
			id: 'detected-wall-line',
			type: 'line',
			source: DETECTED_WALL_SOURCE_ID,
			filter: ['==', ['get', 'boundary'], 'base'],
			layout: { 'line-cap': 'round', 'line-join': 'round' },
			paint: { 'line-color': '#a855f7', 'line-width': 4, 'line-opacity': 0.95 }
		});
	if (!map.getLayer('detected-wall-top'))
		map.addLayer({
			id: 'detected-wall-top',
			type: 'line',
			source: DETECTED_WALL_SOURCE_ID,
			filter: ['==', ['get', 'boundary'], 'top'],
			layout: { 'line-cap': 'round', 'line-join': 'round' },
			paint: {
				'line-color': '#38bdf8',
				'line-width': 3,
				'line-opacity': 0.9,
				'line-dasharray': [2, 1]
			}
		});
	if (!map.getLayer('detected-wall-samples'))
		map.addLayer({
			id: 'detected-wall-samples',
			type: 'circle',
			source: DETECTED_WALL_SOURCE_ID,
			filter: ['==', ['get', 'feature'], 'detected-wall-sample'],
			paint: {
				'circle-radius': 3,
				'circle-color': '#facc15',
				'circle-stroke-width': 1.5,
				'circle-stroke-color': '#713f12'
			}
		});
	if (!map.getLayer('flight-path-ground-shadow'))
		map.addLayer({
			id: 'flight-path-ground-shadow',
			type: 'line',
			source: FLIGHT_PATH_SHADOW_SOURCE_ID,
			layout: { 'line-cap': 'round', 'line-join': 'round' },
			paint: { 'line-color': '#94a3b8', 'line-width': 2, 'line-opacity': 0.45 }
		});
	if (!map.getLayer('flight-path-line'))
		map.addLayer({
			id: 'flight-path-line',
			type: 'line',
			source: FLIGHT_PATH_LEGS_SOURCE_ID,
			layout: { 'line-cap': 'round', 'line-join': 'round' },
			paint: {
				'line-color': ['get', 'color'],
				'line-width': 3,
				'line-opacity': 0.9,
				'line-dasharray': [2, 1.2]
			}
		});
	if (!map.getLayer('flight-path-vertical-guides'))
		map.addLayer({
			id: 'flight-path-vertical-guides',
			type: 'line',
			source: FLIGHT_PATH_GUIDES_SOURCE_ID,
			paint: {
				'line-color': '#94a3b8',
				'line-width': 2,
				'line-opacity': 0.55,
				'line-dasharray': [1, 1]
			}
		});
	if (!map.getLayer('flight-path-waypoints'))
		map.addLayer({
			id: 'flight-path-waypoints',
			type: 'circle',
			source: FLIGHT_PATH_WAYPOINTS_SOURCE_ID,
			paint: {
				'circle-radius': 5,
				'circle-color': ['get', 'color'],
				'circle-opacity': 0,
				'circle-stroke-width': 2,
				'circle-stroke-color': '#ffffff'
			}
		});
	if (!map.getLayer('flight-path-camera-view'))
		map.addLayer({
			id: 'flight-path-camera-view',
			type: 'line',
			source: FLIGHT_PATH_CAMERA_SOURCE_ID,
			layout: { 'line-cap': 'round', 'line-join': 'round' },
			paint: { 'line-color': '#facc15', 'line-width': 2, 'line-opacity': 0.9 }
		});
}

function setGeoJSONSourceData(map: MapLibreMap, sourceId: string, data: FeatureCollection): void {
	(map.getSource(sourceId) as GeoJSONSource | undefined)?.setData(data);
}

export function syncFlightPlanPreview(
	map: MapLibreMap | null,
	flightPlan: FlightPlan | null
): void {
	if (!map) return;
	addFlightPathLayers(map);
	const { legs, shadow, guides, waypoints, camera } = buildFlightPathFeatureCollections(
		flightPlan,
		map
	);
	setGeoJSONSourceData(map, FLIGHT_PATH_LEGS_SOURCE_ID, legs);
	setGeoJSONSourceData(map, FLIGHT_PATH_SHADOW_SOURCE_ID, shadow);
	setGeoJSONSourceData(map, FLIGHT_PATH_GUIDES_SOURCE_ID, guides);
	setGeoJSONSourceData(map, FLIGHT_PATH_WAYPOINTS_SOURCE_ID, waypoints);
	setGeoJSONSourceData(map, FLIGHT_PATH_CAMERA_SOURCE_ID, camera);
	setGeoJSONSourceData(map, DETECTED_WALL_SOURCE_ID, detectedWallFeatureCollection(flightPlan));
	const elevatedWaypoints = flightPlanWaypoints(flightPlan, map);
	syncFlightPathDeckOverlay(map, elevatedWaypoints);
}

export function ensureCragEditorLayers(map: MapLibreMap): void {
	const detectionRadius = getMapHitRadius(12);
	const drawingPointRadius = getTouchTargetSize(5);

	const maptilerSourceUrl = maptilerTilesUrl();
	if (maptilerSourceUrl && !map.getSource('maptiler_planet')) {
		map.addSource('maptiler_planet', {
			type: 'vector',
			url: maptilerSourceUrl
		});
		// The satellite style only queries these tiles for snapping and POIs.
		// Reuse native tiles above their maxzoom to avoid overscaling below the DEM zoom.
		const source = map.getSource('maptiler_planet');
		if (source && map.getTerrain()) source.reparseOverscaled = false;
	}
	if (map.getSource('maptiler_planet') && !map.getLayer(TRACK_SNAP_LAYER_ID))
		map.addLayer({
			id: TRACK_SNAP_LAYER_ID,
			type: 'line',
			source: 'maptiler_planet',
			'source-layer': 'transportation',
			paint: { 'line-opacity': 0 },
			layout: { visibility: 'visible' }
		});
	if (map.getSource('viaFerrataTiles') && !map.getLayer(VIA_FERRATA_SNAP_LAYER_ID))
		map.addLayer({
			id: VIA_FERRATA_SNAP_LAYER_ID,
			type: 'line',
			source: 'viaFerrataTiles',
			'source-layer': 'via_ferrata',
			paint: { 'line-opacity': 0 },
			layout: { visibility: 'visible' }
		});
	if (map.getSource('viaFerrataTiles') && !map.getLayer(HIKING_DIFFICULTY_SNAP_LAYER_ID))
		map.addLayer({
			id: HIKING_DIFFICULTY_SNAP_LAYER_ID,
			type: 'line',
			source: 'viaFerrataTiles',
			'source-layer': 'hiking_difficulty',
			paint: { 'line-opacity': 0 },
			layout: { visibility: 'visible' }
		});
	if (!map.getSource('detection-highlights'))
		map.addSource('detection-highlights', {
			type: 'geojson',
			data: { type: 'FeatureCollection', features: [] }
		});
	if (!map.getLayer('detection-points'))
		map.addLayer({
			id: 'detection-points',
			type: 'circle',
			source: 'detection-highlights',
			paint: {
				'circle-radius': detectionRadius,
				'circle-color': '#0075de',
				'circle-opacity': 0.3,
				'circle-stroke-width': 2,
				'circle-stroke-color': '#0075de',
				'circle-stroke-opacity': 0.7
			}
		});

	if (!map.getSource('crag-editor-data'))
		map.addSource('crag-editor-data', {
			type: 'geojson',
			data: { type: 'FeatureCollection', features: [] }
		});
	if (!map.getLayer('tracks-line-saved'))
		map.addLayer({
			id: 'tracks-line-saved',
			type: 'line',
			source: 'crag-editor-data',
			filter: ['==', ['get', 'state'], 'saved'],
			layout: { 'line-join': 'round', 'line-cap': 'round' },
			paint: {
				'line-color': ['case', ['==', ['get', 'selected'], true], '#e11d48', '#0d9488'],
				'line-width': ['case', ['==', ['get', 'selected'], true], 6, 4]
			}
		});
	if (!map.getLayer('tracks-line-drawing'))
		map.addLayer({
			id: 'tracks-line-drawing',
			type: 'line',
			source: 'crag-editor-data',
			filter: ['==', ['get', 'state'], 'drawing'],
			layout: { 'line-join': 'round', 'line-cap': 'round' },
			paint: { 'line-color': '#0075de', 'line-width': 3, 'line-dasharray': [2, 1] }
		});
	if (!map.getLayer('routes-line'))
		map.addLayer({
			id: 'routes-line',
			type: 'line',
			source: 'crag-editor-data',
			filter: ['==', ['get', 'feature'], 'route'],
			layout: { 'line-join': 'round', 'line-cap': 'round' },
			paint: {
				'line-color': ['case', ['==', ['get', 'selected'], true], '#0075de', '#31302e'],
				'line-width': ['case', ['==', ['get', 'selected'], true], 6, 4],
				'line-opacity': 0.9
			}
		});
	if (!map.getLayer('route-paths-line'))
		map.addLayer({
			id: 'route-paths-line',
			type: 'line',
			source: 'crag-editor-data',
			filter: ['==', ['get', 'feature'], 'route-path'],
			layout: { 'line-join': 'round', 'line-cap': 'round' },
			paint: {
				'line-color': [
					'case',
					['==', ['get', 'selected'], true],
					'#e11d48',
					[
						'match',
						['get', 'role'],
						'approach',
						'#0d9488',
						'main',
						'#0075de',
						'descent',
						'#d97706',
						'variant',
						'#7c3aed',
						'#0075de'
					]
				],
				'line-width': ['case', ['==', ['get', 'selected'], true], 6, 3.5],
				'line-dasharray': [2, 1.2]
			}
		});
	if (!map.getLayer('tracks-points-drawing'))
		map.addLayer({
			id: 'tracks-points-drawing',
			type: 'circle',
			source: 'crag-editor-data',
			filter: ['==', ['get', 'feature'], 'track-vertex'],
			paint: {
				'circle-radius': [
					'case',
					['==', ['get', 'selected'], true],
					drawingPointRadius + 2,
					drawingPointRadius
				],
				'circle-color': ['case', ['==', ['get', 'selected'], true], '#f59e0b', '#ffffff'],
				'circle-stroke-width': ['case', ['==', ['get', 'selected'], true], 3, 2],
				'circle-stroke-color': ['case', ['==', ['get', 'selected'], true], '#92400e', '#0075de']
			}
		});
	if (!map.getLayer('tracks-point-midpoints'))
		map.addLayer({
			id: 'tracks-point-midpoints',
			type: 'circle',
			source: 'crag-editor-data',
			filter: ['==', ['get', 'feature'], 'track-midpoint'],
			paint: {
				'circle-radius': ['case', ['==', ['get', 'selected'], true], 8, 5],
				'circle-color': '#f59e0b',
				'circle-stroke-width': 2,
				'circle-stroke-color': '#ffffff'
			}
		});
	for (const [id, feature, color, dashed] of [
		['track-tail-line', 'track-tail', '#f59e0b', false],
		['track-join-candidate-line', 'track-join-candidate', '#f59e0b', false],
		['track-join-connection-line', 'track-join-connection', '#f59e0b', true],
		['track-trim-preview-line', 'track-trim-preview', '#dc2626', true]
	] as const) {
		if (!map.getLayer(id))
			map.addLayer({
				id,
				type: 'line',
				source: 'crag-editor-data',
				filter: ['==', ['get', 'feature'], feature],
				paint: {
					'line-color': color,
					'line-width': 4,
					...(dashed ? { 'line-dasharray': [2, 2] } : {})
				}
			});
	}
	if (!map.getLayer('track-join-endpoints'))
		map.addLayer({
			id: 'track-join-endpoints',
			type: 'circle',
			source: 'crag-editor-data',
			filter: ['==', ['get', 'feature'], 'track-join-endpoint'],
			paint: {
				'circle-radius': 8,
				'circle-color': '#f59e0b',
				'circle-stroke-color': '#fff',
				'circle-stroke-width': 3
			}
		});
	if (!map.getLayer('track-endpoints'))
		map.addLayer({
			id: 'track-endpoints',
			type: 'circle',
			source: 'crag-editor-data',
			filter: ['==', ['get', 'feature'], 'track-endpoint'],
			paint: {
				'circle-radius': 9,
				'circle-color': ['case', ['get', 'end'], '#dc2626', '#16a34a'],
				'circle-stroke-color': '#fff',
				'circle-stroke-width': 2
			}
		});
	if (!map.getLayer('track-endpoint-labels'))
		map.addLayer({
			id: 'track-endpoint-labels',
			type: 'symbol',
			source: 'crag-editor-data',
			filter: ['==', ['get', 'feature'], 'track-endpoint'],
			layout: { 'text-field': ['get', 'label'], 'text-size': 12, 'text-allow-overlap': true },
			paint: { 'text-color': '#fff' }
		});
	addFlightPathLayers(map);
}
