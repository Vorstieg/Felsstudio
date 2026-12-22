# AI Bolt Detection Feedback Loop (2D & 3D)

This document defines the implemented **2D photo feedback loop** (Felsstudio → Felslager API contract) and the architectural **concept for the 3D multi-view feedback loop**.

All feedback images, crops, and bolt/anchor labels are collected and published under **CC0 1.0** (matching Felsverzeichnis's media & ML licensing model; structured crag/route/track data remains ODbL 1.0).

---

## 1. 2D Photo Feedback Loop (Implemented in Felsstudio)

When contributors run **Photo tools → Bolts** (or gap search) in the 2D editor (`PhotoBolts.svelte`), Studio records every explicit review decision locally. **Nothing is submitted automatically.**

Once the review finishes (or weaker detections are skipped), Studio opens a **Review training data (CC0)** panel showing a zoomed crop thumbnail and bounding box for every recorded item:

- Contributors visually verify each crop and its label (`Confirmed`, `Corrected`, or `False positive`) and can remove any ambiguous or incorrect sample (`×`) before submission.
- Feedback is only uploaded when the contributor explicitly clicks **Submit (N)** (or discarded cleanly with **Discard**).

### What Studio Records

- **Accepted (`outcome: "accepted"`):** Candidate accepted without moving (`< 2 px` in original image coordinates) and without changing class.
- **Corrected (`outcome: "corrected"`):** Candidate dragged to a new position (`moved: true`) and/or reclassified between `bolt` and `belay` (`reclassified: true`). Both `originalBbox` and `finalBbox` are converted back to **original image pixel coordinates** `[x1, y1, x2, y2]` (exact inverse of `photoPlacement`).
- **Rejected (`outcome: "rejected"`):** Explicitly rejected candidate (**hard negative**). Skipped weaker detections and auto-deduplicated overlaps are _not_ recorded as rejections.

### Felslager API Contract: `POST /api/processing/photos/feedback`

- **Auth:** Session cookie (`credentials: 'include'`), matching `/api/processing/photos`.
- **Content-Type:** `multipart/form-data`
  - `metadata`: JSON string matching `PhotoFeedbackPayload`
  - `image`: Original photo `Blob` (`photo.jpg` / `photo.png` / `photo.webp`)

```json
{
	"version": 1,
	"license": "CC0-1.0",
	"imageWidth": 4000,
	"imageHeight": 3000,
	"imageSha256": "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b93495991b7852b855...",
	"sourceKind": "photo",
	"detectionOptions": {
		"confidence": 0.3,
		"iou": 0.5,
		"multiScale": false
	},
	"items": [
		{
			"outcome": "corrected",
			"originalClass": "bolt",
			"finalClass": "belay",
			"confidence": 0.62,
			"originalBbox": [1240.0, 810.0, 1284.0, 854.0],
			"finalBbox": [1252.5, 818.0, 1296.5, 862.0],
			"moved": true,
			"reclassified": true
		},
		{
			"outcome": "rejected",
			"originalClass": "bolt",
			"finalClass": null,
			"confidence": 0.34,
			"originalBbox": [2010.0, 1405.0, 2048.0, 1442.0],
			"finalBbox": null,
			"moved": false,
			"reclassified": false
		}
	]
}
```

### Recommended Felslager Storage & Export

1. **Deduplicate images** by `imageSha256` (e.g. `feedback/2d/images/<sha256>.<ext>`). Multiple review passes on the same photo (initial pass + gap search) append to `feedback/2d/events/<sha256>/<eventId>.json`.
2. **Strip EXIF GPS** before storing in the public CC0 training bucket (keep orientation upright / normalized).
3. **Export to YOLO tiles (640×640):**
   - `accepted` / `corrected` → positive YOLO label (`class cx cy w h` normalized to tile).
   - `rejected` → negative tile centered on `originalBbox` (or hard-negative mining weight during `Bolt_Detector` training).

---

## 2. 3D Multi-View AI Feedback Loop (Concept)

### Why 3D Feedback Is a 10× Multiplier

In 2D, one user click labels **one** view of a bolt. In a 3D reconstruction, every confirmed 3D bolt (`fixPoint.position3D`) is observed by **5 to 30 calibrated capture photos** from different angles, distances, and lighting conditions.

Even better: **reprojecting confirmed 3D bolts back into every calibrated capture image automatically discovers false negatives**—the exact views where the current YOLO model _failed_ to detect a real bolt (shadow, motion blur, oblique angle, small pixel size). Those missed views are the highest-value training examples for improving recall.

### Core Principle: Mandatory Human Verification Before Training (Never Auto-Promote)

Contributors in the 3D editor should **not** have to manually triage hundreds of raw 2D hits while building a topo. Instead, candidate crops are generated automatically on review/publish into a **staging queue**, and a human reviewer explicitly inspects and approves each crop before it is promoted into the verified training dataset—preventing bad projections, calibration drift, or unmapped bolts from ever poisoning the model.

### Pipeline Architecture

```mermaid
flowchart LR
    A["3D Editor: Final fixPoints (position3D, type) + processingId"] --> B["POST /api/processing/:id/feedback"]
    B --> C["Felslager Reprojection Worker"]
    D["Retained Capture Images + Camera Poses + Mesh + detections.json"] --> C
    C --> E["1. BVH Occlusion & Angle Filter"]
    E --> F["2. Match vs. detections.json"]
    F --> G["Staging Queue: Positives, Hard FNs, Hard FPs (320px crops)"]
    G --> H["3. Mandatory Human Crop Review (Approve / Adjust / Reject)"]
    H --> I["Verified CC0 Tiled Dataset (640px) → Bolt_Detector Retraining"]
```

### Step-by-Step Reprojection & Labeling Logic

1. **Inputs per `processingId`:**
   - Finalized 3D `fixPoints` (`position3D`, `type: 'bolt' | 'belay' | ...`) and finalized `routes` (`points3D`) from the submitted/published 3D topo.
   - Retained reconstruction artifacts on Felslager: calibrated camera intrinsics/extrinsics, textured mesh (for BVH raycasting), original capture images, and `detections.json`.
   - A `reviewedVolume` (the 3D bounding box / concave hull of all accepted `fixPoints` + `routes`, padded by ~1.5 m).

2. **Forward Projection of Every Final 3D Fixpoint:**
   For each final `fixPoint` $P \in \mathbb{R}^3$ and each calibrated camera $C_k$:
   - Project $P \to (u, v)$ in image $I_k$; discard if outside image bounds (with a 16 px margin).
   - **Occlusion test (Mesh BVH):** Cast a ray from camera center $O_k$ to $P$. If the ray hits the mesh more than $\epsilon$ (e.g. 5–10 cm, or scaled relative to median bolt spacing) _in front_ of $P$, the bolt is occluded by rock → skip.
   - **Quality filters:** Skip grazing angles (`normal_dot < 0.25`) or extreme distances where the projected hanger would be `< 6 px` wide.
   - **Match against `detections.json`:**
     - **Matched** (existing detection box within radius $r$ of $(u, v)$):
       - Emit **Confirmed Positive** using the detected box (or refined center) and the **human-verified class** (`bolt` vs `anchor/belay`). If the class changed, flag `reclassified: true`.
     - **Unmatched** (no detection near $(u, v)$ despite passing occlusion & visibility checks):
       - Emit **Hard False Negative**! Estimate the bounding box size at $(u, v)$ using either:
         - Known physical size (~6–8 cm for a bolt hanger, ~15–20 cm for a belay/anchor) projected through camera focal length & depth $d = \|P - O_k\|$ (when reconstruction is GPS-scaled), or
         - The median projected box size of matched detections at similar depth $d$ in the same run (scale-free fallback for unscaled reconstructions).

3. **Harvesting Hard False Positives (Safely):**
   A common pitfall in 3D is treating _unmapped_ sectors of a large wall as false positives. To prevent poisoning the dataset:
   - Only consider raw detections in `detections.json` whose 3D raycast hit $H$ lies **inside `reviewedVolume`** (i.e. on the part of the wall the contributor actually mapped) AND is farther than $R_{\text{neg}}$ (e.g., `max(0.4 m, 1.5 × clusterRadius)`) from every final `fixPoint`.
   - Optionally weight by `conf` (high-confidence false positives like bright rock flecks, pitons, or bird droppings are the best hard negatives).

4. **Staging Queue & Mandatory Human Review Gate:**
   - The worker writes all candidate crops (320×320 preview + 640×640 training tile + projected bbox) to a **pending queue** (`feedback/3d/pending/<processingId>/`) rather than directly to the training set.
   - Cap candidates per physical bolt (e.g. max 8 diverse viewpoints selected by camera spread / angle diversity) so reviewers aren't flooded with near-duplicate frames.
   - A human reviews the crops—either in a dedicated Felsstudio maintainer queue (next to `/felslager/reviews`) or via `tools/topo-automation/audit_labels.py`—grouped by **category** (prioritizing synthesized _Hard False Negatives_ and _Hard False Positives_, where projection errors are most likely) with fast keyboard shortcuts (`A` approve, `R` reject/drop, `C` swap bolt/anchor, drag box to nudge).
   - **Only human-approved crops** are promoted into the verified CC0 training dataset (`dataset/verified/`).

5. **Studio → Felslager 3D Feedback Contract (Proposed):**
   `POST /api/processing/:processingId/feedback`
   ```json
   {
   	"version": 1,
   	"license": "CC0-1.0",
   	"entryPath": "europe/austria/lower-austria/hohe-wand/sektor-nord",
   	"clusterRadius": 0.35,
   	"fixPoints": [
   		{ "id": "fp_1", "type": "bolt", "position3D": [1.23, 4.56, 7.89], "fromAi": true },
   		{ "id": "fp_2", "type": "belay", "position3D": [1.3, 12.1, 7.45], "fromAi": true }
   	],
   	"routePolylines3D": [
   		[
   			[1.23, 4.56, 7.89],
   			[1.3, 12.1, 7.45]
   		]
   	],
   	"sectorComplete": true
   }
   ```
   - `sectorComplete` (optional checkbox on 3D review/publish): tells the worker whether it is safe to harvest hard false positives across the full wall vs. only inside the tight `reviewedVolume` around mapped routes.

### Rollout Order for 3D

1. **Persist `processingId`** in the 3D draft metadata when importing a reconstruction result (so Studio always knows which server run produced the mesh).
2. **Implement the Felslager reprojection worker** (Python, reusing the existing mesh raycaster + `detections.json` + camera calibration already in `felslager_processing`).
3. **Spot-check & audit** the first 200 auto-generated 3D crops using the existing `tools/topo-automation/audit_labels.py` tool before feeding them into `Bolt_Detector` retraining.
4. **Publish versioned CC0 dataset releases** (`bolt-dataset-v1`, combining 2D photo feedback + 3D reprojected crops) and track mAP/recall improvements per model version.
