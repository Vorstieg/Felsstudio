import { describe, expect, it, vi } from 'vitest';

const createdMarkers = vi.hoisted(() => []);

vi.mock('maplibre-gl', () => ({
	default: {
		Marker: class {
			constructor({ element }) {
				this.element = element;
				createdMarkers.push(this);
			}
			setLngLat() {
				return this;
			}
			addTo() {
				return this;
			}
			getElement() {
				return this.element;
			}
			remove() {}
		}
	}
}));

import { useCragSectorMarkers } from './use-crag-sector-markers.svelte.ts';

describe('useCragSectorMarkers', () => {
	it('only selects and enters geometry edit mode when activeTool is select', () => {
		createdMarkers.length = 0;
		let activeTool = 'track';
		const selectObject = vi.fn();
		const setActiveTab = vi.fn();
		const onEditGeometry = vi.fn();
		const sectorNode = {
			entry: {
				properties: { id: 'north', name: 'North Wall' },
				geometry: { type: 'Point', coordinates: [16.05, 47.83] }
			}
		};

		const sectorMarkers = useCragSectorMarkers({
			state: {
				getActiveSectors: () => [sectorNode],
				getWorkspaceEntryPath: () => 'crags/wall/north'
			},
			getMap: () => ({}),
			getActiveTool: () => activeTool,
			getSelection: () => null,
			selectObject,
			setActiveTab,
			onEditGeometry
		});

		sectorMarkers.sync();
		expect(createdMarkers).toHaveLength(1);
		const element = createdMarkers[0].getElement();
		expect(element.classList.contains('pointer-events-none')).toBe(true);

		// Clicking while in track / parking / geometry mode must not enter geometry edit mode or swallow the click.
		for (const tool of ['track', 'parking', 'transit', 'hut', 'geometry']) {
			activeTool = tool;
			sectorMarkers.syncInteractivity();
			expect(element.classList.contains('pointer-events-none')).toBe(true);
			const click = new MouseEvent('click', { bubbles: true });
			const stopSpy = vi.spyOn(click, 'stopPropagation');
			element.dispatchEvent(click);
			expect(stopSpy).not.toHaveBeenCalled();
		}
		expect(selectObject).not.toHaveBeenCalled();
		expect(setActiveTab).not.toHaveBeenCalled();
		expect(onEditGeometry).not.toHaveBeenCalled();

		// Switching to select mode re-enables clicking the sector marker to edit its geometry.
		activeTool = 'select';
		sectorMarkers.syncInteractivity();
		expect(element.classList.contains('pointer-events-none')).toBe(false);

		const selectClick = new MouseEvent('click', { bubbles: true });
		const stopSpy = vi.spyOn(selectClick, 'stopPropagation');
		element.dispatchEvent(selectClick);
		expect(stopSpy).toHaveBeenCalledOnce();
		expect(selectObject).toHaveBeenCalledWith({ type: 'entry', key: 'crags/wall/north' });
		expect(setActiveTab).toHaveBeenCalledWith('info');
		expect(onEditGeometry).toHaveBeenCalledOnce();
	});
});
