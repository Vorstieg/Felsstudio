import { test, expect as baseExpect } from '@playwright/test';

test.setTimeout(120000);
const expect = baseExpect.configure({ timeout: 20000 });

async function seedDraft(page) {
	await page.route('**/api/auth/get-session', (route) =>
		route.fulfill({ contentType: 'application/json', body: 'null' })
	);
	await page.route('**/api/fs/**', (route) =>
		route.fulfill({ contentType: 'application/json', body: '[]' })
	);
	await page.goto('/');
	await expect(page.getByText('Select Environment', { exact: true })).toBeVisible();
	return page.evaluate(async () => {
		const { draftsState } = await import('/src/lib/state/drafts.svelte.ts');
		const { createDraft } = await import('/src/lib/state/shared-draft.ts');
		const draft = createDraft('crag', {
			workspace: {
				entry: {
					type: 'Feature',
					properties: { id: 'wall', name: 'Original crag', kind: 'crag' },
					geometry: { type: 'Point', coordinates: [16, 48] }
				},
				path: '',
				childEntries: [],
				topo: { description: 'Original topo', routes: [], image2D: null },
				access: { type: 'FeatureCollection', features: [] },
				dirtyPaths: [],
				removedPaths: [],
				images: [],
				documentsLoaded: true,
				detailsLoaded: true,
				pendingImages: []
			},
			activeWorkspaceEntryPath: 'wall',
			activeMetadataTarget: 'wall'
		});
		await draftsState.save(draft);
		return draft.id;
	});
}

async function readDraft(page, id) {
	return page.evaluate(async (id) => {
		const { draftsState } = await import('/src/lib/state/drafts.svelte.ts');
		const session = await draftsState.get(id);
		return { name: session.workspace.entry.properties.name, topo: session.workspace.topo };
	}, id);
}

test('one anonymous draft survives crag, 2D, and 3D switches and reload', async ({ page }) => {
	const writes = [];
	page.on('request', (request) => {
		if (['PUT', 'DELETE', 'MOVE'].includes(request.method())) writes.push(request.url());
	});
	const id = await seedDraft(page);
	await page.goto(`/topos/2d/editor?draft=${id}`);
	const navigation = page.getByRole('navigation', { name: 'Draft editors' });
	await expectCompactActions(page);
	await page.getByLabel('Description', { exact: true }).fill('Edited in 2D');
	await switchTo(page, navigation, 'Map Editor');
	await expect(page).toHaveURL(/\/crags\/editor\?draft=/);
	await expect(page.getByLabel('Name', { exact: true })).toHaveValue('Original crag');
	await expectCompactActions(page);
	await page.getByLabel('Name', { exact: true }).fill('Edited crag');
	await switchTo(page, navigation, '3D Topo');
	await expect(page).toHaveURL(/\/topos\/3d\/editor\?draft=/);
	await expectCompactActions(page);
	await switchTo(page, navigation, 'Topo');
	await expect(page).toHaveURL(/\/topos\/2d\/editor\?draft=/);
	await expect(page.getByLabel('Description', { exact: true })).toHaveValue('Edited in 2D');
	await expect
		.poll(() => readDraft(page, id))
		.toMatchObject({
			name: 'Edited crag',
			topo: { description: 'Edited in 2D' }
		});
	await page.reload();
	await expect(page.getByLabel('Description', { exact: true })).toHaveValue('Edited in 2D');
	expect(await readDraft(page, id)).toMatchObject({
		name: 'Edited crag',
		topo: { description: 'Edited in 2D' }
	});
	expect(writes).toEqual([]);
});

test('a failed background save leaves edits available across editor switches', async ({ page }) => {
	const id = await seedDraft(page);
	await page.goto(`/topos/2d/editor?draft=${id}`);
	const navigation = page.getByRole('navigation', { name: 'Draft editors' });
	await page.getByLabel('Description', { exact: true }).fill('Keep this unsaved edit');
	await page.evaluate(() => {
		IDBObjectStore.prototype.put = function () {
			throw new DOMException('Storage full', 'QuotaExceededError');
		};
	});
	await switchTo(page, navigation, 'Map Editor');
	await expect(page).toHaveURL(/\/crags\/editor\?draft=/);
	await expect(navigation.getByRole('alert')).toContainText('Storage full');
	await switchTo(page, navigation, 'Topo');
	await expect(page.getByLabel('Description', { exact: true })).toHaveValue(
		'Keep this unsaved edit'
	);
});

