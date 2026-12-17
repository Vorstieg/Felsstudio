import maplibregl from 'maplibre-gl';
import type { Map, Marker } from 'maplibre-gl';
import type { CragEditorSession } from '$lib/types/crag';
import { getGeometryCenter } from '$lib/assets/js/sector-utils.ts';
import type { CragSelection } from './crag-route-types.ts';

type SectorMarkerOptions = {
	state: CragEditorSession;
	getMap: () => Map | null | undefined;
	getActiveTool?: () => string;
	getSelection: () => CragSelection | null;
	selectObject: (selection: CragSelection | null) => void;
	setActiveTab: (tab: string) => void;
	onEditGeometry?: () => void;
};

export function useCragSectorMarkers({
	state,
	getMap,
	getActiveTool,
	getSelection,
	selectObject,
	setActiveTab,
	onEditGeometry
}: SectorMarkerOptions) {
	let markers: Marker[] = [];
	const isSelectTool = () => (getActiveTool ? getActiveTool() === 'select' : true);

	function applyInteractivity(element: HTMLElement) {
		const interactive = isSelectTool();
		element.classList.toggle('pointer-events-none', !interactive);
	}

	function syncInteractivity() {
		for (const item of markers) applyInteractivity(item.getElement());
	}

	function sync() {
		const map = getMap();
		if (!map) return;
		for (const item of markers) item.remove();
		markers = [];
		for (const node of state.getActiveSectors()) {
			const sector = node.entry?.properties;
			if (!sector) continue;
			const coordinates = getGeometryCenter(node.entry?.geometry);
			if (!coordinates) continue;
			const element = document.createElement('button');
			element.type = 'button';
			const path = state.getWorkspaceEntryPath(node);
			const selection = getSelection();
			element.className = `sector-marker ${selection?.type === 'entry' && selection.key === path ? 'is-selected' : ''}`;
			applyInteractivity(element);
			element.title = sector.name || sector.id || 'Sector';
			element.innerHTML = `<span>${sector.id || 'S'}</span>`;
			element.addEventListener('click', (event) => {
				if (!isSelectTool()) return;
				event.stopPropagation();
				selectObject({ type: 'entry', key: path });
				setActiveTab('info');
				onEditGeometry?.();
			});
			markers.push(
				new maplibregl.Marker({ element, draggable: false }).setLngLat(coordinates).addTo(map)
			);
		}
	}

	function cleanup() {
		for (const marker of markers) marker.remove();
		markers = [];
	}

	return { sync, syncInteractivity, cleanup };
}
