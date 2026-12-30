import { base } from '$app/paths';
import { maptilerApiKey } from '$lib/config';
import type { StyleSpecification } from 'maplibre-gl';

const MAPTILER_KEY_PLACEHOLDER = '{MAPTILER_API_KEY}';
const FALLBACK_STYLE = 'https://demotiles.maplibre.org/style.json';

export function maptilerTilesUrl(tileset = 'v3'): string | null {
	if (!maptilerApiKey) return null;
	return `https://api.maptiler.com/tiles/${tileset}/tiles.json?key=${encodeURIComponent(maptilerApiKey)}`;
}

export async function loadMapStyle(name: string): Promise<string | StyleSpecification> {
	const response = await fetch(`${base}/${name}.json`);
	if (!response.ok) throw new Error(`Unable to load ${name} map style (${response.status})`);
	const raw = await response.text();
	if (raw.includes(MAPTILER_KEY_PLACEHOLDER)) {
		if (!maptilerApiKey) {
			console.warn(
				'MapTiler is not configured; using the fallback map style. Set VITE_MAPTILER_API_KEY.'
			);
			return FALLBACK_STYLE;
		}
		return JSON.parse(
			raw.replaceAll(MAPTILER_KEY_PLACEHOLDER, encodeURIComponent(maptilerApiKey))
		) as StyleSpecification;
	}
	return JSON.parse(raw) as StyleSpecification;
}
