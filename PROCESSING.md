# Captures and processing in Felsstudio

Open **Captures & processing** from an entry's editor navigation to work with that
entry's captures. Entry workspaces use `/felslager/captures/<entry>` and
`/felslager/reconstruct/<entry>`, matching crag editor routing. The entry path is
fixed to that entry and preserved when switching tabs. The routes without an
entry path open the global library.

1. Enter a capture name, select photos, videos or SRT files, and
   upload. Folder selection preserves relative paths. Failed uploads can be retried;
   existing filenames are skipped by default. Originals cannot be overwritten.
2. Select a saved capture under **Start processing**, choose ODM, Meshroom or RealityScan, optionally enable
   bolt detection, choose mesh surface (default), nearest vertex, or experimental
   multiple-view bolt placement, and start processing. Multiple-view placement
   falls back to the mesh surface when matching evidence is insufficient. Finish selected uploads first. Processing
   uses the capture files available when the worker prepares the run.
3. Monitor processing or request cancellation. Queued runs can cancel immediately;
   running jobs remain pending until execution stops. Stage counters show progress within the current step. New runs inherit options from the selected source.
4. Import a completed result into Studio. From an entry workspace, this adds a
   separate sector/topo to the current draft. From the global library, it creates a
   new draft at a distinct child path under the capture's entry path. Existing
   manually edited routes are preserved.
5. Edit and publish through the existing Studio publication or review flow.

The model and project metadata are imported first so the editor can open immediately.
Crops and telemetry download in the background, with selected previews and visible
thumbnails taking priority. Completed downloads persist in IndexedDB and are reused
offline. Pending downloads resume when the draft is reopened. Reviews finish pending
downloads before creating a self-contained archive; deleting a result through Studio
first caches files still needed by local drafts. Deleting backend results does not
delete imported drafts. SRT files are
retained as attachments; Studio does not infer GPS positions from them. Explicit
project GPS metadata is imported when provided.

The frontend uses the existing `VITE_FELSLAGER_URL` setting (ending in `/api/fs`)
and session cookies for `/api/captures` and `/api/processing`. Deploy the capture
processing API and the corresponding engine/detection workers together. A queued
run can wait indefinitely if its engine has no available worker; the API currently
has no worker availability endpoint. No worker credentials are used in Studio.

Uploads retry whole files, rather than partial byte ranges. After reloading,
select the saved capture and reselect the original files to retry missing uploads.
Capture deletion is rejected while processing references it; run deletion is
available only for completed, failed or cancelled runs.

## Preview routes from detected bolts

In the 3D editor, open **AI Bolts → Route suggestions** and select a preview.
The blue line connects at least two detected bolts to a detected anchor. Check
the line from several angles, especially where routes cross. The preview can
show through the mesh. It starts at the lowest matched bolt and can omit
sections where detections are missing or ambiguous.

When the current filters produce no line and the detector found an anchor,
choose **Try adaptive filters**. Studio tests combinations of detection
confidence, viewing angle, camera spread and observation count. It keeps
the clustering radius, edge and camera distance limits. A successful search
updates the AI Bolts controls and requires at least three views per cluster.
Use **Restore previous filters** in the same panel to revert the settings.
If the search finds no line, your settings stay unchanged.

At crossings, Studio uses the direction of the line above a bolt to help
choose the next bolt down. Closely spaced lines and sharp turns can still
lead to incorrect matches.

Choose **Add route to draft** to create an editable route with linked bolts,
a belay and a bolt count that excludes the belay. Undo reverses the whole
addition. Changing cluster filters clears the preview and can change the
suggestions. Check for duplicates after adjusting filters.

## Restart from a pipeline step

On a completed, failed or cancelled run, open **Advanced options**, select
**Start from step**, configure the reconstruction engine (ODM, Meshroom or RealityScan), bolt detection
and bolt placement method as applicable, and click
**Create new run**. Only steps reported in `availableStartSteps` are offered:

