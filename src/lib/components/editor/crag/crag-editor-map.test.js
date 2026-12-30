import { expect, it, vi } from 'vitest';
import { ensureCragEditorLayers, syncFlightPlanPreview } from './crag-editor-map.ts';

vi.mock('$lib/map-style.ts', () => ({ maptilerTilesUrl: () => 'https://example.org/tiles.json' }));
vi.mock('@deck.gl/mapbox', () => ({
	MapboxOverlay: class {
		constructor() {
			this.setProps = vi.fn();
		}
	}
}));

function testMap() {
	const sources = new Map();
	return {
		getSource: (id) => sources.get(id),
		addSource: (id, spec) => sources.set(id, { ...spec, setData: vi.fn() }),
		getTerrain: () => ({ source: 'terrainSource' }),
		getLayer: () => undefined,
		addLayer: vi.fn(),
		addControl: vi.fn(),
		removeControl: vi.fn()
	};
}

it('keeps the satellite snapping source at native zoom without changing base style sources', () => {
	const map = testMap();
	ensureCragEditorLayers(map);
	expect(map.getSource('maptiler_planet').reparseOverscaled).toBe(false);
	const base = testMap();
	base.addSource('maptiler_planet', { reparseOverscaled: true });
	ensureCragEditorLayers(base);
	expect(base.getSource('maptiler_planet').reparseOverscaled).toBe(true);
});

it('only mounts a non-pickable overlay while previewing valid waypoints', () => {
	const map = testMap();
	ensureCragEditorLayers(map);
	syncFlightPlanPreview(map, null);
	expect(map.addControl).not.toHaveBeenCalled();
	const plan = {
		waypoints: [10, 11].map((longitude) => ({ longitude, latitude: 47, altitude: 500 }))
	};
	syncFlightPlanPreview(map, plan);
	syncFlightPlanPreview(map, plan);
	expect(map.addControl).toHaveBeenCalledOnce();
	const overlay = map.addControl.mock.calls[0][0];
	const { layers } = overlay.setProps.mock.calls[0][0];
	expect(layers.map((layer) => layer.props.pickable)).toEqual([false, false, false]);
	syncFlightPlanPreview(map, null);
	expect(map.removeControl).toHaveBeenCalledWith(overlay);
});
