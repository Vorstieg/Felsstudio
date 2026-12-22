import { authState } from './auth.svelte';
import type { PointOrAreaGeometry } from '@vorstieg/fels-types/types';

const API = (
	import.meta.env.VITE_FELSLAGER_URL || 'https://lager.felsverzeichnis.at/api/fs'
).replace(/\/fs\/?$/, '');

export type ScanAssignmentStatus = 'assigned' | 'in_progress' | 'done';

export type ScanAssignee = {
	id: string;
	name: string;
	email: string;
};

export type ScanAssignment = {
	id: string;
	title: string;
	entryPath?: string | null;
	coordinates?: [number, number] | null;
	assigneeId: string | null;
	assignee?: ScanAssignee | null;
	assignedById?: string | null;
	assignedBy?: ScanAssignee | null;
	status: ScanAssignmentStatus;
	notes?: string;
	createdAt: string;
	updatedAt: string;
};

export type CreateScanAssignmentInput = {
	title: string;
	entryPath?: string | null;
	coordinates?: [number, number] | null;
	assigneeId?: string | null;
	status?: ScanAssignmentStatus;
	notes?: string;
};

export type UpdateScanAssignmentInput = Partial<CreateScanAssignmentInput>;

export type ListScanAssignmentsFilters = {
	assigneeId?: string;
	status?: ScanAssignmentStatus;
};

async function request(path: string, init: RequestInit = {}) {
	const response = await fetch(`${API}${path}`, { ...init, credentials: 'include' });
	if (!response.ok) {
		if (response.status === 401 || response.status === 403) {
			authState.handleRejection(response.status);
		}
		const data = await response.json().catch(() => ({}));
		throw Object.assign(
			new Error(data.message || data.code || `Request failed (${response.status})`),
			{ code: data.code, status: response.status }
		);
	}
	return response;
}

const json = async <T>(path: string, init?: RequestInit): Promise<T> =>
	(await request(path, init)).json();

const jsonBody = (method: 'POST' | 'PATCH', body: unknown): RequestInit => ({
	method,
	headers: { 'Content-Type': 'application/json' },
	body: JSON.stringify(body)
});

export function listScanAssignments(
	filters: ListScanAssignmentsFilters = {}
): Promise<ScanAssignment[]> {
	const params = new URLSearchParams();
	if (filters.assigneeId) params.set('assigneeId', filters.assigneeId);
	if (filters.status) params.set('status', filters.status);
	const query = params.toString();
	return json<ScanAssignment[]>(`/scan-assignments${query ? `?${query}` : ''}`);
}

export function createScanAssignment(input: CreateScanAssignmentInput): Promise<ScanAssignment> {
	return json<ScanAssignment>('/scan-assignments', jsonBody('POST', input));
}

export function updateScanAssignment(
	id: string,
	input: UpdateScanAssignmentInput
): Promise<ScanAssignment> {
	return json<ScanAssignment>(
		`/scan-assignments/${encodeURIComponent(id)}`,
		jsonBody('PATCH', input)
	);
}

export async function deleteScanAssignment(id: string): Promise<void> {
	await request(`/scan-assignments/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

export function listAssignableUsers(): Promise<ScanAssignee[]> {
	return json<ScanAssignee[]>('/users');
}

function isLngLatPair(value: unknown): value is [number, number] {
	return (
		Array.isArray(value) &&
		value.length >= 2 &&
		typeof value[0] === 'number' &&
		typeof value[1] === 'number' &&
		Number.isFinite(value[0]) &&
		Number.isFinite(value[1])
	);
}

function averagePositions(positions: [number, number][]): [number, number] | null {
	if (positions.length === 0) return null;
	let sumLng = 0;
	let sumLat = 0;
	for (const [lng, lat] of positions) {
		sumLng += lng;
		sumLat += lat;
	}
	return [sumLng / positions.length, sumLat / positions.length];
}

export function extractGeometryCenter(
	geometry?: PointOrAreaGeometry | null
): [number, number] | null {
	if (!geometry) return null;
	if (geometry.type === 'Point') {
		return isLngLatPair(geometry.coordinates)
			? [geometry.coordinates[0], geometry.coordinates[1]]
			: null;
	}
	if (geometry.type === 'Polygon') {
		const ring = Array.isArray(geometry.coordinates?.[0]) ? geometry.coordinates[0] : [];
		const points = ring.filter(isLngLatPair).map(([lng, lat]): [number, number] => [lng, lat]);
		return averagePositions(points);
	}
	if (geometry.type === 'MultiPolygon') {
		const points: [number, number][] = [];
		for (const polygon of geometry.coordinates ?? []) {
			const ring = Array.isArray(polygon?.[0]) ? polygon[0] : [];
			for (const coord of ring) {
				if (isLngLatPair(coord)) points.push([coord[0], coord[1]]);
			}
		}
		return averagePositions(points);
	}
	return null;
}
