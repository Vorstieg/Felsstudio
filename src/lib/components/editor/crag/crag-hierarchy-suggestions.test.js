import { describe, expect, it, vi } from 'vitest';
import {
	continentSlugForCountryCode,
	findNearbyAreaHierarchySuggestions,
	findPolygonHierarchySuggestions,
	shouldAutoApplyHierarchySuggestion,
	suggestHierarchyFromLocation
} from './crag-hierarchy-suggestions.ts';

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

const manifestEntries = [
	{
		entryPath: 'europe/austria',
		properties: { id: 'austria', name: 'Österreich', kind: 'country' },
		geometry: boxPolygon(9.5, 46.3, 17.2, 49.0)
	},
	{
		entryPath: 'europe/austria/salzburg',
		properties: { id: 'salzburg', name: 'Salzburg', kind: 'region' },
		geometry: boxPolygon(12.0, 47.0, 14.0, 48.0)
	},
	{
		entryPath: 'europe/austria/salzburg/dachstein-gebirge',
		properties: { id: 'dachstein-gebirge', name: 'Dachstein-Gebirge', kind: 'area' },
		geometry: boxPolygon(13.4, 47.4, 13.8, 47.6)
	},
	{
		entryPath: 'europe/austria/salzburg/dachstein-gebirge/bischofsmuetze',
		properties: { id: 'bischofsmuetze', name: 'Bischofsmütze', kind: 'crag' },
		geometry: boxPolygon(13.48, 47.48, 13.52, 47.52)
	}
];

