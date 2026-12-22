import { beforeEach, describe, expect, it, vi } from 'vitest';

const auth = vi.hoisted(() => ({ handleRejection: vi.fn() }));
vi.mock('./auth.svelte', () => ({ authState: auth }));

import {
	createScanAssignment,
	deleteScanAssignment,
	extractGeometryCenter,
	listAssignableUsers,
	listScanAssignments,
	updateScanAssignment
} from './scan-assignments';

beforeEach(() => {
	vi.clearAllMocks();
	vi.stubGlobal(
		'fetch',
		vi.fn().mockResolvedValue({
			ok: true,
			json: async () => []
		})
	);
});

describe('scan-assignments API client', () => {
	it('lists scan assignments with optional assignee and status filters', async () => {
		await listScanAssignments({ assigneeId: 'user-1', status: 'in_progress' });
		expect(fetch).toHaveBeenCalledWith(
			expect.stringContaining('/api/scan-assignments?assigneeId=user-1&status=in_progress'),
			{ credentials: 'include' }
		);
	});

	it('creates a scan assignment with JSON payload and cookies', async () => {
		await createScanAssignment({
			title: 'Sektor Nord',
			entryPath: 'at/no/hohe-wand/sektor-nord',
			coordinates: [16.05, 47.83],
			assigneeId: 'friend-1',
			notes: 'Best scanned in morning shade'
		});
		expect(fetch).toHaveBeenCalledWith(
			expect.stringContaining('/api/scan-assignments'),
			expect.objectContaining({
				method: 'POST',
				credentials: 'include',
				headers: { 'Content-Type': 'application/json' }
			})
		);
		expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({
			title: 'Sektor Nord',
			entryPath: 'at/no/hohe-wand/sektor-nord',
			coordinates: [16.05, 47.83],
			assigneeId: 'friend-1',
			notes: 'Best scanned in morning shade'
		});
	});

	it('updates a scan assignment via PATCH with encoded id', async () => {
		await updateScanAssignment('scan/42', { status: 'done' });
		expect(fetch).toHaveBeenCalledWith(
			expect.stringContaining('/api/scan-assignments/scan%2F42'),
			expect.objectContaining({
				method: 'PATCH',
				credentials: 'include',
				body: JSON.stringify({ status: 'done' })
			})
		);
	});

	it('deletes a scan assignment and accepts 204 responses', async () => {
		fetch.mockResolvedValueOnce({ ok: true, status: 204 });
		await expect(deleteScanAssignment('scan-1')).resolves.toBeUndefined();
		expect(fetch).toHaveBeenCalledWith(
			expect.stringContaining('/api/scan-assignments/scan-1'),
			expect.objectContaining({ method: 'DELETE', credentials: 'include' })
		);
	});

	it('lists assignable users with session cookies', async () => {
		await listAssignableUsers();
		expect(fetch).toHaveBeenCalledWith(expect.stringContaining('/api/users'), {
			credentials: 'include'
		});
	});

	it('notifies authState on 401/403 responses', async () => {
		fetch.mockResolvedValueOnce({
			ok: false,
			status: 401,
			json: async () => ({ code: 'AUTH_REQUIRED', message: 'Sign in required' })
		});
		await expect(listScanAssignments()).rejects.toThrow('Sign in required');
		expect(auth.handleRejection).toHaveBeenCalledWith(401);
	});
});

describe('extractGeometryCenter', () => {
	it('returns coordinates for Point geometry', () => {
		expect(extractGeometryCenter({ type: 'Point', coordinates: [16.1, 47.8] })).toEqual([
			16.1, 47.8
		]);
	});

	it('computes average center for Polygon geometry', () => {
		expect(
			extractGeometryCenter({
				type: 'Polygon',
				coordinates: [
					[
						[16, 47],
						[18, 47],
						[18, 49],
						[16, 49]
					]
				]
			})
		).toEqual([17, 48]);
	});

	it('returns null for missing geometry', () => {
		expect(extractGeometryCenter(null)).toBeNull();
	});
});
