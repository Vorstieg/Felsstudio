import { test, expect as baseExpect } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import path from 'node:path';

const expect = baseExpect.configure({ timeout: 20000 });

const SCREENSHOT_DIR = process.env.SCAN_SCREENSHOT_DIR || '';

function buildOfflineMapStyle() {
	// Lightweight offline MapLibre v8 style with subtle topographic grid & Vienna Alps reference labels
	const gridFeatures = [];
	for (let lng = 15.6; lng <= 16.4; lng += 0.05) {
		gridFeatures.push({
			type: 'Feature',
			properties: {},
			geometry: {
				type: 'LineString',
				coordinates: [
					[lng, 47.5],
					[lng, 48.2]
				]
			}
		});
	}
	for (let lat = 47.5; lat <= 48.2; lat += 0.05) {
		gridFeatures.push({
			type: 'Feature',
			properties: {},
			geometry: {
				type: 'LineString',
				coordinates: [
					[15.6, lat],
					[16.4, lat]
				]
			}
		});
	}

	const massifFeatures = [
		{
			type: 'Feature',
			properties: { name: 'Hohe Wand' },
			geometry: {
				type: 'Polygon',
				coordinates: [
					[
						[16.01, 47.81],
						[16.09, 47.82],
						[16.1, 47.85],
						[16.03, 47.85],
						[16.01, 47.81]
					]
				]
			}
		},
		{
			type: 'Feature',
			properties: { name: 'Peilstein' },
			geometry: {
				type: 'Polygon',
				coordinates: [
					[
						[16.01, 47.99],
						[16.06, 47.99],
						[16.06, 48.03],
						[16.01, 48.03],
						[16.01, 47.99]
					]
				]
			}
		},
		{
			type: 'Feature',
			properties: { name: 'Flatzer Wand' },
			geometry: {
				type: 'Polygon',
				coordinates: [
					[
						[15.99, 47.72],
						[16.05, 47.72],
						[16.05, 47.76],
						[15.99, 47.76],
						[15.99, 47.72]
					]
				]
			}
		}
	];

	return {
		version: 8,
		sources: {
			grid: {
				type: 'geojson',
				data: { type: 'FeatureCollection', features: gridFeatures }
			},
			massifs: {
				type: 'geojson',
				data: { type: 'FeatureCollection', features: massifFeatures }
			}
		},
		layers: [
			{
				id: 'background',
				type: 'background',
				paint: { 'background-color': '#ece9e2' }
			},
			{
				id: 'grid-lines',
				type: 'line',
				source: 'grid',
				paint: { 'line-color': '#dcd7cc', 'line-width': 1 }
			},
			{
				id: 'massif-fill',
				type: 'fill',
				source: 'massifs',
				paint: { 'fill-color': '#d8d2c5', 'fill-opacity': 0.7 }
			},
			{
				id: 'massif-outline',
				type: 'line',
				source: 'massifs',
				paint: { 'line-color': '#b7afa0', 'line-width': 1.5 }
			}
		]
	};
}

async function captureScreenshot(page, filename) {
	if (!SCREENSHOT_DIR) return;
	mkdirSync(SCREENSHOT_DIR, { recursive: true });
	await page.screenshot({ path: path.join(SCREENSHOT_DIR, filename), fullPage: false });
}