- Preparing reads the current capture and runs the entire pipeline.
- Reconstructing reuses prepared images and runs reconstruction onward.
- Detecting reuses reconstruction and runs fresh bolt detection and positioning.
- Positioning reuses reconstruction and the selected source's saved detections.

Studio calls `POST /api/processing/:id/runs` with `fromStep`. Each result is
independent and records its source and start step. Preparation and reconstruction restarts let you change the engine and toggle
bolt detection. Detection and positioning reuse the existing engine and enable
detection automatically. The bolt placement method can be changed for any restart.
Missing retained inputs can make steps unavailable. Source runs cannot be deleted
while dependent runs exist; delete dependent runs first. This requires the updated
Felslager API and workers.

## Per-step settings

Studio loads controls from `GET /api/processing/options`. New runs and restarts
use the same form, including server defaults, bounds, help, conditional controls,
and advanced settings. Preparation supports video sampling, time ranges and exact
capture-relative file exclusions. Reconstruction supports quality presets and
engine-specific overrides; detection supports confidence and suppression settings;
placement supports the method and advanced multiview tuning.

Requests send structured `options`. Restart forms inherit resolved source settings
and only submit overrides for steps at or after the selected start step. Changing
the reconstruction engine clears incompatible inherited overrides with `null`.
Empty nullable inputs restore defaults. Original runs and results remain unchanged.

## Photo tools in the 2D editor

Open **Photo tools** and choose your own wall photograph or use the existing
background. Use JPEG, PNG or WebP up to 50 MiB and 64 million pixels.
Detection and rock mask clicks send the current background, including any embedded
metadata, to Felslager with your session. No capture, camera pose or model is
required. Review suggestions before switching tools or tabs. Switching discards
unaccepted previews. Accepted changes stay in the editable draft and support
undo and redo. None of these tools submits a review or publishes a topo.

1. In **Photo tools → Bolts**, the default first batch shows detections at 30% confidence or higher.
   After reviewing these, choose **Review weaker detections** for the remaining
   15–30% candidates or skip them. Both batches come from one request. A custom
   confidence changes the first batch cutoff. Below 15% it also sets the request floor.
   Lower the IoU threshold to suppress
   more overlapping boxes of the same class. The optional second pass enlarges
   the photo to 1.5× and combines both sets of results. It costs more time and
   may add false positives. Select a marker, drag it, change its type or reject
   it. **Accept all** adds only the visible batch in one history entry.
2. In **Outline → Trace edge**, click the start of a crack, ledge, corner or
   skyline and move along it. Blue previews follow nearby contrast. Click at
   bends to pin the line or drag to place points as you move. Teal spans stay fixed.
   Narrow **Snap range** near competing edges, or widen it for curves. A dashed segment indicates a
   straight connection. Hold Shift while clicking to force a straight span.
   **Remove last point** revises a pinned span. Double-click the endpoint or
   choose **Finish line** to save an editable outline in one undo step.
   Tracing runs in the browser without uploading the photo. Strong shadows
   and surface texture can attract the line. Use shorter spans in these areas.

   For a closed shape drawn by hand, use **Outline → Paint area**. This always
   follows the painted boundary. For a photo silhouette, use **Outline → Rock mask**
   and click inside the rock. Use **Include** and **Exclude** to refine the
   mask with up to 32 clicks. Each click starts a fresh job with
   the photo and all prompts. The preview traces the exterior of the component
   containing the first click, omitting holes and detached rocks. Add the
   outline, then use the usual outline tools to edit its vertices.

