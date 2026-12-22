# Scan Assignments API Contract (Felslager)

Felsstudio's `/felslager/scans` workspace uses the following Felslager HTTP+JSON endpoints (relative to `VITE_FELSLAGER_URL` with `/fs` stripped, e.g. `https://lager.felsverzeichnis.at/api`). All requests send session cookies (`credentials: 'include'`).

## Authentication & Permissions

- All endpoints require an authenticated session (`401` if unauthenticated).
- Lightweight team mode: any authenticated user can list, create, update (claim/reassign/change status/edit notes), and delete scan assignments.

## Data Model

```ts
type ScanAssignmentStatus = 'assigned' | 'in_progress' | 'done';

type ScanAssignee = {
	id: string;
	name: string;
	email: string;
};

type ScanAssignment = {
	id: string;
	title: string;
	entryPath?: string | null; // e.g. "at/no/hohe-wand/sektor-nord"
	coordinates?: [number, number] | null; // GeoJSON [lng, lat]
	assigneeId: string | null;
	assignee?: ScanAssignee | null; // optional hydrated user object
	assignedById?: string | null;
	assignedBy?: ScanAssignee | null;
	status: ScanAssignmentStatus;
	notes?: string;
	createdAt: string; // ISO-8601
	updatedAt: string; // ISO-8601
};
```

## Endpoints

### `GET /api/scan-assignments`

Returns `ScanAssignment[]` sorted by `updatedAt` descending.

Optional query parameters:

- `assigneeId` — filter by assigned user ID.
- `status` — filter by `assigned | in_progress | done`.

### `POST /api/scan-assignments`

Creates a new scan assignment and returns `201 Created` with the created `ScanAssignment`.

Request body:

```json
{
	"title": "Hohe Wand – Sektor Nord",
	"entryPath": "at/no/hohe-wand/sektor-nord",
	"coordinates": [16.0512, 47.8314],
	"assigneeId": "user_123",
	"status": "assigned",
	"notes": "Morning shade, drone friendly"
}
```

`entryPath`, `coordinates`, `assigneeId`, and `notes` are optional. `status` defaults to `"assigned"`.

### `PATCH /api/scan-assignments/:id`

Partially updates any of `title`, `entryPath`, `coordinates`, `assigneeId` (nullable to unassign), `status`, or `notes`. Returns `200 OK` with the updated `ScanAssignment`.

### `DELETE /api/scan-assignments/:id`

Deletes the scan assignment. Returns `204 No Content`.

### `GET /api/users`

Returns `ScanAssignee[]` (`{ id, name, email }`) for populating the assignee picker in Felsstudio.