test('uploaded images, backgrounds, and models survive a real IndexedDB reload', async ({
	page
}) => {
	const id = await seedDraft(page);
	await page.evaluate(async (id) => {
		const { draftsState } = await import('/src/lib/state/drafts.svelte.ts');
		const draft = await draftsState.get(id);
		const file = new File(['pending-image'], 'wall.png', { type: 'image/png' });
		draft.workspace.images.push({ name: file.name, path: 'wall/wall.png', clientId: 'image-1' });
		draft.workspace.pendingImages = [
			{ file, path: 'wall/wall.png', clientId: 'image-1', previewUrl: URL.createObjectURL(file) }
		];
		draft.workspace.topo.image2D = 'data:image/png;base64,aW1hZ2U=';
		draft.contexts[draft.activeNodeId] = {
			glbBlob: new Blob(['model-data'], { type: 'model/gltf-binary' })
		};
		await draftsState.save(draft);
	}, id);
	await page.reload();
	const restored = await page.evaluate(async (id) => {
		const { draftsState } = await import('/src/lib/state/drafts.svelte.ts');
		const { createDraftResources } = await import('/src/lib/state/shared-draft.ts');
		const resources = createDraftResources();
		const draft = resources.restore(await draftsState.get(id));
		const result = {
			image: await draft.workspace.pendingImages[0].file.text(),
			name: draft.workspace.pendingImages[0].file.name,
			model: await draft.contexts[draft.activeNodeId].glbBlob.text(),
			background: await (await fetch(draft.workspace.topo.image2D)).text()
		};
		resources.release();
		return result;
	}, id);
	expect(restored).toEqual({
		image: 'pending-image',
		name: 'wall.png',
		model: 'model-data',
		background: 'image'
	});
});

test('a fresh topo keeps its active entry without a node query parameter', async ({ page }) => {
	await page.setViewportSize({ width: 390, height: 844 });
	await page.route('**/api/auth/get-session', (route) =>
		route.fulfill({ contentType: 'application/json', body: 'null' })
	);
	await page.goto('/topos/2d/editor');
	const navigation = page.getByRole('navigation', { name: 'Draft editors' });
	await expectCompactActions(page);
	const id = new URL(page.url()).searchParams.get('draft');
	expect(id).toBeTruthy();
	await switchTo(page, navigation, 'Map Editor');
	await expect(page).toHaveURL(/\/crags\/editor\?draft=/);
	await expect(page.getByLabel('Name', { exact: true })).toHaveValue('New Crag');
	await expectCompactActions(page);
	expect(new URL(page.url()).searchParams.get('draft')).toBe(id);
	expect(new URL(page.url()).searchParams.has('node')).toBe(false);
	await expect(page.getByRole('searchbox')).toBeVisible();
});

test('adding a model keeps the draft and its existing topo edits', async ({ page }) => {
	const id = await seedDraft(page);
	await page.goto(`/topos/3d/upload?draft=${id}`);
	const launch = page.getByRole('button', { name: 'Launch Workspace' });
	await expect(launch).toBeEnabled();
	await page.locator('#glb-model').setInputFiles({
		name: 'model.glb',
		mimeType: 'model/gltf-binary',
		buffer: Buffer.from(
			JSON.stringify({ asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [] }], nodes: [] })
		)
	});
	await launch.click();
	await expect(page).toHaveURL(/\/topos\/3d\/editor\?draft=/);
	expect(new URL(page.url()).searchParams.get('draft')).toBe(id);
	const navigation = page.getByRole('navigation', { name: 'Draft editors' });
	await expectCompactActions(page);
	await switchTo(page, navigation, 'Topo');
	await expect(page.getByLabel('Description', { exact: true })).toHaveValue('Original topo');
	await expect
		.poll(() =>
			page.evaluate(async (id) => {
				const { draftsState } = await import('/src/lib/state/drafts.svelte.ts');
				const draft = await draftsState.get(id);
				return Boolean(draft.contexts[draft.activeNodeId]?.glbBlob);
			}, id)
		)
		.toBe(true);
	await page.reload();
	expect(
		await page.evaluate(async (id) => {
			const { draftsState } = await import('/src/lib/state/drafts.svelte.ts');
			const draft = await draftsState.get(id);
			return (await draft.contexts[draft.activeNodeId].glbBlob.text()).includes('2.0');
		}, id)
	).toBe(true);
});

async function switchTo(page, navigation, name) {
	if (page.viewportSize().width < 1024)
		await page.getByRole('button', { name: 'More editor actions', exact: true }).click();
	await navigation.getByRole('button', { name, exact: true }).click();
}