3. In **Photo tools → Routes**, preview lines connecting at least two placed bolts to a
   belay or abseil station. This step runs locally on accepted or manually
   placed fixpoints. Correct the points first. Check crossings, apparent gaps
   and neighbouring lines carefully. A line may stop early or bridge a missed
   bolt. The bolt count includes only linked bolts. Check the editable line,
   count and station against the wall before publication.

   For crossings or traverses, switch to **Guided**. Select the starting bolt
   (circle) and destination station (diamond) in either order. Compare the
   proposed paths on the photograph. Click a suggested blue bolt to exclude
   it, or click another point to pin it, including an intermediate station.
   Click a pin again to release it. Reset clears the preview. Only **Add route
   to draft** creates a route. Undo removes the line and leaves the original
   fixpoints in place. Use Select for further edits. Pinned points are ordered
   by progress toward the destination, so check sections that double back.
   Intermediate stations are linked without creating separate pitch records.

   To follow a bend or a traverse, choose **Guided → Draw a guide** and drag
   between a starting bolt and a station in either direction. You can also
   select one or both endpoints first. Keep the stroke near the bolts you
   want. Zoom in before drawing to separate neighbouring lines. The dashed
   teal stroke guides matching and the blue preview shows the route that
   would be saved. Compare paths and pin or exclude points as usual.
   **Redraw guide** replaces the stroke. **Reset selection** clears the guide
   and corrections. Check self-crossings carefully, since a fixpoint can
   belong to only one pass through a crossing. Only linked fixpoint positions
   become route vertices. The sketch stays in memory and is never uploaded.

   A dashed box marks an unusually long step on lines with at least four
   points. Choose **Send crop to Felslager** to check it. Studio decodes the
   current background at its stored resolution and sends only the upright
   crop as a PNG. The worker runs at 1× and 1.5× with confidence 0.10.
   Inspect each candidate carefully, especially near neighbouring lines.
   Reject or adjust candidates as in Bolts. **Back to route** discards the
   remaining candidates. Accepting a fixpoint recalculates the preview.
   An automatic line switches to Guided with the existing points pinned.
   Adding the route remains a separate undoable action.

For DJI JPEGs containing a primary image and a large thumbnail in an
MPF index, deploy the updated Felslager detection worker. Detection and rock
masks read the full primary image. Other multi-frame images remain unsupported.

The [offline tools](tools/topo-automation/README.md) evaluate the detector
and test registration and structural lines on local photos with permission.
No correction data is automatically retained for training.

### Deployment and licensing

Deploy the matching Felslager API and detection worker together. The
worker README describes private job storage and cancellation. Mount Meta's
[SAM 2.1 Tiny checkpoint](https://dl.fbaipublicfiles.com/segment_anything_2/092824/sam2.1_hiera_tiny.pt)
read-only as `/app/models/sam2.1_t.pt` in the detection container, or set
`SAM_MODEL_PATH` to an absolute path ending in `sam2.1_t.pt`. The tested SHA-256
is `7402e0d864fa82708a20fbd15bc84245c2f26dff0eb43a4b5b93452deb34be69`.
Bolt detection works independently of this checkpoint.

Server-side SAM reuses the detection deployment, runs on CPU or GPU and keeps
weights out of the browser. A WebGPU implementation could cache embeddings
locally for faster refinements and avoid uploading images. It would require
a browser runtime, converted weights, client memory for inference and a fallback
on devices without WebGPU. The present design trades repeated uploads and queue
latency for consistent execution across clients.

[Meta licenses the SAM checkpoints under Apache 2.0](https://github.com/facebookresearch/sam2#license).
Retain applicable license and notice files when distributing the weights.
Both inference paths use Ultralytics. Before deployment, review the scope of
the combined work under [Ultralytics' licensing terms](https://www.ultralytics.com/license)
and [AGPLv3](https://github.com/ultralytics/ultralytics/blob/main/LICENSE).
Section 13 requires a prominent, free network offer of the Corresponding Source
to remote users of a modified covered program. Prepare the source for the
deployed version, including build scripts, applicable model files and training
configuration, and retain license and modification notices. Review whether
other integrated components are covered. A worker repository alone may be
insufficient. Section 2 covers output only when its content constitutes a
covered work. Ordinary coordinate data from contributor-owned photos does
not embed the program. Continue to obtain CC0 rights for uploaded images, 3D models,
and bolt detection results separately (while the structured crag/route/track database
is licensed under ODbL 1.0).
