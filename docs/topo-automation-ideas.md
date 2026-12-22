# Felsstudio — Topo & Crag Creation Automation Ideas

This document collects ideas for simplifying crag and topo creation with machine learning, the existing 3D pipeline, and open data. It complements [usability-ideas.md](usability-ideas.md).

## Focus

- **Input:** contributors' own wall photos, without drawn lines (no guidebook or topo extraction).
- **Hardest manual steps today:** drawing outlines and placing bolts on pictures.
- **Constraint:** only data and models that we are allowed to use (see [Data sources & licenses](#data-sources--licenses)).
- **Principle:** automation only creates a **draft** inside the existing editor session (`commit('…', …)`). Users review and correct; nothing is submitted automatically. Every correction can become training data.

## Building blocks already in the project

| Building block                                                      | Location                                                                                                       |
| ------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| Bolt detection and 3D bolt placement (triangle, vertex, multiview)  | Felslager processing workers, [processing.ts](../src/lib/api/processing.ts), [PROCESSING.md](../PROCESSING.md) |
| 3D reconstruction (ODM, Meshroom, RealityScan) incl. video sampling | Felslager processing workers                                                                                   |
| Mapterhorn DEM snapshot, triangle mesh and BVH in a worker          | [flight-plan-terrain.md](flight-plan-terrain.md)                                                               |
| Drone flight planning for wall captures                             | `CragFlightPlanPanel.svelte`                                                                                   |
| BRouter track routing, MapTiler geocoding, hierarchy suggestions    | `use-crag-track-editor.svelte.ts`, `crag-hierarchy-suggestions.ts`                                             |
| 2D topo model with `points2D`, `fixPoints`, `outlines`, `pitches`   | `@vorstieg/fels-types`, `topo-2d-editor-state.svelte.ts`                                                       |

---

## 1. Bolts

### 1.1 Project 3D bolts into every photo

- Capture photos already have camera poses from the reconstruction.
- New phone photos are localized against the existing reconstruction (feature matching + PnP).
- All bolts placed in 3D are projected into the photo; occluded bolts are removed with the existing mesh BVH.
- **Result:** place bolts once in 3D, get them in every 2D topo, including photos taken later.

### 1.2 Bolt chains → route lines

Bolts form a characteristic pattern: roughly 1.5–3 m apart, mostly vertical, ending in a double-bolt or chain anchor.

- Link 3D bolts into chains (shortest path with vertical bias).
- Top of a chain → anchor; intermediate anchors → pitch breaks.
- Proposes route lines, `boltAmount`, `pitches` and belay `fixPoints` before anything is drawn.
- Users only review: fix crossings, merges and splits.
- **Turns "draw everything" into "review and correct". Highest-value first step because all inputs already exist.**

### 1.3 Run the existing detector on single photos

- Use sliced (tiled) inference because bolts are tiny.
- Rough resolution estimate: a hanger is ~4–5 cm. A 12 MP main camera at 20 m gives ~6 mm/pixel (≈7 px per hanger, borderline). The 3× lens gives ~2 mm/pixel (works).
- Guide users to take zoomed close-up photos or a short video along the base of the wall (video sampling already exists).

### 1.4 Corrections become training data

- Every accepted, rejected or moved bolt in the editor is a labelled sample.
- The detector improves with normal contribution work.
- Option: publish the dataset (contributor images, CC BY) as an open bolt dataset; none is known to exist.

### 1.5 Synthetic training data from our own models

- Place virtual hangers (self-modelled glue-in and plate hangers) on real textured meshes from Felslager.
- Render from many viewpoints and lighting conditions → unlimited, perfectly labelled images, including rare hanger types and distant shots.
- No third-party data, no license issues.

### 1.6 Plausibility via known bolt counts

- Route lists (own data, OpenBeta CC0) contain bolt counts and lengths.
- Flag mismatches, e.g. "25 m route with only 4 detected bolts".

### 1.7 Findings: current Felslager bolt detector

Source: `Felslager/workers/processing` (`felslager_processing/detection/runner.py`, `detection/inference/tiled_inference.py`, `models/bolt_detector_v3_yolo26s.pt`).

| Aspect                      | Finding                                                                                                                                                 |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Model                       | Ultralytics **YOLO26s**, fine-tuned (`bolt_detector_v3_yolo26s.pt`, 19.4 MiB, Git LFS)                                                                  |
| License embedded in weights | **AGPL-3.0** (Ultralytics)                                                                                                                              |
| Classes                     | at least `bolt` and `anchor`; the runner maps `bolt`, `anchor`, `belay`                                                                                 |
| Inference                   | Own batched tiled inference: 640 px tiles at native resolution, configurable overlap, confidence and NMS IoU                                            |
| Placement                   | Each detection is projected separately (camera ray → mesh triangle or vertex); one bolt seen in N images yields N hits                                  |
| Fusion                      | Done in Studio (`clustering.ts`, `ClusteringPanel.svelte`): hits → `TopoCluster` with 3D anchor, members, confidence, view spread                       |
| Outputs                     | `project.json` (hits with image, pixel centre, crop), `detections.json` (per-image boxes, calibration), 320 px crops per hit                            |
| Training                    | Separate `Bolt_Detector` project; this repo has no labelling or training workflow. Training data origin is not documented here                          |
| Limits                      | Max 1,500 hits per run (large walls with many views can truncate); reconstructions may be unscaled, so distances are metric only with GPS-tagged inputs |

Consequences for the ideas above:

- **1.2 Bolt chains** can start directly from Studio's `TopoCluster` list (3D positions + class `bolt`/`anchor`). Because models can be unscaled, use scale-free heuristics (e.g. spacing relative to the median nearest-neighbour distance) unless GPS gives metric scale.
- **1.1 Projection into new photos:** simplest first version is to add the phone photo to the capture and rerun from reconstruction — the engine then computes its camera, no custom localization code needed.
- **1.3 Single photos:** `predict_tiled` needs no camera, so a "detect on image" flow returning 2D boxes is a small addition. Scale matters: the model was presumably trained on drone imagery at ~0.5–1 cm/pixel, so rescale phone images to a similar bolt size, or run at 2–3 scales and merge with NMS.
- **1.4 Feedback loop is almost free:** final bolt `fixPoints` can be reprojected into every calibrated capture image to create positive labels; detections not matching a final bolt become hard negatives. Requires a training workflow (in `Bolt_Detector`).
- **Possible mismatch:** Studio offers the `multiview` placement method, but `run_detection` only accepts `triangle` and `vertex`. Check whether the API rewrites it or the worker is behind.

#### AGPL-3.0 implications

- **Detector outputs** (bolt positions, boxes) are not covered by the AGPL → storing them as CC0 is fine.
- **Running it on the server:** Ultralytics is AGPL-3.0 and Ultralytics also treats trained weights as AGPL. The simplest compliance is to publish the worker source and weights under AGPL-3.0, or buy an Ultralytics Enterprise License.
- **Running it in the browser** (ONNX export in Studio) would distribute the weights to every user, so Studio would need AGPL-compatible distribution of the model.
- **Alternatives with permissive licenses** if AGPL is unwanted: RF-DETR, D-FINE, RT-DETR (Hugging Face Transformers) and YOLOX are Apache 2.0. Check each model variant's license before switching; retraining on the existing dataset is required.
- **A published bolt dataset** can be CC0 if it only contains contributor images (granted CC0). Clarify the origin of the existing `Bolt_Detector` training images first.

---

## 2. Outlines

### 2.1 Outlines directly from the 3D model

- Steep mesh regions (by normal direction) = wall.
- Silhouette from the topo camera → `Outline` polygon automatically.
- Curvature edges → sector boundaries, gullies, arêtes.

### 2.2 Map outlines from open terrain data, without a 3D model

- Slope > ~55–60° in the 1 m ALS terrain model = crag footprint → crag/sector geometry on the map.
- **Terrain model (DGM) minus surface model (DOM) = vegetation height:** trees in front of the wall, overgrown rock, good photo spots.
- **Boulder areas:** terrain model minus a smoothed version = local bumps → automatic boulder footprints. Orthophotos (basemap.at) help separate boulders from trees.

### 2.3 One-click outline in photos (SAM 2)

- Click the rock → mask → simplified `Outline.points2D`.
- Smaller SAM 2 variants can run in the browser using WebGPU.
- With photo-to-terrain placement (3.1), the projected steep area can provide the prompt automatically.

---

## 3. Photos + terrain

### 3.1 Place photos on the terrain (camera pose estimation)

1. Initial guess from EXIF: GPS, focal length (`FocalLengthIn35mmFilm`), and compass heading if present (often missing on Android).
2. Render expected skyline and wall edges from the DEM using the existing worker.
3. Refine automatically (skyline/edge matching) or semi-automatically: the user clicks 3–4 corresponding points between photo and map (reliable fallback).

Gains:

- Route lengths in metres from the drawn line (`length`).
- `points3D` for free → every 2D topo is also a rough 3D topo.
- `wallAzimuth`, wall height and steepness per section.
- Sector outlines and route lines appear on the map.
- Lines carry over to all other placed photos and 3D models.
- Plausibility checks (e.g. length vs. pitch count).

### 3.2 Sun exposure from the terrain model

- Horizon and shadow calculation per sector and season → precise sun hours ("sun from 14:00 in summer").
- Fills `Morgensonne`, `Abendsonne`, `Schattig` tags.
- Uses only existing data; quick win.

### 3.3 ML on the photo itself

| Task                                                     | How well it works                 | Use                                                                   |
| -------------------------------------------------------- | --------------------------------- | --------------------------------------------------------------------- |
| Rock / vegetation / sky segmentation                     | Good                              | Wall outline, crop, skyline for pose estimation                       |
| Rock features (cracks, dihedrals, roofs, arêtes, ledges) | Medium–good                       | Snapping guides; pitch-break suggestions at ledges                    |
| Monocular depth (Depth Anything V2 **Small**)            | Medium                            | Overhangs and roofs the DEM can't see; `Überhang`, `Regensicher` tags |
| Chalk marks                                              | Medium, close-up only             | Line hints on popular crags                                           |
| Bolts / anchors                                          | Weak from distance, good close-up | See 1.3                                                               |
| Route lines themselves                                   | Not realistic                     | Users draw; ML assists                                                |

---

## 4. Stitching multiple photos

Stitching solves the resolution problem: a grid of 3× zoom photos gives ~2 mm/pixel across the whole wall — enough for bolt detection and a sharp topo background.

### 4.1 Methods

| Method                                     | Capture                                       | Strength                                                                    | Weakness                                            |
| ------------------------------------------ | --------------------------------------------- | --------------------------------------------------------------------------- | --------------------------------------------------- |
| **A. Panorama from one spot**              | Stand still, rotate, 3× lens, 30–40 % overlap | Easy, no 3D, robust                                                         | Perspective from below; wide walls bend             |
| **B. Photos taken walking along the wall** | Several positions along the base              | Covers long crags                                                           | Parallax: ghosting at roofs/arêtes; flat walls only |
| **C. Front-on mosaic from the 3D model**   | Any photos (drone, video, crowd)              | Best topo base: no perspective, true to scale, curved walls can be unrolled | Requires reconstruction (pipeline exists)           |

Recommendation: A for quick topos without 3D; C as a standard output of every reconstruction.

### 4.2 Extras

1. **Rectify onto the wall plane** (from 3D model or 3.1) → front-on view, consistent bolt spacing, measurable lengths.
2. **Unroll curved crags** onto a cylinder along the wall base → one long strip image of the whole crag; sectors are sections of it.
3. **Detect on originals, display on mosaic:** keep per-photo transforms, run detection on unblended full-resolution originals, map results into the mosaic, merge duplicates from overlaps (higher confidence).
4. **Seam placement** around detected bolts and people, plus multi-band blending.
5. **Capture assistant** in Studio: live overlap guide, "3× zoom, next photo further right", blur check, automatic upload as a capture (also feeds crowd reconstruction).
6. **Multi-time blending:** combine morning/afternoon exposures to reduce hard shadows.

### 4.3 Technical notes

- **The 2D editor can't display large mosaics yet.** Backgrounds are loaded as a single image onto a canvas ([background-image-utils.ts](../src/lib/components/editor/2d/background-image-utils.ts)). 20,000–40,000 px images exceed browser canvas limits (iOS Safari ≈ 16 MP). Needs a tile pyramid (deep-zoom tiles; PMTiles raster could work) plus a downscaled version for PDF/topo export.
- Run as a new Felslager processing step next to reconstruction and detection, not in the browser.
- Libraries: OpenCV Stitcher (Apache 2.0) for A/B; Hugin/enblend are GPL (fine as a separate server process if not distributed). For C, render the textured mesh orthographically, or project original photos onto the mesh and blend (sharper).
- With a fixed mosaic geometry (wall plane or unrolled cylinder), `points2D` convert 1:1 to `points3D`, keeping 2D and 3D topos in sync.

---

## 5. Other unconventional sources

| Idea                                                                                                                                     | Source                                                               | License                                                        |
| ---------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------- | -------------------------------------------------------------- |
| **Crowd reconstruction:** collect phone photos of the same wall from many users over time and feed them into the reconstruction pipeline | Own contributors                                                     | Contributor terms                                              |
| Wikimedia Commons crag photos as a starting point or for registration                                                                    | Commons API                                                          | Per file; filter for CC0 / CC BY (CC BY-SA only if compatible) |
| Phone LiDAR scans (iPhone Pro) for low crags                                                                                             | Own contributors                                                     | Own                                                            |
| Raw ALS point clouds (better at overhangs than rasters)                                                                                  | Vienna open (CC BY 4.0); other states mostly on request or for a fee | Check per state                                                |

---

## Data sources & licenses

> Verified via official-site summaries, not full license texts. Check each dataset's metadata before production use. Not legal advice.

### Felsverzeichnis Licensing: ODbL 1.0 (Database) + CC0 (Media & ML)

Felsverzeichnis splits its data license into two layers:

- **Structured database (ODbL 1.0):** Crags, sectors, routes, grades, coordinates, approach/descent tracks (including BRouter/OSM-snapped tracks), and structured metadata are released under the **Open Database License (ODbL) 1.0**.
- **Media & ML outputs (CC0 1.0):** Contributor photos, 3D models/reconstructions, bolt detection results, and bolt training datasets remain **CC0 1.0**.

Third-party sources fall into three groups under this model:

| Group                                    | Sources                                                                                                                                      | Rule                                                                                                                                                                                                                                                 |
| ---------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Storable in CC0 media / ML layer**     | Contributor photos and drawings (CC0), own 3D reconstructions and bolt detection outputs, Wikimedia Commons files marked CC0 / public domain | Store freely under CC0                                                                                                                                                                                                                               |
| **Storable in ODbL database layer**      | All CC0 sources above, OpenBeta (CC0), OpenStreetMap / BRouter-routed tracks (ODbL), MapTiler Geocoding                                      | Store in the ODbL database with required attribution (e.g., `© OpenStreetMap contributors`)                                                                                                                                                          |
| **Tools only** (CC BY 4.0 / attribution) | Mapterhorn / BEV / state DEMs, basemap.at, GeoSphere Austria, Copernicus, EEA Natura 2000, Panoramax Etalab instances                        | Use for computation, suggestions, and on-screen display with attribution. Do not copy or trace directly into the ODbL database without an explicit ODbL waiver/permission from the provider. Simple derived facts (azimuth, sun hours) are low risk. |
| **Excluded**                             | Panoramax CC BY-SA, Mapillary, Wikimedia CC BY-SA files, copyrighted guidebooks                                                              | Display only where permitted; never store derived data                                                                                                                                                                                               |

Consequences for the ideas in this document:

- **Bolts, 3D outlines, stitching (sections 1, 2.1, 2.3, 4)** rely only on contributor photos and own reconstructions → **CC0**.
- **BRouter-routed approach & descent tracks (`use-crag-track-editor.svelte.ts`)** follow OSM ways (ODbL) → **compatible with the ODbL database** as long as OSM attribution (`© OpenStreetMap contributors`) is maintained.
- **Terrain-derived map outlines, vegetation height and boulder footprints (2.2)** are adaptations of CC BY 4.0 data (which has known compatibility friction with ODbL without an upstream waiver). Show them as suggestions only, store geometry only after the user has drawn or confirmed it against their own observation, or obtain explicit ODbL permission from the data providers.
- **Photo placement on the terrain (3.1)** is fine: the DEM is used as a tool, and the stored results (camera pose, `points3D`, lengths) are mostly from the contributor's photo. Prefer localization against own reconstructions where available.
- **Track provenance per field** (e.g. `source: "user" | "osm-brouter" | "reconstruction" | "dem"`) so OSM attribution is accurate and CC BY-derived suggestions stay clearly separated.
- **The bolt training dataset remains CC0** — a real contribution, since no open bolt dataset is known.

### Allowed with attribution (commercial use included)

| Source                                                         | License                                    | Attribution                                                                                                     | Use                                     |
| -------------------------------------------------------------- | ------------------------------------------ | --------------------------------------------------------------------------------------------------------------- | --------------------------------------- |
| Mapterhorn (already used)                                      | Open, no key; per-region source licenses   | "© Mapterhorn and listed DEM source contributors" + regional sources (`attribution.json` on Source Cooperative) | Pose estimation, azimuth, sun, outlines |
| BEV ALS terrain model 1 m (DGM) and state surface models (DOM) | CC BY 4.0                                  | BEV / states, note modifications                                                                                | Same, vegetation height, boulders       |
| swissALTI3D                                                    | swisstopo OGD                              | swisstopo                                                                                                       | Swiss crags                             |
| basemap.at orthophotos                                         | CC BY 4.0                                  | "Datenquelle: basemap.at" + link                                                                                | Wall top/base, scree, boulders          |
| GeoSphere Austria geology                                      | CC BY 4.0 (most services)                  | "© GeoSphere Austria"                                                                                           | Rock type                               |
| Copernicus Sentinel-2 / GLO-30                                 | Free, full, open                           | "Contains modified Copernicus Sentinel data [year]"                                                             | Snow, season                            |
| Natura 2000 (EEA)                                              | Free reuse incl. commercial                | EEA                                                                                                             | Access/protection warnings              |
| MapTiler Geocoding (already used)                              | MapTiler contract; storing results allowed | MapTiler / OSM                                                                                                  | Place-name suggestions                  |
| OpenBeta route data                                            | CC0 (photos excluded)                      | Not required                                                                                                    | Bolt counts, lengths for plausibility   |

### Allowed with obligations — depends on our own data license

| Source        | License                     | Catch                                                                                                                   |
| ------------- | --------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| OpenStreetMap | ODbL                        | Share-alike once stored and used publicly. Rendering is fine. Prefer "OSM as suggestion only, user draws own geometry". |
| Panoramax     | CC BY-SA 4.0 or Etalab 2.0  | Prefer Etalab instances. CC BY-SA backgrounds make the topo CC BY-SA.                                                   |
| Mapillary     | CC BY-SA 4.0 + terms of use | Share-alike plus logo/link requirements and restrictions. Recommend skipping.                                           |

### Not allowed / not advisable

- Google Photorealistic 3D Tiles / Google Earth (terms prohibit extraction).
- Guidebook topos and photos from other websites (copyright).
- Strava heatmaps and similar (restrictive terms).

### ML models and services

| Component                          | License                    | Note                                                              |
| ---------------------------------- | -------------------------- | ----------------------------------------------------------------- |
| SAM 2 / 2.1                        | Apache 2.0 (incl. weights) | OK                                                                |
| Depth Anything V2 Small            | Apache 2.0                 | OK                                                                |
| Depth Anything V2 Base/Large/Giant | CC BY-NC 4.0               | Non-commercial only — avoid                                       |
| OpenCV                             | Apache 2.0                 | OK                                                                |
| Hugin / enblend                    | GPL                        | OK as separate server process                                     |
| Hosted APIs (e.g. Gemini)          | Output usable              | Use paid tier (no training on data); mention in contributor terms |

---

## Suggested roadmap

1. **Bolt chains → route lines (1.2)** from existing 3D bolt results.
2. **Front-on mosaic from the reconstruction (4.1 C)** as a new pipeline step, with projected bolts (1.1) and outlines (2.1).
3. **Tiled backgrounds in the 2D editor (4.3)** so large mosaics can be displayed.
4. **Sun exposure from terrain (3.2)** — quick, independent win.
5. **Photo localization against reconstructions / terrain (1.1, 3.1)** for contributor phone photos.
6. **Correction feedback loop and synthetic data (1.4, 1.5)** to improve the detector; single-photo detection (1.3).
7. **Terrain-based map outlines, vegetation and boulders (2.2)**; SAM 2 click outlines (2.3).
8. **Capture assistant and crowd reconstruction (4.2.5, 5).**

## Decisions

- **Data license:** Dual-layer model — **ODbL 1.0** for the structured database (crags, sectors, routes, tracks, metadata; compatible with OSM/BRouter-routed tracks with attribution) and **CC0 1.0** for images, 3D models/reconstructions, bolt detection results, and training datasets (see [Felsverzeichnis Licensing](#felsverzeichnis-licensing-odbl-10-database--cc0-media--ml)).
- **Bolt detector:** keep Ultralytics YOLO; **weights under AGPL-3.0 are acceptable**. Compliance: publish the detection worker source and weights under AGPL-3.0 (the worker package currently has no license file; Felslager's `package.json` says ISC). Browser inference in Studio is possible on the same terms.
- **Training photos:** owned by the project → the bolt training dataset (images + labels) can be published as CC0, together with contributor images granted CC0.

## Open questions

- Contributor terms: update contributor terms to grant **ODbL 1.0** rights for database contributions and **CC0 1.0** rights for uploaded photos, 3D models, and derived bolt detection data; clarify EXIF GPS handling and stripping location from published images where not wanted.
- Bolt detector: training resolution (cm/pixel) of the `Bolt_Detector` dataset — needed to rescale phone photos for single-photo detection (1.3).
- `multiview` placement: offered by Studio but rejected by the current worker runner — confirm.
