# Felsstudio & Felsverzeichnis — Usability Improvement Ideas

This document tracks contributor-flow usability improvements identified from reviewing `https://felsverzeichnis.at/mitmachen` alongside the Felsstudio editor codebase.

## Status Overview

- **Implemented:**
  - Visible top-bar studio switcher (`Karteneditor` | `Topo` | `3D Topo`) + responsive toolbar layout ([SharedDraftNavigation.svelte](../src/lib/components/editor/SharedDraftNavigation.svelte), [ToolBar.svelte](../src/lib/components/editor/tools/ToolBar.svelte), [ToolButton.svelte](../src/lib/components/editor/tools/ToolButton.svelte))
  - Direct **2D-Topo** buttons on crag and sector cards ([CragEditorSectorsTab.svelte](../src/lib/components/editor/crag/CragEditorSectorsTab.svelte))
  - Removed manual `ID` input in favor of auto-slugified IDs ([CragEditorInfoTab.svelte](../src/lib/components/editor/crag/CragEditorInfoTab.svelte))
  - Removed `0` default route lengths ([RouteLength.svelte](../src/lib/components/editor/topo-properties/routes/RouteLength.svelte), [RouteDetailModal.svelte](../src/lib/components/editor/crag/RouteDetailModal.svelte))
  - Aligned German/English labels (_Anreise & Wege_, _Sektoren_, _Klettergebiet / Fels_)
  - Location-based _Speicherort_ suggestions via Tier 1 (manifest polygon containment) and Tier 3 (MapTiler reverse geocoding) ([crag-hierarchy-suggestions.ts](../src/lib/components/editor/crag/crag-hierarchy-suggestions.ts))
  - Full `MultiPolygon` rendering and editing support ([use-crag-geometry-editor.svelte.ts](../src/lib/components/editor/crag/use-crag-geometry-editor.svelte.ts), [CragSectorTool.svelte.ts](../src/lib/components/editor/crag/CragSectorTool.svelte.ts))
  - **"Prüfen & Einreichen" review modal & automatic GPX track finalization** ([ReviewSubmitModal.svelte](../src/lib/components/editor/ReviewSubmitModal.svelte), [review-submission-summary.ts](../src/lib/components/editor/review-submission-summary.ts), [ReviewActions.svelte](../src/lib/components/editor/ReviewActions.svelte), [use-draft-editor.svelte.ts](../src/lib/components/editor/use-draft-editor.svelte.ts))
  - **Streamlined GPX import & direct route assignment** ([CragTrackPanel.svelte](../src/lib/components/editor/crag/CragTrackPanel.svelte), [use-crag-track-editor.svelte.ts](../src/lib/components/editor/crag/use-crag-track-editor.svelte.ts), [CragRouteTool.svelte.ts](../src/lib/components/editor/crag/CragRouteTool.svelte.ts), [CragEditorMap.svelte](../src/lib/components/editor/crag/CragEditorMap.svelte))
  - **Route path assignment, color-coded roles & clean labels** ([route-path-roles.ts](../src/lib/components/editor/crag/route-path-roles.ts), [RouteDetailModal.svelte](../src/lib/components/editor/crag/RouteDetailModal.svelte), [CragEditorRegistryTab.svelte](../src/lib/components/editor/crag/CragEditorRegistryTab.svelte), [CragEditorRouteTable.svelte](../src/lib/components/editor/crag/CragEditorRouteTable.svelte), [crag-editor-map.ts](../src/lib/components/editor/crag/crag-editor-map.ts))
  - **Direct click-to-place, draggable crag pins & click-to-edit geometry** ([CragEditor.svelte](../src/lib/components/editor/crag/CragEditor.svelte), [use-crag-geometry-editor.svelte.ts](../src/lib/components/editor/crag/use-crag-geometry-editor.svelte.ts), [CragSelectTool.svelte.ts](../src/lib/components/editor/crag/CragSelectTool.svelte.ts), [CragGeometryToolOptions.svelte](../src/lib/components/editor/crag/CragGeometryToolOptions.svelte))
  - **Auth-gated maintainer workflows on the launcher** ([+page.svelte](../src/routes/+page.svelte)): Keep all four studios (`Karteneditor`, `3D Studio`, `Topo Studio`, `Felslager Studio`) in the main grid and only show `Aufnahmen` & `Prüfeingang` for logged-in users

---

## Remaining Usability Ideas

### 1. Header Context & 2D Topo Drawing _(Planned)_

- **2D route drawing finish & auto-focus** (`ToolPalette2D.svelte`, `Topo2DEditor.svelte`): Show an on-canvas hint for double-click / `Enter` to finish a route line, and automatically open/focus the new route's **Name** and **Grade** inputs right after finishing.
- **Full context breadcrumb in the top bar** (`ToolBar.svelte`, `SharedDraftNavigation.svelte`): Show parent › child context (e.g., `Roter Ofen › Hauptsektor`) in the top bar across Crag, 2D, and 3D studios so contributors always see which sector or crag they are editing.

### 2. `/mitmachen` Entry Points _(Planned — Priority 5)_

- **Task-first `/mitmachen` page (main `felsverzeichnis.at` site):**
  - Replace the 6-chapter text wall with **4 task-first entry cards** (_Text/Infos korrigieren_, _2D-Topo / Route hinzufügen_, _Anreise / GPX ergänzen_, _Neues Klettergebiet anlegen_) that deep-link straight to the relevant editor view.
  - Add direct **"Infos oder Topo ergänzen"** links on individual crag pages (`studio.felsverzeichnis.at/crags/editor/<path>`) to skip `/mitmachen` and the entry picker.
  - Fix the **`#8/48/16` map-hash collision** on `/mitmachen`, where the background MapLibre map writes `#zoom/lat/lng` into the URL hash and breaks chapter anchor links (`#gebiete`, `#gpx`, `#einreichen`).

### 3. Intentionally Skipped / Deferred

- **Zoom HUD in the 2D editor** — explicitly excluded per user preference (keep the 2D canvas uncluttered without floating zoom buttons/badges; rely on wheel/pinch zoom, `Space + drag` / middle-mouse pan, and keyboard reset).
- **Tier 2 nearest-neighbor consensus** for _Speicherort_ suggestions (opted for Tier 1 polygon containment + Tier 3 MapTiler reverse geocoding, now backed by Europe, country, Bundesland, and AVE polygons).
- **Automatic `-2` / `-3` remote slug collision resolution** when auto-applying a suggested parent folder.
