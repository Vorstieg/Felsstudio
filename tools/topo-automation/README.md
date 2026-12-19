# Local detector benchmark

From Felsstudio, using the existing detector environment and Felslager worker checkout on Linux, run

```bash
mkdir -p artifacts/topo-automation-v2/{evaluation,transfer,structure}
tools=tools/topo-automation
folder=artifacts/topo-automation-v2/evaluation
python3 "$tools/audit_labels.py" ../bolt_detector/datasets/labelstudio-export.json /mnt/*/3d ../Felslager/data ../bolt_detector/datasets > "$folder/audit.json"
PYTHONPATH=../Felslager/workers/processing OMP_NUM_THREADS=4 MKL_NUM_THREADS=4 YOLO_CONFIG_DIR=/tmp/yo ../bolt_detector/.venv/bin/python "$tools/evaluate.py" "$tools/photos.json" /mnt/*/3d "$folder/results.json"
PYTHONPATH=../Felslager/workers/processing ../bolt_detector/.venv/bin/python -B -m unittest discover -s "$tools"
```

The benchmark uses an existing local checkpoint, transposes EXIF with the worker loader and calls the worker's own tiler, batched predictor and class-aware NMS. No dataset downloads, hosted inference, training or editor telemetry. Only use photographs you have permission to evaluate. Keep private manifests and results out of version control.

## Reviewed labels

Make an explicit local manifest for a separate, fully inspected set of photographs. Use an array of cases like this fictional example.

```json
[
  {
    "image": "example.jpg",
    "size": [3072, 4080],
    "verifiedComplete": true,
    "labels": [
      {"class": "bolt", "bbox": [183, 810, 206, 831]},
      {"class": "anchor", "bbox": [84, 150, 128, 183]}
    ],
    "windows": [[0, 170, 640, 810]]
  }
]
```

All boxes and optional search windows use upright native pixels [left, top, right, bottom], with exclusive right and bottom. Deliberately omit labels on unverified images. An empty labels array with verifiedComplete means a human confirmed the entire image contains no hardware. A detector export or a draft's accepted points alone cannot establish completeness. The script refuses labels without explicit review and matching upright dimensions. Evaluation consent does not grant training permission.

Choose search windows from proposed routes before inspecting ground truth. Compare methods on the same images with windows. Reserve independent walls for final testing, split at wall level before tuning, and avoid reusing neighboring frames as test images.

Rows are tagged method/overlap/NMS-IoU/confidence. Native runs at 1×. Full adds 1.5× over the whole photo. Guided adds 1× and 1.5× only inside each supplied rectangle. The benchmark reuses the lowest confidence inference for threshold sweeps. It applies NMS within each pass then after merging. Suppressed counts refer to raw tile detections above each threshold removed by this procedure. They do not measure actual duplicates. Timings sum measured passes including resizing, tiling, inference and coordinate conversion, excluding model load, file decoding, NMS replay and network. The first call includes predictor warmup. Memory is process-wide peak RSS to date on Linux, in KiB. GPU memory is unmeasured.

Only labelled cases enter the summary. It reports micro-averaged precision, recall and F1 using descending confidence, one-to-one same-class matches at IoU ≥ 0.50. Undefined values are null. Small means area below 1,024 upright pixels², using label size for matches and misses, detection size for unmatched predictions. Wrong classes count as both a false positive and a false negative. Confusion tallies pair remaining opposite-class matches at the same IoU threshold. Review per-case false positives and negatives before selecting a threshold on validation data. No confidence recommendation is inferred from unlabelled counts.

## Offline experiments

Use only the contributor's own photographs. Everything runs locally. No files are sent to training or publication. Use the existing environment with the Felslager detection worker, including the project's AGPL detector. No other model weights are required.

Generate inputs from the two specific original photographs referenced in the examples below. Replace those paths and outputs together when working with other images.

