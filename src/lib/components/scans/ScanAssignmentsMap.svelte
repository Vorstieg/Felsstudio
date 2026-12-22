<script lang="ts">
	import { onMount, untrack } from 'svelte';
	import { _ } from 'svelte-i18n';
	import maplibregl from 'maplibre-gl';
	import type { Map as MapLibreMap, Marker } from 'maplibre-gl';
	import 'maplibre-gl/dist/maplibre-gl.css';
	import { registerCustomTiles, transformTileRequest } from '$lib/assets/js/custom-tiles.ts';
	import { viaFerrataTilesUrl } from '$lib/config.ts';
	import { loadMapStyle } from '$lib/map-style.ts';
	import type { ScanAssignmentStatus } from '$lib/api/scan-assignments';

	export type MapScanItem = {
		id: string;
		title: string;
		status: ScanAssignmentStatus;
		coordinates: [number, number] | null;
		assigneeName?: string | null;
		isMine?: boolean;
	};

	type MapStyle = 'terrain' | 'satellite';

	type Props = {
		items: MapScanItem[];
		selectedId?: string | null;
		pickingLocation?: boolean;
		pickedCoordinates?: [number, number] | null;
		onSelect?: (_id: string) => void;
		onPickLocation?: (_coords: [number, number]) => void;
	};

	let {
		items = [],
		selectedId = null,
		pickingLocation = false,
		pickedCoordinates = null,
		onSelect = () => {},
		onPickLocation = () => {}
	}: Props = $props();

	const STATUS_COLORS: Record<ScanAssignmentStatus, string> = {
		assigned: '#0075de',
		in_progress: '#d97706',
		done: '#2a9d99'
	};

	// Default center: Austria (Hohe Wand / Vienna Alps area)
	const DEFAULT_CENTER: [number, number] = [14.55, 47.52];
	const DEFAULT_ZOOM = 7;

	let mapElement = $state<HTMLDivElement | undefined>();
	let map = $state<MapLibreMap | null>(null);
	let mapLoaded = $state(false);
	let mapStyle = $state<MapStyle>('terrain');
	let loadedStyle = $state<MapStyle | null>(null);
	let hasFittedInitial = false;

	const markers = new Map<string, Marker>();
	let draftPinMarker: Marker | null = null;

	function createMarkerElement(item: MapScanItem, isSelected: boolean): HTMLButtonElement {
		const button = document.createElement('button');
		button.type = 'button';
		button.setAttribute('aria-label', item.title);
		button.title = item.assigneeName ? `${item.title} (${item.assigneeName})` : item.title;
		const color = STATUS_COLORS[item.status] || STATUS_COLORS.assigned;
		button.style.width = isSelected ? '22px' : '16px';
		button.style.height = isSelected ? '22px' : '16px';
		button.style.borderRadius = '9999px';
		button.style.backgroundColor = color;
		button.style.border = isSelected ? '3px solid #ffffff' : '2px solid #ffffff';
		button.style.boxShadow = isSelected
			? '0 0 0 2px #0075de, 0 2px 6px rgba(0,0,0,0.35)'
			: '0 1px 4px rgba(0,0,0,0.35)';
		button.style.cursor = 'pointer';
		button.style.padding = '0';
		button.style.transition = 'transform 120ms ease';
		button.addEventListener('click', (event) => {
			event.stopPropagation();
			onSelect(item.id);
		});
		return button;
	}

	function createDraftPinElement(): HTMLDivElement {
		const el = document.createElement('div');
		el.style.width = '18px';
		el.style.height = '18px';
		el.style.borderRadius = '9999px';
		el.style.backgroundColor = '#ff64c8';
		el.style.border = '3px solid #ffffff';
		el.style.boxShadow = '0 0 0 2px #ff64c8, 0 2px 8px rgba(0,0,0,0.35)';
		return el;
	}

	export function fitToItems() {
		if (!map) return;
		const withCoords = items.filter(
			(item): item is MapScanItem & { coordinates: [number, number] } =>
				Array.isArray(item.coordinates)
		);
		if (withCoords.length === 0) return;
		if (withCoords.length === 1) {
			map.flyTo({ center: withCoords[0].coordinates, zoom: 13, duration: 500 });
			return;
		}
		const bounds = withCoords.reduce(
			(acc, item) => acc.extend(item.coordinates),
			new maplibregl.LngLatBounds(withCoords[0].coordinates, withCoords[0].coordinates)
		);
		map.fitBounds(bounds, { padding: 56, maxZoom: 14, duration: 500 });
	}

	onMount(() => {
		let disposed = false;

		async function initMap() {
			const style = await loadMapStyle(mapStyle).catch(
				() => 'https://demotiles.maplibre.org/style.json'
			);
			if (disposed || !mapElement) return;
			registerCustomTiles(maplibregl);
			const instance = new maplibregl.Map({
				container: mapElement,
				style,
				transformRequest: (url) => transformTileRequest(url, viaFerrataTilesUrl),
				center: DEFAULT_CENTER,
				zoom: DEFAULT_ZOOM,
				attributionControl: false
			});
			instance.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'bottom-right');
			instance.on('style.load', () => {
				loadedStyle = mapStyle;
				mapLoaded = true;
			});
			instance.on('click', (event) => {
				if (pickingLocation) {
					onPickLocation([
						Number(event.lngLat.lng.toFixed(6)),
						Number(event.lngLat.lat.toFixed(6))
					]);
				}
			});
			map = instance;
		}

		void initMap();

		return () => {
			disposed = true;
			for (const marker of markers.values()) marker.remove();
			markers.clear();
			draftPinMarker?.remove();
			draftPinMarker = null;
			map?.remove();
			map = null;
			mapLoaded = false;
		};
	});

	// Switch map style
	$effect(() => {
		const targetStyle = mapStyle;
		const currentMap = map;
		if (!currentMap || !mapLoaded || loadedStyle === targetStyle) return;
		let cancelled = false;
		untrack(() => {
			void loadMapStyle(targetStyle)
				.then((styleSpec) => {
					if (cancelled || map !== currentMap) return;
					currentMap.setStyle(styleSpec);
					loadedStyle = targetStyle;
				})
				.catch((err) => console.warn('Failed to switch map style:', err));
		});
		return () => {
			cancelled = true;
		};
	});

	// Sync markers whenever items or selectedId change
	$effect(() => {
		const currentMap = map;
		const currentItems = items;
		const activeId = selectedId;
		if (!currentMap) return;

		for (const marker of markers.values()) marker.remove();
		markers.clear();

		for (const item of currentItems) {
			if (!item.coordinates) continue;
			const isSelected = item.id === activeId;
			const el = createMarkerElement(item, isSelected);
			const marker = new maplibregl.Marker({ element: el })
				.setLngLat(item.coordinates)
				.addTo(currentMap);
			const wrapper = marker.getElement();
			wrapper.style.zIndex = isSelected ? '20' : '10';
			markers.set(item.id, marker);
		}

		if (!hasFittedInitial && currentItems.some((item) => item.coordinates)) {
			hasFittedInitial = true;
			untrack(() => fitToItems());
		}
	});

	// Fly to selected assignment
	$effect(() => {
		const currentMap = map;
		const activeId = selectedId;
		if (!currentMap || !activeId) return;
		const selectedItem = untrack(() => items.find((item) => item.id === activeId));
		if (selectedItem?.coordinates) {
			currentMap.flyTo({
				center: selectedItem.coordinates,
				zoom: Math.max(currentMap.getZoom(), 12),
				duration: 450
			});
		}
	});

	// Sync draft pin marker for custom location picking
	$effect(() => {
		const currentMap = map;
		const coords = pickedCoordinates;
		const showPin = pickingLocation || Boolean(coords);
		draftPinMarker?.remove();
		draftPinMarker = null;
		if (!currentMap || !showPin || !coords) return;
		draftPinMarker = new maplibregl.Marker({ element: createDraftPinElement() })
			.setLngLat(coords)
			.addTo(currentMap);
	});