test('end-to-end scan assignments workflow: view assigned scans on map/list, create, claim, update, and delete', async ({
	page
}) => {
	test.setTimeout(90000);
	await page.setViewportSize({ width: 1400, height: 860 });

	const users = [
		{ id: 'user-alex', name: 'Alex Berg', email: 'alex@felsverzeichnis.at' },
		{ id: 'user-lukas', name: 'Lukas Fels', email: 'lukas@felsverzeichnis.at' },
		{ id: 'user-mara', name: 'Mara Grat', email: 'mara@felsverzeichnis.at' }
	];
	const currentUser = users[0];

	const manifest = [
		{
			id: 'sektor-nord',
			name: 'Hohe Wand – Sektor Nord',
			kind: 'sector',
			path: 'at/no/hohe-wand/sektor-nord',
			geometry: { type: 'Point', coordinates: [16.0512, 47.8314] },
			type: ['sport']
		},
		{
			id: 'suedwand',
			name: 'Peilstein – Südwand',
			kind: 'sector',
			path: 'at/no/peilstein/suedwand',
			geometry: {
				type: 'Polygon',
				coordinates: [
					[
						[16.028, 48.008],
						[16.038, 48.008],
						[16.038, 48.016],
						[16.028, 48.016],
						[16.028, 48.008]
					]
				]
			},
			type: ['sport']
		},
		{
			id: 'flatzer-wand',
			name: 'Flatzer Wand – Hauptwand',
			kind: 'crag',
			path: 'at/no/flatzer-wand/hauptwand',
			geometry: { type: 'Point', coordinates: [16.0215, 47.741] },
			type: ['sport', 'multipitch']
		},
		{
			id: 'thalhofergrat',
			name: 'Thalhofergrat – Einstieg',
			kind: 'sector',
			path: 'at/no/thalhofergrat/einstieg',
			geometry: { type: 'Point', coordinates: [15.962, 47.775] },
			type: ['sport']
		}
	];

	let nextId = 4;
	let assignments = [
		{
			id: 'scan-1',
			title: 'Hohe Wand – Sektor Nord',
			entryPath: 'at/no/hohe-wand/sektor-nord',
			coordinates: [16.0512, 47.8314],
			assigneeId: 'user-alex',
			assignee: users[0],
			status: 'assigned',
			notes: 'Best scanned in morning shade before 10:00. Clear open face, ideal starter scan.',
			createdAt: '2026-12-20T09:00:00Z',
			updatedAt: '2026-12-20T09:00:00Z'
		},
		{
			id: 'scan-2',
			title: 'Peilstein – Südwand',
			entryPath: 'at/no/peilstein/suedwand',
			coordinates: [16.033, 48.012],
			assigneeId: 'user-lukas',
			assignee: users[1],
			status: 'in_progress',
			notes: 'Drone flight plan ready; watch for trees near left sector edge.',
			createdAt: '2026-12-21T08:30:00Z',
			updatedAt: '2026-12-21T08:30:00Z'
		},
		{
			id: 'scan-3',
			title: 'Thalhofergrat – Einstieg',
			entryPath: 'at/no/thalhofergrat/einstieg',
			coordinates: [15.962, 47.775],
			assigneeId: null,
			assignee: null,
			status: 'assigned',
			notes: 'Unassigned — phone or camera ground capture works well here.',
			createdAt: '2026-12-21T14:00:00Z',
			updatedAt: '2026-12-21T14:00:00Z'
		}
	];

	// Intercept map styles for deterministic offline rendering
	const offlineStyle = buildOfflineMapStyle();
	await page.route(/demotiles\.maplibre\.org\/style\.json/, (route) =>
		route.fulfill({
			status: 200,
			contentType: 'application/json',
			body: JSON.stringify(offlineStyle)
		})
	);
	await page.route(/\/(terrain|satellite)\.json$/, (route) =>
		route.fulfill({
			status: 200,
			contentType: 'application/json',
			body: JSON.stringify(offlineStyle)
		})
	);

	// Auth & Felslager stateful API routes
	let authenticated = false;
	await page.route('**/api/auth/get-session', (route) =>
		route.fulfill({ json: authenticated ? { user: currentUser } : null })
	);
	await page.route('**/api/auth/sign-in/email', (route) => {
		authenticated = true;
		return route.fulfill({ json: { redirect: false, token: 'mock-session', user: currentUser } });
	});
	await page.route('**/api/fs/manifest.json', (route) => route.fulfill({ json: manifest }));
	await page.route('**/api/users', (route) => route.fulfill({ json: users }));

	await page.route(/\/api\/scan-assignments(?:\/[^?]+)?(?:\?.*)?$/, async (route) => {
		const request = route.request();
		const url = new URL(request.url());
		const method = request.method();

		if (method === 'GET' && url.pathname === '/api/scan-assignments') {
			return route.fulfill({ json: assignments });
		}

		if (method === 'POST' && url.pathname === '/api/scan-assignments') {
			const body = request.postDataJSON();
			const assignee = users.find((u) => u.id === body.assigneeId) || null;
			const now = new Date().toISOString();
			const created = {
				id: `scan-${nextId++}`,
				title: body.title,
				entryPath: body.entryPath ?? null,
				coordinates: body.coordinates ?? null,
				assigneeId: body.assigneeId ?? null,
				assignee,
				assignedById: currentUser.id,
				assignedBy: currentUser,
				status: body.status || 'assigned',
				notes: body.notes || '',
				createdAt: now,
				updatedAt: now
			};
			assignments = [created, ...assignments];
			return route.fulfill({ status: 201, json: created });
		}

		const idMatch = url.pathname.match(/\/api\/scan-assignments\/([^/]+)$/);
		if (idMatch) {
			const id = decodeURIComponent(idMatch[1]);
			if (method === 'PATCH') {
				const patch = request.postDataJSON();
				const existing = assignments.find((a) => a.id === id);
				if (!existing) return route.fulfill({ status: 404, json: { message: 'Not found' } });
				const nextAssigneeId =
					patch.assigneeId !== undefined ? patch.assigneeId : existing.assigneeId;
				const updated = {
					...existing,
					...patch,
					assigneeId: nextAssigneeId,
					assignee: nextAssigneeId ? users.find((u) => u.id === nextAssigneeId) || null : null,
					updatedAt: new Date().toISOString()
				};
				assignments = assignments.map((a) => (a.id === id ? updated : a));
				return route.fulfill({ json: updated });
			}
			if (method === 'DELETE') {
				assignments = assignments.filter((a) => a.id !== id);
				return route.fulfill({ status: 204 });
			}
		}

		return route.fulfill({ status: 404, json: { message: 'Unhandled route' } });
	});

	// 1. Open Scan Assignments while logged out, sign in, and verify Launcher workflow card
	await page.goto('/felslager/scans');
	await expect(page.getByText('Sign in to view scan assignments')).toBeVisible();
	await page.getByRole('button', { name: 'Sign in', exact: true }).click();
	const dialog = page.getByRole('dialog');
	await dialog.getByLabel('Email', { exact: true }).fill(currentUser.email);
	await dialog.getByLabel('Password', { exact: true }).fill('test-password');
	await dialog.getByRole('button', { name: 'Sign in', exact: true }).click();
	await expect(page.getByRole('button', { name: /Assigned to me \(1\)/i })).toBeVisible();

	// Verify launcher Workflows card and navigate back via it
	await page.getByRole('link', { name: 'Back to Launcher' }).click();
	await expect(page.getByText('Select Environment', { exact: true })).toBeVisible();
	const scanLink = page.getByRole('link', { name: /Scan Assignments/i });
	await expect(scanLink).toBeVisible();
	await captureScreenshot(page, '01-launcher-workflows.png');

	await scanLink.click();
	await expect(page).toHaveURL(/\/felslager\/scans/);

	// 2. Default "Assigned to me" view shows Alex's assigned scan + map marker
	await expect(page.getByRole('button', { name: /Assigned to me \(1\)/i })).toBeVisible();
	await expect(page.getByText('Hohe Wand – Sektor Nord')).toBeVisible();
	await expect(page.getByText('Peilstein – Südwand')).not.toBeVisible();
	await expect(page.locator('.maplibregl-canvas')).toBeVisible();
	await page.waitForTimeout(700);
	await captureScreenshot(page, '02-assigned-to-me.png');

	// 3. Switch to "All" tab -> shows all 3 scans and all 3 markers on the map
	await page.getByRole('button', { name: /All \(3\)/i }).click();
	await expect(page.getByText('Peilstein – Südwand')).toBeVisible();
	await expect(page.getByText('Thalhofergrat – Einstieg')).toBeVisible();
	await page.getByRole('button', { name: 'Fit all' }).click();
	await page.waitForTimeout(700);
	await captureScreenshot(page, '03-all-scans-map-and-list.png');

	// 4. Create & assign a new scan from an existing crag to Lukas
	await page.getByRole('button', { name: /Assign Scan/i }).click();
	await page.getByLabel('Crag or sector').fill('Flatzer');
	await page.getByRole('button', { name: /Flatzer Wand – Hauptwand/i }).click();
	await page.getByLabel('Assignee').selectOption('user-lukas');
	await page
		.getByLabel('Notes')
		.fill('Overcast afternoon recommended; shoot 75% overlap along main wall.');
	await captureScreenshot(page, '04-assign-new-scan-form.png');

	await page.getByRole('button', { name: 'Create assignment' }).click();
	await expect(page.getByRole('button', { name: /All \(4\)/i })).toBeVisible();
	await expect(page.getByText('Flatzer Wand – Hauptwand')).toBeVisible();

	// 5. Verify selected detail panel (status controls, claim, captures & map editor links)
	await expect(page.getByRole('link', { name: 'Captures' })).toHaveAttribute(
		'href',
		'/felslager/captures/at/no/flatzer-wand/hauptwand'
	);
	await expect(page.getByRole('link', { name: 'Map Editor' })).toHaveAttribute(
		'href',
		'/crags/editor/at/no/flatzer-wand/hauptwand'
	);

	// Claim it for Alex and mark In progress
	await page.getByRole('button', { name: 'Claim', exact: true }).click();
	await expect(page.getByRole('button', { name: /Assigned to me \(2\)/i })).toBeVisible();
	const detailInProgress = page
		.locator('aside')
		.getByRole('button', { name: 'In progress', exact: true })
		.last();
	await detailInProgress.click();
	await page.waitForTimeout(600);
	await captureScreenshot(page, '05-scan-detail-claimed-in-progress.png');

	// 6. Test custom map pin creation ("Pick on map")
	await page.getByRole('button', { name: /Assign Scan/i }).click();
	await page.getByRole('button', { name: 'Custom pin' }).click();
	await page.getByRole('button', { name: 'Pick on map' }).click();
	await expect(page.getByText('Click anywhere on the map to set the scan location')).toBeVisible();
	const mapBox = await page.locator('.maplibregl-canvas').boundingBox();
	await page.mouse.click(mapBox.x + mapBox.width * 0.55, mapBox.y + mapBox.height * 0.45);
	await expect(page.getByText('No coordinates set')).not.toBeVisible();
	await page.getByLabel('Title').fill('Unmapped Boulder Sector East');
	await captureScreenshot(page, '06-custom-map-pin-picked.png');
	await page.getByRole('button', { name: 'Create assignment' }).click();
	await expect(page.getByText('Unmapped Boulder Sector East')).toBeVisible();
	await expect(page.getByRole('button', { name: /All \(5\)/i })).toBeVisible();

	// 7. Delete the custom pin assignment via ConfirmModal
	await page.getByRole('button', { name: 'Delete' }).click();
	await expect(page.getByRole('heading', { name: 'Delete scan assignment' })).toBeVisible();
	await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click();
	await expect(page.getByText('Unmapped Boulder Sector East')).not.toBeVisible();
	await expect(page.getByRole('button', { name: /All \(4\)/i })).toBeVisible();
});