async function expectCompactActions(page) {
	await expect(
		page.getByRole('group', { name: 'Publishing actions', exact: true }).getByRole('button')
	).toHaveCount(page.viewportSize().width < 1024 ? 2 : 5);
	await expect(page.getByRole('combobox', { name: 'Draft editors' })).not.toBeVisible();
	const primary = page.getByRole('button', { name: 'Submit for review', exact: true });
	await expect(primary).toBeEnabled();
	const save = await primary.boundingBox();
	expect(save).not.toBeNull();
	const toolbar = await page
		.getByRole('group', { name: 'Editor toolbar', exact: true })
		.boundingBox();
	expect(toolbar).not.toBeNull();
	expect(toolbar.y).toBeLessThan(16);
	expect(toolbar.height).toBeLessThanOrEqual(60);
	const more = await page.getByRole('button', { name: 'More editor actions' }).boundingBox();
	expect(more.x).toBeGreaterThanOrEqual(save.x + save.width);
	expect(more.x + more.width).toBeLessThanOrEqual(page.viewportSize().width);
	expect(save.x).toBeGreaterThanOrEqual(0);
	await page.screenshot({ path: test.info().outputPath('toolbar.png') });
}

test('ÖTK polygon capture planning stays visible in the inspector', async ({ page }) => {
	const id = await seedDraft(page);
	await page.evaluate(async (id) => {
		const { draftsState } = await import('/src/lib/state/drafts.svelte.ts');
		const draft = await draftsState.get(id);
		draft.workspace.entry.properties.name = 'ÖTK-Klettergarten';
		draft.workspace.entry.geometry = {
			type: 'Polygon',
			coordinates: [
				[
					[16.048, 47.82983],
					[16.048078, 47.829933],
					[16.048078, 47.829984],
					[16.048, 47.830011],
					[16.047828, 47.83007],
					[16.047467, 47.830193],
					[16.047303, 47.830193],
					[16.047246, 47.83007],
					[16.047388, 47.82997],
					[16.047805, 47.829841],
					[16.048, 47.82983]
				]
			]
		};
		await draftsState.save(draft);
	}, id);
	await page.goto(`/crags/editor?draft=${id}`);
	for (const viewport of [
		{ width: 1440, height: 1000 },
		{ width: 390, height: 844 }
	]) {
		await page.setViewportSize(viewport);
		const tab = page.getByRole('button', { name: 'Capture plan', exact: true });
		await expect(tab).toBeVisible();
		const fits = await tab.evaluate((element) => {
			const bounds = element.getBoundingClientRect();
			const parent = element.parentElement.getBoundingClientRect();
			return (
				bounds.left >= parent.left && bounds.right <= parent.right && bounds.right <= innerWidth
			);
		});
		expect(fits).toBe(true);
		await tab.click();
		await expect(page.getByText('Drone capture plan', { exact: true })).toBeVisible();
		await expect(page.getByText('Plan a façade mission for ÖTK-Klettergarten.')).toBeVisible();
	}
});

test('3D bolt suggestions add a route to the shared draft only after preview', async ({ page }) => {
	const id = await seedDraft(page);
	await page.goto(`/topos/3d/upload?draft=${id}`);
	const launch = page.getByRole('button', { name: 'Launch Workspace' });
	await expect(launch).toBeEnabled();
	await page.locator('#glb-model').setInputFiles({
		name: 'model.glb',
		mimeType: 'model/gltf-binary',
		buffer: Buffer.from(
			JSON.stringify({ asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [] }], nodes: [] })
		)
	});
	const hits = ['bolt', 'bolt', 'anchor'].flatMap((type, z) =>
		[-2, -1, 1, 2].map((x) => ({
			class: type,
			pos: [0, 0, z],
			cam_pos: [x, -5, z],
			conf: 0.9,
			img: `view-${x}.jpg`,
			cam_dist: 6
		}))
	);
	await page.locator('#project-json').setInputFiles({
		name: 'project.json',
		mimeType: 'application/json',
		buffer: Buffer.from(JSON.stringify({ coordinateSystem: 'Z_UP', hits }))
	});
	await launch.click();
	await page.getByRole('button', { name: 'Route suggestions' }).click();
	await page.getByRole('button', { name: /Preview 1/ }).click();
	// Exclude the four-view detections, then recover them without manual tuning.
	const observations = page.getByRole('slider', { name: 'Min Obs' });
	await observations.press('ArrowRight');
	await expect(observations).toHaveValue('5');
	await expect(page.getByRole('button', { name: 'Add route to draft' })).toHaveCount(0);
	const adapt = page.getByRole('button', { name: 'Try adaptive filters' });
	await adapt.click();
	await expect(observations).toHaveValue('4');
	await page.getByRole('button', { name: 'Restore previous filters' }).click();
	await expect(observations).toHaveValue('5');
	await adapt.click();
	await page.getByRole('button', { name: /Preview 1/ }).click();
	expect((await readDraft(page, id)).topo.routes).toHaveLength(0);
	await page.getByRole('button', { name: 'Add route to draft' }).click();
	await expect
		.poll(async () => (await readDraft(page, id)).topo.routes)
		.toMatchObject([
			{
				boltAmount: 2,
				points3D: [
					[0, 0, 0],
					[0, 0, 1],
					[0, 0, 2]
				]
			}
		]);
	await expect(page.getByRole('button', { name: /Preview 1/ })).toHaveCount(0);
});