</script>

<div class="relative h-full w-full overflow-hidden bg-warm-white" class:picking-mode={pickingLocation}>
	<div bind:this={mapElement} class="h-full w-full"></div>

	{#if pickingLocation}
		<div
			class="pointer-events-none absolute left-1/2 top-3 z-20 -translate-x-1/2 rounded-sm border border-creator-blue/40 bg-white/95 px-3 py-1.5 text-[12px] font-medium text-near-black shadow-sm"
		>
			<i class="fa-solid fa-crosshairs mr-1.5 text-creator-blue" aria-hidden="true"></i>
			{$_('scans.pick_on_map_hint')}
		</div>
	{/if}

	<div class="absolute right-3 top-3 z-10 flex items-center gap-1.5">
		<div class="flex overflow-hidden rounded-sm border border-black/10 bg-white shadow-sm">
			<button
				type="button"
				class="px-2.5 py-1.5 text-[11px] font-semibold uppercase tracking-wide transition-colors {mapStyle ===
				'terrain'
					? 'bg-creator-blue text-white'
					: 'text-warm-gray-500 hover:bg-black/5'}"
				onclick={() => (mapStyle = 'terrain')}
			>
				{$_('scans.map_terrain')}
			</button>
			<button
				type="button"
				class="border-l border-black/10 px-2.5 py-1.5 text-[11px] font-semibold uppercase tracking-wide transition-colors {mapStyle ===
				'satellite'
					? 'bg-creator-blue text-white'
					: 'text-warm-gray-500 hover:bg-black/5'}"
				onclick={() => (mapStyle = 'satellite')}
			>
				{$_('scans.map_satellite')}
			</button>
		</div>
		<button
			type="button"
			class="flex h-7 items-center gap-1.5 rounded-sm border border-black/10 bg-white px-2.5 text-[11px] font-semibold text-near-black shadow-sm hover:bg-black/5"
			onclick={() => fitToItems()}
			title={$_('scans.fit_map')}
			aria-label={$_('scans.fit_map')}
		>
			<i class="fa-solid fa-expand text-[10px]" aria-hidden="true"></i>
			<span>{$_('scans.fit_map')}</span>
		</button>
	</div>

	<div
		class="absolute bottom-3 left-3 z-10 flex flex-wrap items-center gap-3 rounded-sm border border-black/10 bg-white/95 px-2.5 py-1.5 text-[11px] text-warm-gray-500 shadow-sm"
	>
		<span class="inline-flex items-center gap-1.5">
			<span class="h-2.5 w-2.5 rounded-full bg-[#0075de]"></span>
			{$_('scans.status_assigned')}
		</span>
		<span class="inline-flex items-center gap-1.5">
			<span class="h-2.5 w-2.5 rounded-full bg-[#d97706]"></span>
			{$_('scans.status_in_progress')}
		</span>
		<span class="inline-flex items-center gap-1.5">
			<span class="h-2.5 w-2.5 rounded-full bg-[#2a9d99]"></span>
			{$_('scans.status_done')}
		</span>
	</div>
</div>

<style>
	.picking-mode :global(.maplibregl-canvas-container.maplibregl-interactive) {
		cursor: crosshair;
	}
</style>
