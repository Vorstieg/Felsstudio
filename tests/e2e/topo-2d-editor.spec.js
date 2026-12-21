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

async function seed2DDraft(page, topo = null) {
	await page.addInitScript(() => localStorage.setItem('felsstudio_locale', 'en'));
	await page.route('**/api/auth/get-session', (route) =>
		route.fulfill({ contentType: 'application/json', body: 'null' })
	);
	await page.route('**/api/fs/**', (route) =>
		route.fulfill({ contentType: 'application/json', body: '[]' })
	);
	await page.goto('/');
	await expect(page.getByText('Select Environment', { exact: true })).toBeVisible();
	return page.evaluate(
		async ({ bg, icon, overlay, topo }) => {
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
			if (topo) draft.workspace.topo = topo;
			await draftsState.save(draft);
			return draft.id;
		},
		{ topo, bg: SAMPLE_BG_SVG, icon: SAMPLE_ICON_SVG, overlay: SAMPLE_OVERLAY_SVG }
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

test('photo detections stay private to the preview until reviewed and accepted', async ({
	page
}) => {
	const draftId = await seed2DDraft(page, { routes: [], image2D: null });
	await page.goto(`/topos/2d/editor?draft=${draftId}`);
	const svg = page.getByTestId('topo-2d-canvas');
	await expect(svg).toBeVisible();

	const png = await page.evaluate(() => {
		const image = document.createElement('canvas');
		image.width = 1200;
		image.height = 800;
		return image.toDataURL().split(',')[1];
	});

	const result = {
		width: 1200,
		height: 800,
		detections: [
			{ class: 'bolt', bbox: [590, 390, 610, 410], confidence: 0.94 },
			{ class: 'bolt', bbox: [590, 490, 610, 510], confidence: 0.8 },
			{ class: 'anchor', bbox: [590, 190, 610, 210], confidence: 0.7 },
			{ class: 'bolt', bbox: [590, 290, 610, 310], confidence: 0.6 }
		]
	};
	let cancelled = false;
	let uploads = 0;
	await page.route('**/api/processing/photos**', async (route) => {
		const request = route.request();
		if (request.method() === 'DELETE') return route.fulfill({ status: 204 });
		if (request.url().endsWith('/cancel')) {
			cancelled = true;
			return route.fulfill({ json: { id: 'preview', status: 'cancelled' } });
		}
		if (request.method() === 'POST') {
			expect(request.headers()['content-type']).toBe('image/png');
			uploads++;
			if (uploads === 2) return route.fulfill({ status: 503 });
			return route.fulfill({ status: 202, json: { id: 'preview', status: 'queued', progress: 0 } });
		}
		return route.fulfill({
			json:
				uploads === 1
					? { id: 'preview', status: 'processing', progress: 25 }
					: { id: 'preview', status: 'completed', progress: 100, result }
		});
	});
	await page
		.getByRole('button', { name: /photo tools/i })
		.first()
		.click();
	await page
		.getByRole('dialog')
		.locator('input[type="file"]')
		.first()
		.setInputFiles({
			name: 'wall.png',
			mimeType: 'image/png',
			buffer: Buffer.from(png, 'base64')
		});
	const detect = page.getByTestId('photo-detect');
	await detect.click();
	await expect(page.getByRole('dialog').getByRole('status')).toContainText('25 %');
	await page.getByTestId('photo-cancel').click();
	await expect.poll(() => cancelled).toBe(true);
	await detect.click();
	await expect(page.getByRole('dialog').getByRole('status')).toContainText('Detection failed');
	await detect.click();

	const markers = page.getByTestId('photo-marker');
	const symbols = svg.locator('g.symbols-layer g.symbol-group');
	await expect(markers).toHaveCount(4);
	await expect(symbols).toHaveCount(0);
	const first = await markers.first().boundingBox();
	const bounds = await svg.boundingBox();
	const x = first.x + first.width / 2;
	const y = first.y + first.height / 2;
	expect(Math.abs(x - bounds.x - bounds.width / 2)).toBeLessThan(2);
	expect(Math.abs(y - bounds.y - bounds.height / 2)).toBeLessThan(2);
	await page.mouse.move(x, y);
	await page.mouse.down();
	await page.mouse.move(x + 24, y, { steps: 4 });
	await page.mouse.up();
	expect((await markers.first().boundingBox()).x).toBeCloseTo(first.x + 24, 0);
	await page.getByTestId('photo-type').selectOption('belay');
	await page.getByTestId('photo-accept').click();
	await expect(symbols).toHaveCount(1);
	await markers.first().click();
	await page.getByTestId('photo-reject').click();
	await expect(markers).toHaveCount(2);
	await page.getByTestId('photo-accept-all').click();
	await expect(symbols).toHaveCount(3);
	await page.keyboard.press('Control+z');
	await expect(symbols).toHaveCount(1);
	await page.keyboard.press('Control+y');
	await expect(symbols).toHaveCount(3);
	await expect
		.poll(() =>
			page.evaluate(async (id) => {
				const { draftsState } = await import('/src/lib/state/drafts.svelte.ts');
				const draft = await draftsState.get(id);
				return draft.workspace.topo.fixPoints?.map((point) => point.type);
			}, draftId)
		)
		.toEqual(['belay', 'belay', 'bolt']);
	await page.reload();
	await expect(symbols).toHaveCount(3);
	await expect(markers).toHaveCount(0);
});

test('2D route suggestion previews the edited fixpoints and supports undo and redo', async ({
	page
}) => {
	const wall = process.env.WALL_PHOTO;
	if (wall)
		await page.route('**/route-photo.jpg', (route) =>
			route.fulfill({ path: wall, contentType: 'image/jpeg' })
		);
	const draftId = await seed2DDraft(page, {
		image2D: wall ? '/route-photo.jpg' : SAMPLE_BG_SVG,
		imageAspectRatio: wall ? 3072 / 4080 : 1.5,
		routes: [],
		fixPoints: [
			[0.43, 0.82],
			[0.44, 0.64],
			[0.48, 0.49],
			[0.5, 0.36],
			[0.49, 0.25],
			[0.54, 0.16]
		].map((position2D, i) => ({
			id: 'symbol-' + i,
			type: i === 5 ? 'belay' : 'bolt',
			position2D,
			scale2D: i === 5 ? 1 : 0.5
		}))
	});
	await page.goto(`/topos/2d/editor?draft=${draftId}`);
	const lines = page.getByTestId('topo-2d-canvas').locator('g.routes-layer path.main-path');
	await page
		.getByRole('button', { name: /photo tools/i })
		.first()
		.click();
	await page.getByTestId('photo-routes').click();
	await page.getByTestId('photo-route-preview').click();
	await expect(page.getByTestId('photo-route-line')).toBeVisible();
	await expect(lines).toHaveCount(0);
	if (wall) await page.screenshot({ path: 'artifacts/topo-automation/route-preview.png' });
	await page.getByTestId('photo-route-add').click();
	await expect(lines).toHaveCount(1);
	await expect(page.getByTestId('photo-route-preview')).toHaveCount(0);
	await page.keyboard.press('Control+z');
	await expect(lines).toHaveCount(0);
	await page.keyboard.press('Control+y');
	await expect(lines).toHaveCount(1);
	if (wall) await page.screenshot({ path: 'artifacts/topo-automation/route-added.png' });
});

test('rock prompts refine one editable outline before acceptance', async ({ page }) => {
	await page.goto('about:blank');
	const image2D = await page.evaluate(() => {
		const canvas = document.createElement('canvas');
		canvas.width = 900;
		canvas.height = 600;
		return canvas.toDataURL();
	});
	const draftId = await seed2DDraft(page, { image2D, imageAspectRatio: 1.5, routes: [] });
	const clicks = [];
	await page.route('**/api/processing/photos**', async (route) => {
		const req = route.request();
		if (req.method() === 'DELETE') return route.fulfill({ status: 204 });
		clicks.push(JSON.parse(new URL(req.url()).searchParams.get('points')));
		const outline = [
			[100, 100],
			[800, 100],
			[800, 500],
			[100, 500 - clicks.length * 25]
		];
		return route.fulfill({
			json: { id: 'segment', status: 'completed', result: { width: 900, height: 600, outline } }
		});
	});
	await page.goto('/topos/2d/editor?draft=' + draftId);
	await page
		.getByRole('button', { name: /^outline/i })
		.first()
		.click();
	await page.getByTestId('outline-mode-mask').click();
	const target = page.getByTestId('rock-target');
	const preview = page.getByTestId('rock-preview');
	const outlines = page.getByTestId('topo-2d-canvas').locator('g.outline-group');
	await target.click();
	await expect(preview).toBeVisible();
	const initial = await preview.getAttribute('points');
	await page.getByTestId('rock-exclude').click();
	const bounds = await target.boundingBox();
	await target.click({ position: { x: bounds.width * 0.55, y: bounds.height * 0.6 } });
	await expect(preview).not.toHaveAttribute('points', initial);
	expect(clicks[1].map((p) => p[2])).toEqual([1, 0]);
	expect(clicks[1][0][0]).toBeCloseTo(0.5, 2);
	expect(clicks[1][1][1]).toBeCloseTo(0.6, 2);
	await expect(outlines).toHaveCount(0);
	await page.getByTestId('rock-accept').click();
	await expect(outlines).toHaveCount(1);
	await expect(preview).toHaveCount(0);
	await page.keyboard.press('Control+z');
	await expect(outlines).toHaveCount(0);
	await page.keyboard.press('Control+y');
	await expect(outlines).toHaveCount(1);
});

test('magnetic outline follows a ledge locally and commits the pinned spans together', async ({
	page
}) => {
	const wall = process.env.TRACE_PHOTO;
	if (wall)
		await page.route('**/trace-photo.jpg', (route) =>
			route.fulfill({ path: wall, contentType: 'image/jpeg' })
		);
	const image2D = wall
		? '/trace-photo.jpg'
		: await page.evaluate(() => {
				const canvas = document.createElement('canvas');
				canvas.width = 960;
				canvas.height = 540;
				const ctx = canvas.getContext('2d');
				ctx.fillStyle = '#eee';
				ctx.fillRect(0, 0, 960, 540);
				ctx.fillStyle = '#333';
				ctx.beginPath();
				ctx.moveTo(0, 270);
				ctx.lineTo(336, 270);
				ctx.quadraticCurveTo(408, 246, 480, 270);
				ctx.lineTo(960, 270);
				ctx.lineTo(960, 540);
				ctx.lineTo(0, 540);
				ctx.fill();
				return canvas.toDataURL();
			});
	let uploads = 0;
	page.on('request', (req) => {
		if (req.url().includes('/processing/photos')) uploads++;
	});
	const draftId = await seed2DDraft(page, { image2D, imageAspectRatio: 16 / 9, routes: [] });
	await page.goto('/topos/2d/editor?draft=' + draftId);
	await page
		.getByRole('button', { name: /^outline/i })
		.first()
		.click();
	await page.getByTestId('outline-mode-trace').click();
	const target = page.getByTestId('trace-target');
	await expect(target).toBeVisible();
	const b = await target.boundingBox();
	const at = (x, y) => [b.x + b.width * x, b.y + b.height * y];
	const a = wall ? at(0.34, 0.55) : at(0.35, 0.5);
	const mid = wall ? at(0.456, 0.39) : at(0.5, 0.5);
	const end = wall ? at(0.592, 0.335) : at(0.63, 0.5);
	await page.mouse.click(...a);
	await page.mouse.move(...mid, { steps: 10 });
	const preview = page.getByTestId('trace-preview');
	await expect(preview).toBeVisible();
	if (!wall) expect((await preview.getAttribute('points')).split(' ').length).toBeGreaterThan(2);
	await page.mouse.click(...mid);
	await page.getByTestId('trace-undo').click();
	await expect(page.getByTestId('trace-fixed')).toHaveCount(0);
	await page.mouse.click(...mid);
	await page.keyboard.down('Shift');
	await page.mouse.move(...end);
	await expect(preview).toHaveAttribute('stroke-dasharray', /.+/);
	await page.keyboard.up('Shift');
	await page.mouse.move(end[0] - 1, end[1]);
	await page.mouse.move(...end);
	const outlines = page.getByTestId('topo-2d-canvas').locator('g.outline-group');
	await expect(outlines).toHaveCount(0);
	if (wall) await page.screenshot({ path: 'artifacts/topo-automation/trace-preview.png' });
	await page.mouse.dblclick(...end);
	await expect(outlines).toHaveCount(1);
	if (wall) await page.screenshot({ path: 'artifacts/topo-automation/trace-finished.png' });
	await page.keyboard.press('Control+z');
	await expect(outlines).toHaveCount(0);
	await page.keyboard.press('Control+y');
	await expect(outlines).toHaveCount(1);
	await page.mouse.move(...a);
	await page.mouse.down();
	await page.mouse.move(...mid, { steps: 18 });
	await page.mouse.up();
	await page.getByTestId('trace-finish').click();
	await expect(outlines).toHaveCount(2);
	await page.getByTestId('outline-mode-brush').click();
	await expect(target).toHaveCount(0);
	await expect(page.getByText('Follow photo edges')).toHaveCount(0);
	await page.mouse.move(...a);
	await page.mouse.down();
	await page.mouse.move(...mid, { steps: 12 });
	await page.mouse.up();
	await expect(outlines).toHaveCount(3);
	await expect
		.poll(() =>
			page.evaluate(async (id) => {
				const { draftsState } = await import('/src/lib/state/drafts.svelte.ts');
				return (await draftsState.get(id)).workspace.topo.outlines?.map((o) => o.closed);
			}, draftId)
		)
		.toEqual([false, false, true]);
	expect(uploads).toBe(0);
});

test('guided route alternatives, corrections, cancellation and draft history', async ({ page }) => {
	const fixPoints = [
		[0.5, 0.85],
		[0.5, 0.7],
		[0.465, 0.55],
		[0.535, 0.55],
		[0.5, 0.4],
		[0.5, 0.25]
	].map((position2D, i) => ({ id: 'guide-' + i, position2D, type: i === 5 ? 'belay' : 'bolt' }));
	const draftId = await seed2DDraft(page, {
		image2D: SAMPLE_BG_SVG,
		imageAspectRatio: 1.5,
		routes: [],
		fixPoints
	});
	await page.goto('/topos/2d/editor?draft=' + draftId);
	const lines = page.getByTestId('topo-2d-canvas').locator('g.routes-layer path.main-path');
	await page
		.getByRole('button', { name: /photo tools/i })
		.first()
		.click();
	await page.getByTestId('photo-routes').click();
	await page.getByTestId('photo-route-guided').click();
	const point = (i) => page.locator('[data-testid="photo-route-point"][data-id="guide-' + i + '"]');
	const line = page.getByTestId('photo-route-line');
	await point(5).click();
	await point(0).click();
	await expect(line).toBeVisible();
	const initial = await line.getAttribute('points');
	await page.getByTestId('photo-route-alternative').nth(1).click();
	await expect(line).not.toHaveAttribute('points', initial);
	await page.getByTestId('photo-route-reset').click();
	await expect(line).toHaveCount(0);
	await expect(lines).toHaveCount(0);
	await point(0).click();
	await point(5).click();
	const matched = (await point(2).getAttribute('data-state')) === 'matched' ? 2 : 3;
	await point(matched).click();
	await expect(point(matched)).toHaveAttribute('data-state', 'excluded');
	await point(matched).click();
	await expect(point(matched)).toHaveAttribute('data-state', 'included');
	const add = page.getByTestId('photo-route-add');
	await add.click();
	await expect(lines).toHaveCount(1);
	await page.keyboard.press('Control+z');
	await expect(lines).toHaveCount(0);
	await page.keyboard.press('Control+y');
	await expect(lines).toHaveCount(1);
	const ids = [0, 1, matched, 4, 5];
	await expect
		.poll(() =>
			page.evaluate(async (id) => {
				const { draftsState } = await import('/src/lib/state/drafts.svelte.ts');
				const route = (await draftsState.get(id)).workspace.topo.routes[0];
				return route && [route.fixPoints, route.points2D, route.boltAmount];
			}, draftId)
		)
		.toEqual([ids.map((i) => fixPoints[i].id), ids.map((i) => fixPoints[i].position2D), 4]);
	await page.reload();
	await expect(lines).toHaveCount(1);
	await page
		.getByRole('button', { name: /photo tools/i })
		.first()
		.click();
	await page.getByTestId('photo-routes').click();
	await page.getByTestId('photo-route-guided').click();
	await point(0).click();
	await point(5).click();
	await expect(add).toBeDisabled();
});

test('search a route gap with a native crop, cancel, retry and review a unique detection', async ({
	page
}) => {
	// A portrait sensor image with EXIF orientation 6 displays as 1200 × 800.
	const sensor = await page.evaluate(() => {
		const canvas = document.createElement('canvas');
		canvas.width = 800;
		canvas.height = 1200;
		const ctx = canvas.getContext('2d');
		ctx.fillStyle = 'red';
		ctx.fillRect(0, 0, 400, 1200);
		return canvas.toDataURL('image/jpeg').split(',')[1];
	});
	const jpeg = Buffer.from(sensor, 'base64');
	const exif = Buffer.from(
		'ffe100224578696600004d4d002a00000008000101120003000000010006000000000000',
		'hex'
	);
	const image2D =
		'data:image/jpeg;base64,' +
		Buffer.concat([jpeg.subarray(0, 2), exif, jpeg.subarray(2)]).toString('base64');
	const fixPoints = [0.8, 0.65, 0.35, 0.2].map((y, i) => ({
		id: 'gap-' + i,
		position2D: [0.5, y],
		type: i === 3 ? 'belay' : 'bolt'
	}));
	const id = await seed2DDraft(page, { image2D, imageAspectRatio: 1.5, routes: [], fixPoints });
	let uploads = 0,
		cancelled = false;
	await page.route('**/api/processing/photos**', async (route) => {
		const req = route.request();
		if (req.method() === 'DELETE') return route.fulfill({ status: 204 });
		if (req.url().endsWith('/cancel')) {
			cancelled = true;
			return route.fulfill({ json: { status: 'cancelled' } });
		}
		if (req.method() === 'GET')
			return route.fulfill({ json: { id: 'gap', status: 'processing', progress: 30 } });
		const bytes = req.postDataBuffer();
		expect(req.headers()['content-type']).toBe('image/png');
		expect(req.url()).toContain('multiScale=true');
		expect(new URL(req.url()).searchParams.get('confidence')).toBe('0.1');
		const width = bytes.readUInt32BE(16),
			height = bytes.readUInt32BE(20);
		expect(Math.abs(width - 216)).toBeLessThan(3);
		expect(Math.abs(height - 384)).toBeLessThan(3);
		uploads++;
		if (uploads === 1)
			return route.fulfill({ json: { id: 'gap', status: 'processing', progress: 30 } });
		if (uploads === 2) return route.fulfill({ status: 503 });
		const reds = await page.evaluate(
			async (data) => {
				const img = new Image();
				img.src = data;
				await img.decode();
				const canvas = document.createElement('canvas');
				canvas.width = img.width;
				canvas.height = img.height;
				const ctx = canvas.getContext('2d');
				ctx.drawImage(img, 0, 0);
				return [10, img.height - 10].map((y) => ctx.getImageData(10, y, 1, 1).data[0]);
			},
			'data:image/png;base64,' + bytes.toString('base64')
		);
		expect(reds[0]).toBeGreaterThan(240);
		expect(reds[1]).toBeLessThan(15);
		const detections = [0, 1, 120].map((dy, i) => ({
			class: 'bolt',
			confidence: 0.8 - i * 0.1,
			bbox: [width / 2 - 10, height / 2 - 10 + dy, width / 2 + 10, height / 2 + 10 + dy]
		}));
		return route.fulfill({
			json: { id: 'gap', status: 'completed', result: { width, height, detections } }
		});
	});
	await page.goto('/topos/2d/editor?draft=' + id);
	const el = (name) => page.getByTestId('photo-' + name);
	await page
		.getByRole('button', { name: /photo tools/i })
		.first()
		.click();
	await el('routes').click();
	await el('route-guided').click();
	await el('route-point').first().click();
	await el('route-point').last().click();
	await expect(el('gap')).toBeVisible();
	await el('gap-search').click();
	await expect(page.getByRole('dialog').getByRole('status')).toContainText('30 %');
	await el('cancel').click();
	await expect.poll(() => cancelled).toBe(true);
	await el('gap-search').click();
	await expect(page.getByRole('dialog').getByRole('status')).toContainText('Detection failed');
	await el('route-back').click();
	await el('gap-search').click();
	await expect(el('marker')).toHaveCount(1);
	const symbols = page.getByTestId('topo-2d-canvas').locator('g.symbols-layer g.symbol-group');
	await expect(symbols).toHaveCount(4);
	await el('accept').click();
	await expect(symbols).toHaveCount(5);
	await expect(el('gap')).toHaveCount(0);
	await expect(el('route-point').last()).toHaveAttribute('data-state', 'matched');
	await el('route-add').click();
	await expect
		.poll(() =>
			page.evaluate(async (id) => {
				const { draftsState } = await import('/src/lib/state/drafts.svelte.ts');
				return (await draftsState.get(id)).workspace.topo.routes[0]?.boltAmount;
			}, id)
		)
		.toBe(4);
});

test('freehand guidance follows a bend in reverse and saves only corrected fixpoints', async ({
	page
}) => {
	const fixPoints = [
		[0.45, 0.82],
		[0.52, 0.68],
		[0.585, 0.54],
		[0.52, 0.4],
		[0.45, 0.26],
		[0.45, 0.54]
	].map((position2D, i) => ({ id: 'curve-' + i, position2D, type: i === 4 ? 'belay' : 'bolt' }));
	const id = await seed2DDraft(page, {
		image2D: SAMPLE_BG_SVG,
		imageAspectRatio: 1.5,
		routes: [],
		fixPoints
	});
	let requests = 0;
	await page.route('**/api/processing/**', (route) => {
		requests++;
		return route.abort();
	});
	await page.goto('/topos/2d/editor?draft=' + id);
	const el = (name) => page.getByTestId('photo-route-' + name);
	const point = (i) => page.locator('[data-testid="photo-route-point"][data-id="curve-' + i + '"]');
	const lines = page.getByTestId('topo-2d-canvas').locator('g.routes-layer path.main-path');
	await page
		.getByRole('button', { name: /photo tools/i })
		.first()
		.click();
	await page.getByTestId('photo-routes').click();
	await el('guided').click();
	await expect(point(0)).toBeVisible();
	const centers = await Promise.all(
		fixPoints.map((_, i) =>
			point(i).evaluate((node) => {
				const { x, y } = new DOMPoint(0, 0).matrixTransform(node.getScreenCTM());
				return { x, y };
			})
		)
	);
	await el('draw').click();
	await expect(el('target')).toBeVisible();
	await el('draw').click();
	await expect(el('target')).toHaveCount(0);
	await expect(el('line')).toHaveCount(0);
	await el('draw').click();
	await page.mouse.move(centers[4].x, centers[4].y);
	await page.mouse.down();
	for (const i of [3, 2, 1, 0])
		await page.mouse.move(centers[i].x + 3, centers[i].y + 2, { steps: 8 });
	await expect(el('stroke')).toBeVisible();
	await page.mouse.up();
	await expect(el('line')).toBeVisible();
	await expect(point(2)).toHaveAttribute('data-state', 'matched');
	await expect(point(5)).toHaveAttribute('data-state', 'free');
	await expect(lines).toHaveCount(0);
	await point(2).click();
	await expect(point(2)).toHaveAttribute('data-state', 'excluded');
	await point(5).click();
	await expect(point(5)).toHaveAttribute('data-state', 'included');
	await el('add').click();
	await expect(lines).toHaveCount(1);
	await expect(el('stroke')).toHaveCount(0);
	await page.keyboard.press('Control+z');
	await expect(lines).toHaveCount(0);
	await page.keyboard.press('Control+y');
	await expect(lines).toHaveCount(1);
	const expected = [0, 1, 5, 3, 4].map((i) => fixPoints[i]);
	await expect
		.poll(() =>
			page.evaluate(async (id) => {
				const { draftsState } = await import('/src/lib/state/drafts.svelte.ts');
				const topo = (await draftsState.get(id)).workspace.topo;
				const route = topo.routes[0];
				return route && [topo.fixPoints.length, route.fixPoints, route.points2D, route.boltAmount];
			}, id)
		)
		.toEqual([6, expected.map((p) => p.id), expected.map((p) => p.position2D), 4]);
	await page.reload();
	await expect(lines).toHaveCount(1);
	await expect(el('stroke')).toHaveCount(0);
	expect(requests).toBe(0);
});

test('one photo pass keeps weaker detections separate from accept-all and history', async ({
	page
}) => {
	const image2D = await page.evaluate(() => {
		const canvas = document.createElement('canvas');
		canvas.width = 900;
		canvas.height = 600;
		return canvas.toDataURL();
	});
	const id = await seed2DDraft(page, { image2D, imageAspectRatio: 1.5, routes: [] });
	const floors = [];
	await page.route('**/api/processing/photos**', async (route) => {
		const req = route.request();
		if (req.method() === 'DELETE') return route.fulfill({ status: 204 });
		const floor = Number(new URL(req.url()).searchParams.get('confidence'));
		floors.push(floor);
		const detections = [0.3, 0.299, 0.15, 0.23, 0.12]
			.map((confidence, i) => {
				const x = [420, 490, 560, 491, 620][i];
				return { confidence, class: 'bolt', bbox: [x - 8, 292, x + 8, 308] };
			})
			.filter((d) => d.confidence >= floor);
		return route.fulfill({
			json: {
				id: 'progressive',
				status: 'completed',
				result: { width: 900, height: 600, detections }
			}
		});
	});
	await page.goto('/topos/2d/editor?draft=' + id);
	const el = (name) => page.getByTestId('photo-' + name);
	const symbols = page.getByTestId('topo-2d-canvas').locator('g.symbols-layer g.symbol-group');
	await page
		.getByRole('button', { name: /photo tools/i })
		.first()
		.click();
	await el('detect').click();
	await expect(el('marker')).toHaveCount(1);
	await el('accept-all').click();
	await expect(symbols).toHaveCount(1);
	await expect(el('marker')).toHaveCount(0);
	await el('review-weaker').click();
	await expect(el('marker')).toHaveCount(2);
	expect(floors).toEqual([0.15]);
	await el('type').selectOption('belay');
	await el('accept-all').click();
	await expect(symbols).toHaveCount(3);
	await page.keyboard.press('Control+z');
	await expect(symbols).toHaveCount(1);
	await page.keyboard.press('Control+y');
	await expect(symbols).toHaveCount(3);
	await expect
		.poll(() =>
			page.evaluate(async (id) => {
				const { draftsState } = await import('/src/lib/state/drafts.svelte.ts');
				return (await draftsState.get(id)).workspace.topo.fixPoints?.map((p) => p.type);
			}, id)
		)
		.toEqual(['bolt', 'belay', 'bolt']);
	await page.keyboard.press('Control+z');
	await el('detect').click();
	await expect(el('review-weaker')).toBeVisible();
	await el('skip-weaker').click();
	await expect(el('marker')).toHaveCount(0);
	await el('confidence').fill('0.12');
	await el('detect').click();
	await expect(el('marker')).toHaveCount(3);
	expect(floors).toEqual([0.15, 0.15, 0.12]);
	await el('routes').click();
	await el('bolts').click();
	await expect(el('marker')).toHaveCount(0);
	await expect(el('review-weaker')).toHaveCount(0);
	await expect(symbols).toHaveCount(1);
});

test('2D outline structures mode detects depth lines and supports 2-click guided tracing', async ({
	page
}) => {
	const image2D = await page.evaluate(() => {
		const canvas = document.createElement('canvas');
		canvas.width = 600;
		canvas.height = 400;
		const ctx = canvas.getContext('2d');
		ctx.fillStyle = '#9ca3af';
		ctx.fillRect(0, 0, 600, 400);
		return canvas.toDataURL('image/png');
	});
	const id = await seed2DDraft(page, { image2D, imageAspectRatio: 1.5, routes: [] });
	const guideData = Buffer.alloc(40 * 28, 180).toString('base64');
	const modes = [];
	await page.route('**/api/processing/photos**', async (route) => {
		const req = route.request();
		if (req.method() === 'DELETE') return route.fulfill({ status: 204 });
		modes.push(new URL(req.url()).searchParams.get('mode'));
		return route.fulfill({
			json: {
				id: 'structures-job',
				status: 'completed',
				progress: 100,
				result: {
					width: 600,
					height: 400,
					lines: [
						[
							[60, 80],
							[300, 180],
							[540, 260]
						],
						[
							[120, 320],
							[480, 320]
						]
					],
					guide: { width: 40, height: 28, data: guideData }
				}
			}
		});
	});

	await page.goto('/topos/2d/editor?draft=' + id);
	await page
		.getByRole('button', { name: /^outline/i })
		.first()
		.click();
	await page.getByTestId('outline-mode-structures').click();
	await page.getByTestId('structures-detect').click();

	await expect(page.getByTestId('structure-proposal')).toHaveCount(2);
	expect(modes).toEqual(['structures']);

	const clickLine = async (locator) => {
		const [x, y] = await locator.evaluate((el) => {
			const pt = el.getPointAtLength(el.getTotalLength() / 2).matrixTransform(el.getScreenCTM());
			return [pt.x, pt.y];
		});
		await page.mouse.click(x, y);
	};

	// Verify proposals & trace guide are cached when switching outline modes
	await page.getByTestId('outline-mode-polyline').click();
	await page.getByTestId('outline-mode-structures').click();
	await expect(page.getByTestId('structure-proposal')).toHaveCount(2);
	expect(modes).toEqual(['structures']);

	// Select first proposed line, adjust a vertex handle before committing, then add
	await clickLine(page.getByTestId('structure-hit').first());
	const vertex = page.getByTestId('structure-vertex').first();
	await expect(vertex).toBeVisible();
	const vBox = await vertex.boundingBox();
	await page.mouse.move(vBox.x + vBox.width / 2, vBox.y + vBox.height / 2);
	await page.mouse.down();
	await page.mouse.move(vBox.x + vBox.width / 2 + 24, vBox.y + vBox.height / 2 + 12, { steps: 4 });
	await page.mouse.up();
	await page.getByTestId('structures-add').click();
	await expect(page.getByTestId('structure-proposal')).toHaveCount(1);

	// Dismiss the second proposed line
	await clickLine(page.getByTestId('structure-hit').first());
	await page.getByTestId('structures-dismiss').click();
	await expect(page.getByTestId('structure-proposal')).toHaveCount(0);

	// Use chained guided trace (3 clicks + undo + finish) to add a second outline
	await page.getByTestId('structures-trace').click();
	const target = page.getByTestId('structure-trace-target');
	const box = await target.boundingBox();
	await page.mouse.click(box.x + box.width * 0.4, box.y + box.height * 0.35);
	await expect(page.getByTestId('structure-trace-start')).toHaveCount(1);
	await page.mouse.click(box.x + box.width * 0.55, box.y + box.height * 0.5);
	await expect(page.getByTestId('structure-trace-start')).toHaveCount(2);
	await page.mouse.click(box.x + box.width * 0.65, box.y + box.height * 0.65);
	await expect(page.getByTestId('structure-trace-start')).toHaveCount(3);
	await page.getByTestId('structures-trace-undo').click();
	await expect(page.getByTestId('structure-trace-start')).toHaveCount(2);
	await page.getByTestId('structures-trace-finish').click();

	await expect
		.poll(() =>
			page.evaluate(async (draftId) => {
				const { draftsState } = await import('/src/lib/state/drafts.svelte.ts');
				const draft = await draftsState.get(draftId);
				return draft.workspace.topo.outlines?.length ?? 0;
			}, id)
		)
		.toBe(2);

	// Verify mobile viewport layout stays clean without horizontal overflow
	await page.setViewportSize({ width: 390, height: 844 });
	await expect(page.getByTestId('structures-trace')).toBeVisible();
	expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
		true
	);
});

test('2D topo quality checks detect overlapping labels and arrange them with undo', async ({
	page
}) => {
	const id = await seed2DDraft(page, {
		routes: [
			{
				id: 'r1',
				name: '',
				type: 'sports-climbing',
				points2D: [
					[0.5, 0.85],
					[0.48, 0.2]
				]
			},
			{
				id: 'r2',
				name: 'Nordkante',
				type: 'sports-climbing',
				grade: { scale: 'uiaa', value: '6+' },
				points2D: [
					[0.502, 0.85],
					[0.55, 0.2]
				]
			}
		]
	});

	await page.goto('/topos/2d/editor?draft=' + id);
	await expect(page.getByTestId('quality-issue-unnamed-routes')).toBeVisible();
	await expect(page.getByTestId('quality-issue-missing-grades')).toBeVisible();
	await expect(page.getByTestId('quality-issue-overlapping-labels')).toBeVisible();

	await page.getByTestId('quality-fix-labels').click();
	await expect(page.getByTestId('quality-issue-overlapping-labels')).toHaveCount(0);
	await expect(page.getByTestId('layout-feedback')).toBeVisible();

	// Undo restores the overlap warning
	await page.keyboard.press('Control+z');
	await expect(page.getByTestId('quality-issue-overlapping-labels')).toBeVisible();
});

test('2D editor stitches multiple sector photos into one background image', async ({ page }) => {
	const id = await seed2DDraft(page, { image2D: null, routes: [] });
	const pngDataUrl = await page.evaluate(() => {
		const c = document.createElement('canvas');
		c.width = 240;
		c.height = 120;
		const ctx = c.getContext('2d');
		ctx.fillStyle = '#6b7280';
		ctx.fillRect(0, 0, 240, 120);
		return c.toDataURL('image/jpeg', 0.9);
	});
	const stitchedBytes = Buffer.from(pngDataUrl.split(',')[1], 'base64');
	let uploadedCount = 0;
	let createBody = null;

	await page.route('**/api/processing/photos**', async (route) => {
		const req = route.request();
		const url = req.url();
		if (req.method() === 'DELETE') return route.fulfill({ status: 204 });
		if (url.endsWith('/photos/stitch') && req.method() === 'POST') {
			createBody = req.postDataJSON();
			return route.fulfill({ status: 201, json: { id: 'stitch-e2e', status: 'uploading' } });
		}
		if (url.includes('/files/') && req.method() === 'PUT') {
			uploadedCount++;
			return route.fulfill({ status: 204 });
		}
		if (url.endsWith('/start') && req.method() === 'POST') {
			return route.fulfill({
				status: 202,
				json: {
					id: 'stitch-e2e',
					status: 'completed',
					progress: 100,
					result: {
						width: 240,
						height: 120,
						count: uploadedCount,
						detections: [
							{ bbox: [100, 50, 120, 70], class: 'bolt', confidence: 0.91 },
							{ bbox: [180, 20, 200, 40], class: 'anchor', confidence: 0.88 }
						]
					}
				}
			});
		}
		if (url.endsWith('/image')) {
			return route.fulfill({ status: 200, contentType: 'image/jpeg', body: stitchedBytes });
		}
		return route.fulfill({ status: 404 });
	});

	await page.goto('/topos/2d/editor?draft=' + id);
	await page.getByTestId('stitch-open').click();
	await page.getByTestId('stitch-file-input').setInputFiles([
		{ name: 'left.jpg', mimeType: 'image/jpeg', buffer: stitchedBytes },
		{ name: 'right.jpg', mimeType: 'image/jpeg', buffer: stitchedBytes }
	]);
	await expect(page.getByTestId('stitch-detect-bolts')).toBeChecked();
	await page.getByTestId('stitch-run').click();
	await expect(page.getByTestId('stitch-dimensions')).toContainText('240 × 120 px · 2');
	await expect(page.getByTestId('stitch-bolts-count')).toContainText('2');
	await page.getByTestId('stitch-apply').click();

	await expect(page.getByTestId('open-photo-crop')).toBeVisible();
	await expect(page.getByTestId('topo-2d-canvas').locator('image').first()).toHaveAttribute(
		'href',
		/^data:image\/jpeg;base64,/
	);
	await expect(
		page.getByTestId('topo-2d-canvas').locator('g.symbols-layer g.symbol-group')
	).toHaveCount(2);
	expect(uploadedCount).toBe(2);
	expect(createBody).toEqual({ stitchMode: 'auto', maxDimension: 6000, detectBolts: true });
});

test('2D editor reads photo EXIF metadata and computes DEM terrain sun exposure', async ({
	page
}) => {
	const id = await seed2DDraft(page, { image2D: null, routes: [] });

	// Build a minimal valid JPEG and inject a synthetic APP1 EXIF segment (GPS + heading + date)
	const baseJpegB64 = await page.evaluate(() => {
		const c = document.createElement('canvas');
		c.width = 160;
		c.height = 120;
		const ctx = c.getContext('2d');
		ctx.fillStyle = '#78716c';
		ctx.fillRect(0, 0, 160, 120);
		return c.toDataURL('image/jpeg', 0.9).split(',')[1];
	});
	const baseJpeg = Buffer.from(baseJpegB64, 'base64');

	// Build little-endian TIFF EXIF APP1 payload: 48.0°N, 16.2°E, 520m, heading 20° (-> wall 200°), 2026:06:15
	const tiff = Buffer.alloc(320, 0);
	tiff.write('II', 0, 'ascii');
	tiff.writeUInt16LE(42, 2);
	tiff.writeUInt32LE(8, 4);
	// IFD0 at 8: 2 entries (0x8769 ExifIFD @ 60, 0x8825 GPSIFD @ 100)
	tiff.writeUInt16LE(2, 8);
	tiff.writeUInt16LE(0x8769, 10);
	tiff.writeUInt16LE(4, 12);
	tiff.writeUInt32LE(1, 14);
	tiff.writeUInt32LE(60, 18);
	tiff.writeUInt16LE(0x8825, 22);
	tiff.writeUInt16LE(4, 24);
	tiff.writeUInt32LE(1, 26);
	tiff.writeUInt32LE(100, 30);
	// ExifIFD at 60: 1 entry (0x9003 DateTimeOriginal @ 200)
	tiff.writeUInt16LE(1, 60);
	tiff.writeUInt16LE(0x9003, 62);
	tiff.writeUInt16LE(2, 64);
	tiff.writeUInt32LE(20, 66);
	tiff.writeUInt32LE(200, 70);
	tiff.write('2026:06:15 10:30:00\0', 200, 'ascii');
	// GPSIFD at 100: 6 entries (LatRef, Lat, LngRef, Lng, Alt, ImgDir)
	tiff.writeUInt16LE(6, 100);
	const writeEntry = (idx, tag, type, count, val) => {
		const o = 102 + idx * 12;
		tiff.writeUInt16LE(tag, o);
		tiff.writeUInt16LE(type, o + 2);
		tiff.writeUInt32LE(count, o + 4);
		tiff.writeUInt32LE(val, o + 8);
	};
	writeEntry(0, 0x0001, 2, 2, 0x004e); // 'N\0'
	writeEntry(1, 0x0002, 5, 3, 224); // Lat DMS
	writeEntry(2, 0x0003, 2, 2, 0x0045); // 'E\0'
	writeEntry(3, 0x0004, 5, 3, 248); // Lng DMS
	writeEntry(4, 0x0006, 5, 1, 272); // Alt
	writeEntry(5, 0x0011, 5, 1, 280); // ImgDirection
	// Lat 48° 0' 0"
	tiff.writeUInt32LE(48, 224);
	tiff.writeUInt32LE(1, 228);
	tiff.writeUInt32LE(0, 232);
	tiff.writeUInt32LE(1, 236);
	tiff.writeUInt32LE(0, 240);
	tiff.writeUInt32LE(1, 244);
	// Lng 16° 12' 0" = 16.2°
	tiff.writeUInt32LE(16, 248);
	tiff.writeUInt32LE(1, 252);
	tiff.writeUInt32LE(12, 256);
	tiff.writeUInt32LE(1, 260);
	tiff.writeUInt32LE(0, 264);
	tiff.writeUInt32LE(1, 268);
	// Alt 520m
	tiff.writeUInt32LE(520, 272);
	tiff.writeUInt32LE(1, 276);
	// ImgDirection 20° -> wallAzimuth 200°
	tiff.writeUInt32LE(20, 280);
	tiff.writeUInt32LE(1, 284);

	const app1Payload = Buffer.concat([Buffer.from('Exif\0\0', 'ascii'), tiff]);
	const app1Header = Buffer.alloc(4);
	app1Header.writeUInt16BE(0xffe1, 0);
	app1Header.writeUInt16BE(app1Payload.length + 2, 2);
	const jpegWithExif = Buffer.concat([
		baseJpeg.subarray(0, 2),
		app1Header,
		app1Payload,
		baseJpeg.subarray(2)
	]);

	// Generate a synthetic 512x512 Terrarium DEM PNG tile sloping down toward the South (higher in North)
	const tileB64 = await page.evaluate(() => {
		const c = document.createElement('canvas');
		c.width = 512;
		c.height = 512;
		const ctx = c.getContext('2d');
		const img = ctx.createImageData(512, 512);
		for (let y = 0; y < 512; y++) {
			// Elevation decreases from 900m at y=0 (North) to 388m at y=511 (South)
			const elev = 900 - y;
			const v = elev + 32768;
			const r = Math.floor(v / 256);
			const g = Math.floor(v) % 256;
			for (let x = 0; x < 512; x++) {
				const idx = (y * 512 + x) * 4;
				img.data[idx] = r;
				img.data[idx + 1] = g;
				img.data[idx + 2] = 0;
				img.data[idx + 3] = 255;
			}
		}
		ctx.putImageData(img, 0, 0);
		return c.toDataURL('image/png').split(',')[1];
	});
	const tilePng = Buffer.from(tileB64, 'base64');

	await page.route('https://tiles.mapterhorn.com/**', (route) =>
		route.fulfill({ status: 200, contentType: 'image/png', body: tilePng })
	);

	await page.goto('/topos/2d/editor?draft=' + id);
	await page.getByTestId('background-file-input').setInputFiles({
		name: 'wall.jpg',
		mimeType: 'image/jpeg',
		buffer: jpegWithExif
	});

	await expect(page.getByTestId('exif-banner')).toBeVisible();
	await expect(page.getByTestId('exif-banner')).toContainText('48.00000, 16.20000');
	await expect(page.getByTestId('exif-banner')).toContainText('200°');
	await expect(page.getByTestId('exif-banner')).toContainText('2026-06-15');

	await page.getByTestId('exif-apply').click();
	await expect(page.getByTestId('compute-terrain-sun')).toBeEnabled();

	await page.getByTestId('compute-terrain-sun').click();
	await expect(page.getByTestId('terrain-sun-results')).toBeVisible();
	await expect(page.getByTestId('terrain-sun-results')).toContainText('180°');
	await expect(page.getByTestId('terrain-sun-results')).toContainText('Morgensonne');
	await expect(page.getByTestId('terrain-sun-results')).toContainText('Abendsonne');

	await page.getByTestId('apply-terrain-azimuth').click();
	await page.getByTestId('apply-terrain-tags').click();

	await expect
		.poll(() =>
			page.evaluate(async (draftId) => {
				const { draftsState } = await import('/src/lib/state/drafts.svelte.ts');
				const draft = await draftsState.get(draftId);
				return {
					wallAzimuth: draft.workspace.topo.wallAzimuth,
					tags: draft.workspace.topo.tags,
					date: draft.workspace.topo.date
				};
			}, id)
		)
		.toEqual({
			wallAzimuth: 180,
			tags: ['Morgensonne', 'Abendsonne'],
			date: '2026-06-15'
		});
});