```bash
export PYTHONPATH=../Felslager/workers/processing
../bolt_detector/.venv/bin/python - <<'PY'
from pathlib import Path
import json
from felslager_processing.detection.photo import detect_photo
root, = Path('/mnt').glob('*/3d/testwand5')
for suffix, target in [('112404423','evaluation/native'), ('112350276','transfer/zoom')]:
    result = detect_photo(root / f'PXL_20261031_{suffix}.jpg')
    Path(f'artifacts/topo-automation-v2/{target}.json').write_text(json.dumps(result))
PY
```

## Gates

Upright images use 1440 px long-edge thumbnails by default. SIFT and ORB independently use reciprocal nearest neighbors with a 0.75 ratio test, followed by projective RANSAC within four overview preview pixels. Require at least 20 matches and 18 inliers, 40% inliers, 8% source hull coverage, a convex orientation-preserving warp and a 90th percentile residual under or equal to 3.5 preview pixels.

Around each source center, require nearby inliers on all sides and reject regions with at least as many rejected nearby matches as supporting matches. A local affine fit must have positive determinant, 75% support and at most three preview pixels each of global disagreement and local 90th percentile residual. The larger value scaled to native pixels is a diagnostic proxy, not a calibrated uncertainty bound. Repetitive texture, parallax and occlusion remain risks. A surviving point must be reviewed against the original full-resolution photos. Compare only reports from the latest run. Use fresh output prefixes to avoid stale JPEGs.

For manual fallback supply one overview and `--pairs points.json`. Provide at least eight independent, well-distributed pairs in original upright pixels, each formatted as `[[detailX,detailY],[overviewX,overviewY]]` inside a JSON array. Include at least five near each desired point surrounding it. The same geometry checks apply with a wider local radius. This path was tested on synthetic correspondences only.

## Reproduce from Felsstudio in Bash

The two detection JSON files were obtained with Felslager's detect_photo at default settings. The existing worker environment supplies OpenCV 4.11, Pillow and NumPy.

```bash
export PYTHONPATH=../Felslager/workers/processing
py=../bolt_detector/.venv/bin/python
T=artifacts/topo-automation-v2/transfer
P=(/mnt/*/3d/testwand5)
base="${P[0]}/PXL_20261031_"
"$py" -B -m unittest discover -s tools/topo-automation
"$py" tools/topo-automation/transfer.py "${base}112404423.jpg" "$T/../evaluation/native.json" "$T/adjacent" "$base"{112403693,112405302,112410669,112324882}.jpg
wide=("$base"{112357211,112358352,112404423,112403693,112324882}.jpg)
"$py" tools/topo-automation/transfer.py "${base}112350276.jpg" "$T/zoom.json" "$T/zoom" "${wide[@]}"
"$py" tools/topo-automation/transfer.py "${base}112350276.jpg" "$T/zoom.json" "$T/scaled" --detail-size 720 "${wide[@]}"
```

### Structural edges

```bash
../bolt_detector/.venv/bin/python tools/topo-automation/structure.py artifacts/topo-automation-v2/structure /mnt/*/3d/testwand5/PXL_20261031_{112324882,112404423}.jpg /mnt/*/3d/testwand2/img_{023,042}.jpg
```

Each JSON file contains up to four polylines normalized to the upright image. The associated JPEG allows visual comparison. Fine Canny edges must survive a broad gradient check and span at least a tenth of the long image dimension. The script simplifies contours, rejects winding texture and suppresses overlapping paths. It cannot classify rock features or distinguish unrelated objects. Inspect the results locally and keep them separate from editorial content.

## Offline full-photo annotation

Build a private HTML session with the same worker environment. The optional review file supplies image names and dashed reference boxes. Without it, pass one or more relative photo paths after the output filename.

```bash
export PYTHONPATH=../Felslager/workers/processing
python_detector=../bolt_detector/.venv/bin/python
folder=artifacts/topo-automation-v2/progressive
mkdir -p "$folder"
"$python_detector" -B tools/topo-automation/annotate.py /mnt/*/3d "$folder/review.html" --reviews artifacts/topo-automation-v2/freehand/lower-confidence/felsstudio-candidate-review-expanded.json
node tools/topo-automation/test-annotation.mjs
```

