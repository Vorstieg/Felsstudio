import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { addMessages, init, locale } from 'svelte-i18n';
import en from '$lib/i18n/locales/en.json';
import de from '$lib/i18n/locales/de.json';

const mocks = vi.hoisted(() => ({
	listDir: vi.fn(),
	fetchCragsFromManifest: vi.fn(),
	cragEditorState: null,
	draft: null
}));

vi.mock('$lib/api/felslager.ts', () => ({
	listDir: mocks.listDir
}));

vi.mock('$lib/assets/js/fetchCrags.ts', () => ({
	fetchCragsFromManifest: mocks.fetchCragsFromManifest
}));

vi.mock('$lib/state/crag-session.svelte.ts', () => ({
	getCragEditorSession: () => mocks.cragEditorState
}));

vi.mock('../use-draft-editor.svelte', () => ({
	getDraftEditor: () => mocks.draft
}));

import CragHierarchyPlacement from './CragHierarchyPlacement.svelte';
import CragHierarchyModal from './CragHierarchyModal.svelte';

function boxPolygon(minLng, minLat, maxLng, maxLat) {
	return {
		type: 'Polygon',
		coordinates: [
			[
				[minLng, minLat],
				[maxLng, minLat],
				[maxLng, maxLat],
				[minLng, maxLat],
				[minLng, minLat]
			]
		]
	};
}

describe('CragHierarchyPlacement & CragHierarchyModal', () => {
	beforeEach(async () => {
		addMessages('en', en);
		addMessages('de', de);
		await init({ fallbackLocale: 'en', initialLocale: 'de' });
		locale.set('de');

		mocks.listDir.mockReset();
		mocks.fetchCragsFromManifest.mockReset();

		const activeNode = {
			clientId: 'node-1',
			id: 'gebirgsvereinssteig',
			path: 'europe/austria/lower-austria',
			sourcePath: 'europe/austria/lower-austria/gebirgsvereinssteig',
			entry: {
				type: 'Feature',
				properties: {
					id: 'gebirgsvereinssteig',
					name: 'Gebirgsvereinssteig',
					kind: 'crag'
				},
				geometry: {
					type: 'Point',
					coordinates: [16.0483, 47.829]
				}
			}
		};

		mocks.cragEditorState = {
			getActiveWorkspaceEntry: () => activeNode,
			getActiveEntry: () => activeNode.entry,
			getWorkspaceEntryPath: (node) => [node.path, node.id].filter(Boolean).join('/'),
			getWorkspaceEntry: () => null,
			remapWorkspacePaths: vi.fn()
		};
		mocks.draft = { reviewId: null };
	});

	afterEach(() => {
		cleanup();
		vi.useRealTimers();
	});

	it('displays the full suggested path without truncation and detects smaller areas', async () => {
		const deepAreaPath =
			'europe/austria/lower-austria/gutensteiner-alpen/hohe-wand/bereich-postl-oetk';
		mocks.listDir.mockResolvedValue([
			{ type: 'dir', path: 'europe/austria/lower-austria/gutensteiner-alpen' },
			{ type: 'dir', path: 'europe/austria/lower-austria/gutensteiner-alpen/hohe-wand' },
			{ type: 'dir', path: deepAreaPath }
		]);
		mocks.fetchCragsFromManifest.mockResolvedValue([
			{
				entryPath: 'europe/austria/lower-austria/gutensteiner-alpen',
				properties: { id: 'gutensteiner-alpen', name: 'Gutensteiner Alpen', kind: 'area' },
				geometry: boxPolygon(15.6, 47.7, 16.2, 48.05)
			},
			{
				entryPath: 'europe/austria/lower-austria/gutensteiner-alpen/hohe-wand',
				properties: { id: 'hohe-wand', name: 'Hohe Wand', kind: 'area' },
				geometry: { type: 'Point', coordinates: [16.055, 47.833] }
			},
			{
				entryPath: deepAreaPath,
				properties: { id: 'bereich-postl-oetk', name: 'Bereich Postl/ÖTK', kind: 'area' },
				geometry: { type: 'Point', coordinates: [16.0477, 47.83] }
			}
		]);

		render(CragHierarchyPlacement, { compact: true });

		await waitFor(
			() => {
				expect(screen.getByText('Bereich Postl/ÖTK')).toBeInTheDocument();
			},
			{ timeout: 2000 }
		);

		const pathElement = screen.getByTitle(deepAreaPath);
		expect(pathElement).toBeInTheDocument();
		expect(pathElement.textContent).toBe(deepAreaPath);
		expect(pathElement.className).not.toContain('truncate');
		expect(pathElement.className).toContain('break-words');

		await fireEvent.click(screen.getByRole('button', { name: 'Aus Lage übernehmen' }));
		expect(mocks.cragEditorState.remapWorkspacePaths).toHaveBeenCalledWith(
			'europe/austria/lower-austria/gebirgsvereinssteig',
			deepAreaPath
		);
	});

	it('renders full wrapped paths and proximity badges in CragHierarchyModal', () => {
		const deepAreaPath =
			'europe/austria/lower-austria/gutensteiner-alpen/hohe-wand/bereich-postl-oetk';
		render(CragHierarchyModal, {
			parentPath: 'europe/austria/lower-austria',
			cragSlug: 'oetk-steig-blutspur',
			knownFolders: new Set([deepAreaPath]),
			suggestions: [
				{
					parentPath: deepAreaPath,
					source: 'proximity',
					label: 'Bereich Postl/ÖTK',
					matchedKind: 'area',
					isNewFolder: false
				}
			]
		});

		const pathElement = screen.getByTitle(deepAreaPath);
		expect(pathElement.textContent).toBe(deepAreaPath);
		expect(pathElement.className).not.toContain('truncate');
		expect(screen.getByText('Nahes Gebiet')).toBeInTheDocument();
	});
});