describe('crag-hierarchy-suggestions', () => {
	it('maps ISO country codes to continent slugs', () => {
		expect(continentSlugForCountryCode('at')).toBe('europe');
		expect(continentSlugForCountryCode('US')).toBe('north-america');
		expect(continentSlugForCountryCode('jp')).toBe('asia');
		expect(continentSlugForCountryCode('xx')).toBeNull();
	});

	it('prefers the deepest valid polygon container for a crag (Tier 1)', () => {
		const suggestions = findPolygonHierarchySuggestions({
			coordinates: [13.5, 47.5],
			entryKind: 'crag',
			manifestEntries
		});
		expect(suggestions.map((item) => item.parentPath)).toEqual([
			'europe/austria/salzburg/dachstein-gebirge',
			'europe/austria/salzburg',
			'europe/austria'
		]);
		expect(suggestions[0]).toMatchObject({
			source: 'polygon',
			label: 'Dachstein-Gebirge',
			matchedKind: 'area',
			isNewFolder: false
		});
	});

	it('suggests the enclosing crag polygon when creating a sector', () => {
		const suggestions = findPolygonHierarchySuggestions({
			coordinates: [13.5, 47.5],
			entryKind: 'sector',
			manifestEntries
		});
		expect(suggestions[0].parentPath).toBe(
			'europe/austria/salzburg/dachstein-gebirge/bischofsmuetze'
		);
		expect(suggestions[0].matchedKind).toBe('crag');
	});

	it('skips geocoder network call when Tier 1 finds a specific area/region polygon', async () => {
		const fetchFn = vi.fn();
		const suggestions = await suggestHierarchyFromLocation({
			coordinates: [13.5, 47.5],
			entryKind: 'crag',
			manifestEntries,
			apiKey: 'test-key',
			fetchFn
		});
		expect(fetchFn).not.toHaveBeenCalled();
		expect(suggestions[0].parentPath).toBe('europe/austria/salzburg/dachstein-gebirge');
	});

	it('falls back to MapTiler reverse geocoding (Tier 3) and matches existing folders', async () => {
		const fetchFn = vi.fn().mockResolvedValue({
			ok: true,
			json: async () => ({
				features: [
					{
						place_type: ['subregion'],
						text_en: 'Bezirk Mödling',
						context: [
							{ id: 'region.1', text_en: 'Lower Austria' },
							{ id: 'country.1', text_en: 'Austria', country_code: 'at' }
						]
					}
				]
			})
		});

		const suggestions = await suggestHierarchyFromLocation({
			coordinates: [16.085, 48.035],
			entryKind: 'crag',
			manifestEntries: [manifestEntries[0]], // only country polygon matches -> refine with Tier 3
			knownFolders: new Set(['europe', 'europe/austria', 'europe/austria/lower-austria']),
			apiKey: 'test-key',
			fetchFn
		});

		expect(fetchFn).toHaveBeenCalledOnce();
		// Subregion "bezirk-moedling" is ignored because it does not exist in knownFolders;
		// existing region folder "europe/austria/lower-austria" wins over coarse country polygon.
		expect(suggestions[0]).toMatchObject({
			parentPath: 'europe/austria/lower-austria',
			source: 'geocoder',
			label: 'Austria › Lower Austria',
			isNewFolder: false
		});
		expect(suggestions.map((s) => s.parentPath)).toEqual([
			'europe/austria/lower-austria',
			'europe/austria'
		]);
	});

	it('marks brand-new region folders from Tier 3 with isNewFolder: true', async () => {
		const fetchFn = vi.fn().mockResolvedValue({
			ok: true,
			json: async () => ({
				features: [
					{
						place_type: ['region'],
						text_en: 'Tyrol',
						context: [{ id: 'country.1', text_en: 'Austria', country_code: 'at' }]
					}
				]
			})
		});

		const suggestions = await suggestHierarchyFromLocation({
			coordinates: [11.4, 47.26],
			entryKind: 'crag',
			manifestEntries: [],
			knownFolders: new Set(['europe', 'europe/austria']),
			apiKey: 'test-key',
			fetchFn
		});

		expect(suggestions[0]).toMatchObject({
			parentPath: 'europe/austria',
			isNewFolder: false
		});
		expect(suggestions[1]).toMatchObject({
			parentPath: 'europe/austria/tyrol',
			isNewFolder: true
		});
	});

	it('infers area kind for untyped manifest polygons (e.g., AVE areas without kind in manifest.json)', () => {
		const untypedManifest = [
			{
				entryPath: 'europe/austria/tyrol/kaiser-gebirge',
				properties: { id: 'kaiser-gebirge', name: 'Kaiser-Gebirge', type: [] },
				geometry: boxPolygon(12.2, 47.5, 12.45, 47.65)
			},
			{
				entryPath: 'europe/austria/tyrol/kaiser-gebirge/wilder-kaiser',
				properties: { id: 'wilder-kaiser', name: 'Wilder Kaiser', type: [] },
				geometry: boxPolygon(12.25, 47.53, 12.4, 47.6)
			}
		];
		const suggestions = findPolygonHierarchySuggestions({
			coordinates: [12.32, 47.56],
			entryKind: 'crag',
			manifestEntries: untypedManifest
		});
		expect(suggestions.map((s) => s.parentPath)).toEqual([
			'europe/austria/tyrol/kaiser-gebirge/wilder-kaiser',
			'europe/austria/tyrol/kaiser-gebirge'
		]);
	});

	it('never auto-applies in review drafts or over pre-existing parent paths', () => {
		// Reviewing a newly added entry like Chiemgauer Alpen must never relocate it.
		expect(
			shouldAutoApplyHierarchySuggestion({
				isReview: true,
				hasSourcePath: false,
				hasManualSelection: false,
				currentParentPath: 'europe/austria/tyrol'
			})
		).toBe(false);
		expect(
			shouldAutoApplyHierarchySuggestion({
				isReview: true,
				hasSourcePath: false,
				hasManualSelection: false,
				currentParentPath: ''
			})
		).toBe(false);
		// Non-review entries that already have a parent path (e.g. reopened draft or child sector) stay put.
		expect(
			shouldAutoApplyHierarchySuggestion({
				isReview: false,
				hasSourcePath: false,
				hasManualSelection: false,
				currentParentPath: 'europe/austria/tyrol'
			})
		).toBe(false);
		// Saved repository entries never auto-move.
		expect(
			shouldAutoApplyHierarchySuggestion({
				isReview: false,
				hasSourcePath: true,
				hasManualSelection: false,
				currentParentPath: ''
			})
		).toBe(false);
	});

	it('auto-applies for brand-new unplaced entries and updates while still auto-placed', () => {
		// Brand-new crag with empty parentPath gets auto-placed.
		expect(
			shouldAutoApplyHierarchySuggestion({
				isReview: false,
				hasSourcePath: false,
				hasManualSelection: false,
				currentParentPath: ''
			})
		).toBe(true);
		// Moving the pin updates the path as long as it still matches the last auto-applied path.
		expect(
			shouldAutoApplyHierarchySuggestion({
				isReview: false,
				hasSourcePath: false,
				hasManualSelection: false,
				currentParentPath: 'europe/austria/vienna',
				lastAutoAppliedParentPath: 'europe/austria/vienna'
			})
		).toBe(true);
		// Once the user picks a folder manually, auto-apply stops.
		expect(
			shouldAutoApplyHierarchySuggestion({
				isReview: false,
				hasSourcePath: false,
				hasManualSelection: true,
				currentParentPath: 'europe/austria/vienna',
				lastAutoAppliedParentPath: 'europe/austria/vienna'
			})
		).toBe(false);
	});

	it('ranks a depth-1 continent polygon below country polygons and still refines with Tier 3', async () => {
		const europeAndFrance = [
			{
				entryPath: 'europe',
				properties: { id: 'europe', name: 'Europa', kind: 'region' },
				geometry: boxPolygon(-10, 35, 35, 70)
			},
			{
				entryPath: 'europe/france',
				properties: { id: 'france', name: 'Frankreich', kind: 'country' },
				geometry: boxPolygon(-5, 42, 9, 51)
			}
		];
		const fetchFn = vi.fn().mockResolvedValue({
			ok: true,
			json: async () => ({
				features: [
					{
						place_type: ['region'],
						text_en: 'Auvergne-Rhône-Alpes',
						context: [{ id: 'country.1', text_en: 'France', country_code: 'fr' }]
					}
				]
			})
		});

		const cragSuggestions = await suggestHierarchyFromLocation({
			coordinates: [5.7, 45.2],
			entryKind: 'crag',
			manifestEntries: europeAndFrance,
			knownFolders: new Set(['europe', 'europe/france', 'europe/france/auvergne-rhone-alpes']),
			apiKey: 'test-key',
			fetchFn
		});
		expect(fetchFn).toHaveBeenCalledOnce();
		expect(cragSuggestions.map((s) => s.parentPath)).toEqual([
			'europe/france/auvergne-rhone-alpes',
			'europe/france',
			'europe'
		]);

		const countrySuggestions = findPolygonHierarchySuggestions({
			coordinates: [5.7, 45.2],
			entryKind: 'country',
			manifestEntries: europeAndFrance
		});
		expect(countrySuggestions.map((s) => s.parentPath)).toEqual(['europe']);
	});

	it('allows nested sub-areas when editing an area entry and supports untyped areas deeper than depth 5', () => {
		const nestedManifest = [
			{
				entryPath: 'europe/austria/lower-austria',
				properties: { id: 'lower-austria', name: 'Niederösterreich', kind: 'region' },
				geometry: boxPolygon(14.5, 47.4, 17.0, 49.0)
			},
			{
				entryPath: 'europe/austria/lower-austria/gutensteiner-alpen',
				properties: { id: 'gutensteiner-alpen', name: 'Gutensteiner Alpen', kind: 'area' },
				geometry: boxPolygon(15.6, 47.7, 16.2, 48.05)
			},
			{
				entryPath: 'europe/austria/lower-austria/gutensteiner-alpen/hohe-wand',
				properties: { id: 'hohe-wand', name: 'Hohe Wand', type: ['sport', 'multipitch'] },
				geometry: boxPolygon(16.01, 47.8, 16.09, 47.86)
			},
			{
				entryPath: 'europe/austria/lower-austria/gutensteiner-alpen/hohe-wand/bereich-postl-oetk',
				properties: { id: 'bereich-postl-oetk', name: 'Bereich Postl/ÖTK', type: [] },
				geometry: boxPolygon(16.04, 47.825, 16.055, 47.835)
			},
			{
				entryPath:
					'europe/austria/lower-austria/gutensteiner-alpen/hohe-wand/bereich-postl-oetk/oetk-klettergarten',
				properties: { id: 'oetk-klettergarten', name: 'ÖTK-Klettergarten', kind: 'crag' },
				geometry: boxPolygon(16.047, 47.829, 16.049, 47.831)
			}
		];

		// Editing an area inside Hohe Wand should suggest Hohe Wand and Gutensteiner Alpen.
		const areaSuggestions = findPolygonHierarchySuggestions({
			coordinates: [16.048, 47.83],
			entryKind: 'area',
			manifestEntries: nestedManifest,
			excludePath: 'europe/austria/lower-austria/gutensteiner-alpen/hohe-wand/bereich-postl-oetk'
		});
		expect(areaSuggestions.map((s) => s.parentPath)).toEqual([
			'europe/austria/lower-austria/gutensteiner-alpen/hohe-wand',
			'europe/austria/lower-austria/gutensteiner-alpen',
			'europe/austria/lower-austria'
		]);

		// Editing a crag inside depth-6 untyped sub-area should detect Bereich Postl/ÖTK first.
		const cragSuggestions = findPolygonHierarchySuggestions({
			coordinates: [16.048, 47.83],
			entryKind: 'crag',
			manifestEntries: nestedManifest
		});
		expect(cragSuggestions.map((s) => s.parentPath)).toEqual([
			'europe/austria/lower-austria/gutensteiner-alpen/hohe-wand/bereich-postl-oetk',
			'europe/austria/lower-austria/gutensteiner-alpen/hohe-wand',
			'europe/austria/lower-austria/gutensteiner-alpen',
			'europe/austria/lower-austria'
		]);
	});

	it('detects smaller point-geometry and descendant-cluster areas inside a broader AVE polygon', async () => {
		const lowerAustriaManifest = [
			{
				entryPath: 'europe/austria/lower-austria',
				properties: { id: 'lower-austria', name: 'Niederösterreich', kind: 'region' },
				geometry: boxPolygon(14.5, 47.4, 17.0, 49.0)
			},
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
				entryPath: 'europe/austria/lower-austria/gutensteiner-alpen/hohe-wand/bereich-postl-oetk',
				properties: { id: 'bereich-postl-oetk', name: 'Bereich Postl/ÖTK', kind: 'area' },
				geometry: { type: 'Point', coordinates: [16.0477, 47.83] }
			},
			{
				entryPath:
					'europe/austria/lower-austria/gutensteiner-alpen/hohe-wand/bereich-postl-oetk/oetk-klettergarten',
				properties: { id: 'oetk-klettergarten', name: 'ÖTK-Klettergarten', kind: 'crag' },
				geometry: boxPolygon(16.0472, 47.8298, 16.0481, 47.8302)
			},
			{
				entryPath: 'europe/austria/lower-austria/gutensteiner-alpen/hohe-wand/wildenauersteig',
				properties: { id: 'wildenauersteig', name: 'Wildenauersteig', kind: 'crag' },
				geometry: { type: 'Point', coordinates: [16.0208, 47.8104] }
			},
			{
				entryPath: 'europe/austria/lower-austria/gutensteiner-alpen/hohe-wand/waehringersteig',
				properties: { id: 'waehringersteig', name: 'Währingersteig', kind: 'crag' },
				geometry: { type: 'Point', coordinates: [16.0897, 47.8576] }
			}
		];

		// Right next to ÖTK-Klettergarten (120m): suggests Bereich Postl/ÖTK -> Hohe Wand -> Gutensteiner Alpen.
		const postlSuggestions = await suggestHierarchyFromLocation({
			coordinates: [16.0483, 47.829],
			entryKind: 'crag',
			manifestEntries: lowerAustriaManifest,
			apiKey: 'test-key',
			fetchFn: vi.fn()
		});
		expect(postlSuggestions.slice(0, 3).map((s) => s.parentPath)).toEqual([
			'europe/austria/lower-austria/gutensteiner-alpen/hohe-wand/bereich-postl-oetk',
			'europe/austria/lower-austria/gutensteiner-alpen/hohe-wand',
			'europe/austria/lower-austria/gutensteiner-alpen'
		]);
		expect(postlSuggestions[0]).toMatchObject({
			source: 'proximity',
			label: 'Bereich Postl/ÖTK',
			matchedKind: 'area',
			isNewFolder: false
		});

		// On the SW end of Hohe Wand (Gebirgsvereinssteig, 135m from Wildenauersteig, 3.1km from Postl/ÖTK):
		// suggests Hohe Wand (not Bereich Postl/ÖTK) ahead of Gutensteiner Alpen.
		const swSuggestions = await suggestHierarchyFromLocation({
			coordinates: [16.0198, 47.8094],
			entryKind: 'crag',
			manifestEntries: lowerAustriaManifest,
			apiKey: 'test-key',
			fetchFn: vi.fn()
		});
		expect(swSuggestions.slice(0, 2).map((s) => s.parentPath)).toEqual([
			'europe/austria/lower-austria/gutensteiner-alpen/hohe-wand',
			'europe/austria/lower-austria/gutensteiner-alpen'
		]);

		// Flatzer Wand is 7km south in Gutensteiner Alpen: stays in Gutensteiner Alpen, not Hohe Wand.
		const flatzerSuggestions = await suggestHierarchyFromLocation({
			coordinates: [16.0034, 47.7472],
			entryKind: 'crag',
			manifestEntries: lowerAustriaManifest,
			apiKey: 'test-key',
			fetchFn: vi.fn()
		});
		expect(flatzerSuggestions[0].parentPath).toBe(
			'europe/austria/lower-austria/gutensteiner-alpen'
		);
	});

	it('respects exact parent polygon boundaries and never crosses into a neighboring polygon branch', async () => {
		const neighboringManifest = [
			{
				entryPath: 'europe/austria/lower-austria/wienerwald',
				properties: { id: 'wienerwald', name: 'Wienerwald', kind: 'area' },
				geometry: boxPolygon(15.8, 48.0, 16.3, 48.3)
			},
			{
				entryPath: 'europe/austria/lower-austria/gutensteiner-alpen',
				properties: { id: 'gutensteiner-alpen', name: 'Gutensteiner Alpen', kind: 'area' },
				geometry: boxPolygon(15.8, 47.7, 16.3, 47.999)
			},
			{
				entryPath: 'europe/austria/lower-austria/gutensteiner-alpen/border-area',
				properties: { id: 'border-area', name: 'Border Area', kind: 'area' },
				geometry: { type: 'Point', coordinates: [16.05, 47.998] }
			}
		];

		// Point is inside Wienerwald (only ~330m north of Border Area in Gutensteiner Alpen).
		const suggestions = await suggestHierarchyFromLocation({
			coordinates: [16.05, 48.001],
			entryKind: 'crag',
			manifestEntries: neighboringManifest
		});
		expect(suggestions.map((s) => s.parentPath)).toEqual([
			'europe/austria/lower-austria/wienerwald'
		]);
	});

	it('detects a nearby smaller area polygon boundary and nearby crags for sectors', () => {
		const localManifest = [
			{
				entryPath: 'europe/austria/lower-austria/gutensteiner-alpen/hohe-wand',
				properties: { id: 'hohe-wand', name: 'Hohe Wand', kind: 'area' },
				geometry: boxPolygon(16.02, 47.81, 16.08, 47.85)
			},
			{
				entryPath: 'europe/austria/lower-austria/gutensteiner-alpen/hohe-wand/skywalk',
				properties: { id: 'skywalk', name: 'Skywalk', kind: 'crag' },
				geometry: { type: 'Point', coordinates: [16.048, 47.83] }
			}
		];

		// Pin ~300m outside the Hohe Wand cliff polygon still matches Hohe Wand via Tier 2 boundary proximity.
		const nearArea = findNearbyAreaHierarchySuggestions({
			coordinates: [16.05, 47.8075],
			entryKind: 'crag',
			manifestEntries: localManifest
		});
		expect(nearArea[0]).toMatchObject({
			parentPath: 'europe/austria/lower-austria/gutensteiner-alpen/hohe-wand',
			source: 'proximity',
			label: 'Hohe Wand'
		});

		// Sector ~100m from a Point crag matches that crag first.
		const nearSector = findNearbyAreaHierarchySuggestions({
			coordinates: [16.0485, 47.8305],
			entryKind: 'sector',
			manifestEntries: localManifest
		});
		expect(nearSector[0]).toMatchObject({
			parentPath: 'europe/austria/lower-austria/gutensteiner-alpen/hohe-wand/skywalk',
			source: 'proximity',
			matchedKind: 'crag'
		});
	});
});