Open the generated file locally in Chromium. It embeds originals including metadata. Keep it private. Inspect each section with hints hidden first to avoid overlooking missed objects. Drag tight rectangles around visible bolts and anchors. Zoom to check details and use **Fit** before marking a section checked. You can show prior reviews for comparison. Confirm only correct boxes individually. Uncertain references cannot be confirmed directly. Leave unresolved sections unchecked and move on with the arrow.

Use **Save progress** before closing and **Resume** with the saved JSON in the same session file. There is no automatic save. **Export verified labels** includes only photos explicitly confirmed after all sections were checked. Neither JSON contains photographs. The evaluator checks the SHA-256 digest of each original when supplied. Run the following after exporting at least one complete photo.

```bash
OMP_NUM_THREADS=4 MKL_NUM_THREADS=4 YOLO_CONFIG_DIR=/tmp/yo "$python_detector" -B tools/topo-automation/evaluate.py "$HOME/Downloads/felsstudio-evaluation.json" /mnt/*/3d "$folder/verified-results.json"
```

The annotation export provides labels only. To compare route-guided inference, add independently selected search windows as described above. These eight photos informed the confidence settings, so use independent walls for a held-out evaluation.

## Interactive structural line experiment

Use the existing OpenCV/NumPy environment plus ONNX Runtime 1.22.1 for CPU inference. The optional experiment uses [Depth Anything V2 Small](https://huggingface.co/onnx-community/depth-anything-v2-small/tree/4472b7362082ad9968fee890ca0f1e5aca36b93d) under Apache-2.0 and [ONNX Runtime](https://github.com/microsoft/onnxruntime/blob/v1.22.1/LICENSE) under MIT. Keep model and runtime external. If redistributed, include the respective licenses, copyright and applicable attribution notices, retain third-party notices and identify any model modifications. No weights or runtime are packaged in the report.

```bash
py=../bolt_detector/.venv/bin/python
d=artifacts/topo-automation-v2/structure-lab
uv pip install --python "$py" --target /tmp/fels-depth-runtime onnxruntime==1.22.1
curl -fsSL https://huggingface.co/onnx-community/depth-anything-v2-small/resolve/4472b7362082ad9968fee890ca0f1e5aca36b93d/onnx/model.onnx -o /tmp/fels-depth-small.onnx
echo 'afb6a5c28f3b6bf1618c6e43f02073ef9dfdc70e937502d51603e57b0a1df10c  /tmp/fels-depth-small.onnx' | sha256sum -c -
PYTHONPATH=/tmp/fels-depth-runtime "$py" -B tools/topo-automation/structure_report.py "$d" /tmp/fels-depth-small.onnx \
  /mnt/*/3d/testwand2/img_{023,042,014}.jpg /mnt/*/3d/testwand3/DJI_0075_v0_f004242.jpg \
  /mnt/*/3d/testwand4/*0140_D.JPG /mnt/*/3d/testwand5/PXL_20261031_{112324882,112404423}.jpg \
  /mnt/*/3d/testwand5/*0005_D.JPG
```

Append `--notes "$d/notes.json"` to include local observations for this specific sample. The output directory's report.html and comparison.json are replaced on each run. Keep both local. In Chromium, compare up to four lines per method. Toggle the relative depth map to inspect likely causes of errors. Select and reshape a proposal, then keep or dismiss it. The optional experimental JSON contains normalized upright vertices for kept lines only. It has no editor import or publishing path. Reloading discards changes.

Image edges use the earlier contour baseline. Depth edges apply a lower gradient threshold to percentile-scaled relative depth. Combined proposals start from visible contours with a reduced minimum span of 6.5%, suppress green and strongly saturated areas, require nearby depth support along at least 30% of the contour and suppress nearby repeats. Counts cannot isolate the effect of depth because these filters also differ. Neither method identifies rock types or determines the physical geometry of a wall.
