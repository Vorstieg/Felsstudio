import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { tick } from 'svelte';
import { locale } from 'svelte-i18n';

const mocks = vi.hoisted(() => ({
	listScanAssignments: vi.fn(),
	createScanAssignment: vi.fn(),
	updateScanAssignment: vi.fn(),
	deleteScanAssignment: vi.fn(),
	listAssignableUsers: vi.fn(),
	fetchCragsFromManifest: vi.fn()
}));

vi.mock('$app/paths', () => ({ base: '' }));
vi.mock('$lib/api/scan-assignments', async () => {
	const actual = await vi.importActual('$lib/api/scan-assignments');
	return {
		...actual,
		listScanAssignments: mocks.listScanAssignments,
		createScanAssignment: mocks.createScanAssignment,
		updateScanAssignment: mocks.updateScanAssignment,
		deleteScanAssignment: mocks.deleteScanAssignment,
		listAssignableUsers: mocks.listAssignableUsers
	};
});
vi.mock('$lib/assets/js/fetchCrags', () => ({
	fetchCragsFromManifest: mocks.fetchCragsFromManifest
}));
vi.mock('$lib/components/scans/ScanAssignmentsMap.svelte', async () => {
	const mod = await import('./MockScanMap.svelte');
	return mod;
});

import { authState } from '$lib/api/auth.svelte.ts';
import ScansPage from './+page.svelte';

const sampleAssignments = [
	{
		id: 'scan-1',
		title: 'Hohe Wand – Sektor Nord',
		entryPath: 'at/no/hohe-wand/sektor-nord',
		coordinates: [16.05, 47.83],
		assigneeId: 'user-1',
		assignee: { id: 'user-1', name: 'Alex', email: 'alex@example.com' },
		status: 'assigned',
		notes: 'Morning shade is best',
		createdAt: '2026-12-20T10:00:00Z',
		updatedAt: '2026-12-20T10:00:00Z'
	},
	{
		id: 'scan-2',
		title: 'Peilstein Südwand',
		entryPath: 'at/no/peilstein/suedwand',
		coordinates: [16.03, 48.01],
		assigneeId: 'user-2',
		assignee: { id: 'user-2', name: 'Max', email: 'max@example.com' },
		status: 'in_progress',
		notes: 'Needs drone',
		createdAt: '2026-12-21T10:00:00Z',
		updatedAt: '2026-12-21T10:00:00Z'
	}
];

const sampleUsers = [
	{ id: 'user-1', name: 'Alex', email: 'alex@example.com' },
	{ id: 'user-2', name: 'Max', email: 'max@example.com' }
];

const sampleCrags = [
	{
		type: 'Feature',
		entryPath: 'at/no/flatzer-wand',
		geometry: { type: 'Point', coordinates: [16.02, 47.74] },
		properties: { id: 'flatzer-wand', name: 'Flatzer Wand', kind: 'crag', type: [] }
	}
];

beforeEach(() => {
	vi.clearAllMocks();
	authState.user = null;
	vi.spyOn(authState, 'refresh').mockResolvedValue();
	locale.set('en');
	mocks.listScanAssignments.mockResolvedValue(sampleAssignments);
	mocks.listAssignableUsers.mockResolvedValue(sampleUsers);
	mocks.fetchCragsFromManifest.mockResolvedValue(sampleCrags);
});

afterEach(() => {
	cleanup();
	authState.user = null;
});

describe('Scan Assignments page', () => {
	it('prompts unauthenticated users to sign in', () => {
		render(ScansPage);
		expect(screen.getByText('Sign in to view scan assignments')).toBeInTheDocument();
		expect(mocks.listScanAssignments).not.toHaveBeenCalled();
	});

	it('defaults to "Assigned to me" and lets the user switch to "All"', async () => {
		authState.user = { id: 'user-1', name: 'Alex', email: 'alex@example.com' };
		render(ScansPage);

		await waitFor(() => {
			expect(screen.getByText('Hohe Wand – Sektor Nord')).toBeInTheDocument();
		});
		expect(screen.queryByText('Peilstein Südwand')).not.toBeInTheDocument();

		await fireEvent.click(screen.getByRole('button', { name: /All \(2\)/i }));
		expect(screen.getByText('Peilstein Südwand')).toBeInTheDocument();
	});

	it('lets a user create and assign a new scan from an existing crag', async () => {
		authState.user = { id: 'user-1', name: 'Alex', email: 'alex@example.com' };
		const created = {
			id: 'scan-3',
			title: 'Flatzer Wand',
			entryPath: 'at/no/flatzer-wand',
			coordinates: [16.02, 47.74],
			assigneeId: 'user-2',
			assignee: { id: 'user-2', name: 'Max', email: 'max@example.com' },
			status: 'assigned',
			notes: 'Overcast day',
			createdAt: '2026-12-22T10:00:00Z',
			updatedAt: '2026-12-22T10:00:00Z'
		};
		mocks.createScanAssignment.mockResolvedValue(created);

		render(ScansPage);
		await waitFor(() => expect(mocks.fetchCragsFromManifest).toHaveBeenCalled());

		await fireEvent.click(screen.getByRole('button', { name: /Assign Scan/i }));
		await fireEvent.click(screen.getByRole('button', { name: /Flatzer Wand/i }));
		await fireEvent.change(screen.getByLabelText('Assignee'), { target: { value: 'user-2' } });
		await fireEvent.input(screen.getByLabelText('Notes'), { target: { value: 'Overcast day' } });
		await fireEvent.click(screen.getByRole('button', { name: 'Create assignment' }));

		await waitFor(() => {
			expect(mocks.createScanAssignment).toHaveBeenCalledWith({
				title: 'Flatzer Wand',
				entryPath: 'at/no/flatzer-wand',
				coordinates: [16.02, 47.74],
				assigneeId: 'user-2',
				status: 'assigned',
				notes: 'Overcast day'
			});
		});
		expect(screen.getByText('Flatzer Wand')).toBeInTheDocument();
	});

	it('updates status on a selected scan assignment', async () => {
		authState.user = { id: 'user-1', name: 'Alex', email: 'alex@example.com' };
		mocks.updateScanAssignment.mockResolvedValue({
			...sampleAssignments[0],
			status: 'done'
		});

		render(ScansPage);
		await waitFor(() => {
			expect(screen.getByText('Hohe Wand – Sektor Nord')).toBeInTheDocument();
		});

		await fireEvent.click(screen.getByText('Hohe Wand – Sektor Nord'));
		await tick();

		const doneButtons = screen.getAllByRole('button', { name: 'Done' });
		await fireEvent.click(doneButtons[doneButtons.length - 1]);

		await waitFor(() => {
			expect(mocks.updateScanAssignment).toHaveBeenCalledWith('scan-1', { status: 'done' });
		});
	});
});
