import { test, expect as baseExpect } from '@playwright/test';

test.setTimeout(120000);
const expect = baseExpect.configure({ timeout: 20000 });

const SAMPLE_BG_SVG = `data:image/svg+xml;utf8,${encodeURIComponent(
	'<svg xmlns="http://www.w3.org/2000/svg" width="900" height="600"><rect width="900" height="600" fill="#d7d2c8"/></svg>'
)}`;
const SAMPLE_ICON_SVG = `data:image/svg+xml;utf8,${encodeURIComponent(
	'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10" fill="#0075de"/></svg>'
)}`;
const SAMPLE_OVERLAY_SVG = `data:image/svg+xml;utf8,${encodeURIComponent(
	'<svg xmlns="http://www.w3.org/2000/svg" width="120" height="80"><rect width="120" height="80" fill="#f59e0b"/></svg>'
)}`;

async function seed2DDraft(page) {
	await page.route('**/api/auth/get-session', (route) =>
		route.fulfill({ contentType: 'application/json', body: 'null' })
	);
	await page.route('**/api/fs/**', (route) =>
		route.fulfill({ contentType: 'application/json', body: '[]' })
	);
	await page.goto('/');
	await expect(page.getByText('Select Environment', { exact: true })).toBeVisible();
	return page.evaluate(
		async ({ bg, icon, overlay }) => {
			const { draftsState } = await import('/src/lib/state/drafts.svelte.ts');
			const { createDraft } = await import('/src/lib/state/shared-draft.ts');
			const draft = createDraft('2d', {
				workspace: {
					entry: {
						type: 'Feature',
						properties: { id: 'sonnenwand', name: 'Sonnenwand', kind: 'crag' },
						geometry: { type: 'Point', coordinates: [16, 48] }
					},
					path: '',
					childEntries: [],
					topo: {
						description: 'South-facing limestone wall',
						image2D: bg,
						imageAspectRatio: 1.5,
						backgroundFit: 'contain',
						routes: [
							{
								id: 'route-1',
								name: 'Directissima',
								type: 'sports-climbing',
								grade: { scale: 'uiaa', value: '7-', standardizedValue: '6b' },
								points2D: [
									[0.25, 0.85],
									[0.28, 0.5],
									[0.3, 0.18]
								]
							},
							{
								id: 'route-2',
								name: 'Nordkante',
								type: 'multi-pitch',
								grade: { scale: 'uiaa', value: '6+', standardizedValue: '6a' },
								pitches: [
									{
										id: 'p1',
										pitchNumber: 1,
										grade: { scale: 'uiaa', value: '6', standardizedValue: '5c' },
										points2D: [
											[0.65, 0.85],
											[0.64, 0.55]
										]
									},
									{
										id: 'p2',
										pitchNumber: 2,
										grade: { scale: 'uiaa', value: '6+', standardizedValue: '6a' },
										points2D: [
											[0.64, 0.55],
											[0.62, 0.2]
										]
									}
								]
							}
						],
						fixPoints: [
							{ id: 'fp-bolt', type: 'bolt', position2D: [0.28, 0.5] },
							{ id: 'fp-custom', type: 'custom-hut', position2D: [0.5, 0.35] }
						],
						customIcons: [{ id: 'custom-hut', name: 'Mountain Hut', icon, width: 24, height: 24 }],
						overlayImages: [
							{
								id: 'overlay-1',
								name: 'Detail Inset',
								src: overlay,
								position2D: [0.82, 0.25],
								width: 120,
								height: 80,
								placement: 'above',
								visible: true,
								locked: false
							}
						],
						outlines: [],
						textLabels: [{ id: 'txt-1', text: 'Gipfel', position2D: [0.5, 0.12] }]
					},
					access: { type: 'FeatureCollection', features: [] },
					dirtyPaths: [],
					removedPaths: [],
					images: [],
					documentsLoaded: true,
					detailsLoaded: true,
					pendingImages: []
				},
				activeWorkspaceEntryPath: 'sonnenwand',
				activeMetadataTarget: 'sonnenwand'
			});
			await draftsState.save(draft);
			return draft.id;
		},
		{ bg: SAMPLE_BG_SVG, icon: SAMPLE_ICON_SVG, overlay: SAMPLE_OVERLAY_SVG }
	);
}

test('2D editor renders routes, custom icons, overlay layers, preview mode, and PDF export', async ({
	page
}) => {
	await page.addInitScript(() => {
		window.__printedGuidebooks = [];
		const origAppend = Element.prototype.appendChild;
		Element.prototype.appendChild = function (node) {
			const res = origAppend.call(this, node);
			if (node && node.tagName === 'IFRAME') {
				try {
					const win = node.contentWindow;
					if (win) {
						win.print = () => {
							window.__printedGuidebooks.push(
								node.contentDocument?.documentElement?.outerHTML || ''
							);
							setTimeout(() => win.dispatchEvent(new Event('afterprint')), 0);
						};
					}
				} catch {
					// Ignore cross-origin iframes.
				}
			}
			return res;
		};
	});

	const draftId = await seed2DDraft(page);
	await page.goto(`/topos/2d/editor?draft=${draftId}`);

	const svg = page.getByTestId('topo-2d-canvas');
	await expect(svg).toBeVisible();

	// Routes, contrast halos, route/pitch labels, custom icon, and overlay image render in SVG.
	await expect(svg.locator('g.routes-layer path.route-halo')).toHaveCount(3);
	await expect(svg.locator('g.routes-layer path.main-path')).toHaveCount(3);
	await expect(svg.locator('text.route-label')).toHaveCount(4);
	await expect(svg.locator('g.symbols-layer g.symbol-group')).toHaveCount(2);
	await expect(svg.locator('g.images-above-layer g.overlay-image-group')).toHaveCount(1);

	// Toggling layer visibility hides and restores the overlay image layer.
	await expect(page.getByTestId('topo-layers-panel')).toBeVisible();
	await page.getByTestId('layer-visible-images').click();
	await expect(svg.locator('g.images-above-layer')).toHaveCSS('display', 'none');
	await page.getByTestId('layer-visible-images').click();
	await expect(svg.locator('g.images-above-layer')).not.toHaveCSS('display', 'none');

	// Preview mode toggles cleanly and shows the preview bar.
	await page.getByTestId('topo-preview-toggle').first().click();
	await expect(page.getByTestId('topo-preview-bar')).toBeVisible();
	await page.getByTestId('topo-preview-toggle').first().click();
	await expect(page.getByTestId('topo-preview-bar')).toHaveCount(0);

	// PDF export generates an A4 guidebook document containing the crag title and routes.
	await page.getByTestId('export-topo-pdf').click();
	await expect
		.poll(() => page.evaluate(() => window.__printedGuidebooks.length))
		.toBeGreaterThan(0);
	const html = await page.evaluate(() => window.__printedGuidebooks[0]);
	expect(html).toContain('Sonnenwand');
	expect(html).toContain('Directissima');
	expect(html).toContain('Nordkante');
	expect(html).toContain('Mountain Hut');
});
