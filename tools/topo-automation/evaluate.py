"""Offline evaluation using Felslager's actual tile, model, EXIF and NMS code."""

import argparse
from collections import Counter
import hashlib
import json
from pathlib import Path
import resource
import time


def area(box):
    return max(0, box[2] - box[0]) * max(0, box[3] - box[1])


def iou(a, b):
    overlap = area([max(a[0], b[0]), max(a[1], b[1]), min(a[2], b[2]), min(a[3], b[3])])
    return overlap / (area(a) + area(b) - overlap)


def score(predictions, labels):
    # Confidence-ordered, one-to-one class-aware IoU matching.
    unmatched = set(range(len(labels)))
    counts = {name: Counter() for name in ("bolt", "anchor", "all", "small")}
    misses = []
    for pred in sorted(predictions, key=lambda p: -p["confidence"]):
        name, box = pred["class"], pred["bbox"]
        options = [
            (iou(box, labels[i]["bbox"]), i)
            for i in sorted(unmatched)
            if labels[i]["class"] == name
        ]
        overlap, index = max(options, default=(0, None))
        if overlap >= 0.5:
            unmatched.remove(index)
            box = labels[index]["bbox"]
            key = "tp"
        else:
            key = "fp"
            misses.append(pred)
        for group in [name, "all"] + (["small"] if area(box) < 32**2 else []):
            counts[group][key] += 1
    for i in sorted(unmatched):
        label = labels[i]
        for group in [label["class"], "all"] + (
            ["small"] if area(label["bbox"]) < 32**2 else []
        ):
            counts[group]["fn"] += 1
    # Diagnose misclassification separately from missed localization.
    remaining = set(unmatched)
    errors = Counter()
    for pred in misses:
        overlap, index = max(
            (
                (iou(pred["bbox"], labels[i]["bbox"]), i)
                for i in remaining
                if labels[i]["class"] != pred["class"]
            ),
            default=(0, None),
        )
        if overlap >= 0.5:
            errors[f"{labels[index]['class']}_as_{pred['class']}"] += 1
            remaining.remove(index)
    return dict(
        counts=counts,
        confusion=errors,
        falsePositive=misses,
        falseNegative=[labels[i] for i in sorted(unmatched)],
    )


def metrics(counts):
    tp, fp, fn = (counts[k] for k in ("tp", "fp", "fn"))
    return dict(
        tp=tp,
        fp=fp,
        fn=fn,
        precision=tp / (tp + fp) if tp + fp else None,
        recall=tp / (tp + fn) if tp + fn else None,
        f1=2 * tp / (2 * tp + fp + fn) if tp + fp + fn else None,
    )


def valid(box, width, height):
    if (
        not isinstance(box, list)
        or len(box) != 4
        or not all(type(value) in (int, float) for value in box)
    ):
        return False
    x, y, right, bottom = box
    return 0 <= x < right <= width and 0 <= y < bottom <= height


def checked_images(cases, root):
    """Verify identities before scoring, including renamed copies of a photo."""
    if not isinstance(cases, list) or not cases:
        raise ValueError("Expected a non-empty array of images")
    root = root.resolve()
    seen = {}
    images = []
    for case in cases:
        name = case.get("image") if isinstance(case, dict) else None
        if not isinstance(name, str) or not name.strip() or Path(name).is_absolute():
            raise ValueError("Expected a relative image filename")
        path = (root / name).resolve()
        if not path.is_relative_to(root) or not path.is_file():
            raise ValueError(f"Image outside root or missing: {name}")
        digest = hashlib.sha256(path.read_bytes()).hexdigest()
        if "sha256" in case and case["sha256"] != digest:
            raise ValueError(f"Original SHA-256 mismatch: {name}")
        if digest in seen:
            raise ValueError(f"Duplicate image: {name} and {seen[digest]}")
        seen[digest] = name
        images.append((case, path, digest))
    return images


def reviewed_labels(case, width, height):
    if "labels" not in case and case.get("verifiedComplete", False) is False:
        return None
    labels = case.get("labels")
    size = case.get("size")
    if (
        case.get("verifiedComplete") is not True
        or size != [width, height]
        or not all(type(v) is int for v in size)
        or not isinstance(labels, list)
    ):
        raise ValueError(
            f"Expected complete reviewed labels and upright size: {case['image']}"
        )
    boxes = set()
    for index, label in enumerate(labels):
        if (
            not isinstance(label, dict)
            or label.get("class") not in ("bolt", "anchor")
            or not valid(label.get("bbox"), width, height)
            or tuple(label["bbox"]) in boxes
        ):
            raise ValueError(f"Invalid or duplicate label {index}: {case['image']}")
        boxes.add(tuple(label["bbox"]))
    return labels


def run_pass(model, image, rect, scale, overlap, floor):
    import cv2
    import numpy as np
    from felslager_processing.detection.inference import tiled_inference as worker

    begin = time.perf_counter()
    x, y, right, bottom = rect
    crop = image[y:bottom, x:right]
    h, w = crop.shape[:2]
    frame = (
        crop if scale == 1 else cv2.resize(crop, (round(w * scale), round(h * scale)))
    )
    fh, fw = frame.shape[:2]
    tiles = worker.compute_tile_bboxes(fh, fw, 640, 640, overlap, overlap)
    hits = worker.predict_tiles_batched(
        model,
        worker.extract_tiles(frame, tiles),
        tiles,
        conf_threshold=floor,
        batch_size=8,
    )
    mapped = []
    for hit in hits:
        if hit.class_name == "belay":
            hit.class_name = "anchor"
        if hit.class_name not in ("anchor", "bolt"):
            continue
        coords = np.clip(
            hit.bbox_xyxy * [w / fw, h / fh, w / fw, h / fh], 0, [w, h, w, h]
        )
        if area(coords) > 0:
            hit.bbox_xyxy = coords + [x, y, x, y]
            mapped.append(hit)
    return mapped, dict(
        seconds=round(time.perf_counter() - begin, 3),
        tiles=len(tiles),
        peakRSSKiB=resource.getrusage(resource.RUSAGE_SELF).ru_maxrss,
    )


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("manifest", type=Path)
    parser.add_argument("image_root", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument(
        "--confidence", nargs="+", type=float, default=[0.1, 0.15, 0.3, 0.5]
    )
    parser.add_argument("--overlap", nargs="+", type=float, default=[0.2, 0.35])
    parser.add_argument("--nms", nargs="+", type=float, default=[0.35, 0.5])
    args = parser.parse_args(argv)
    if not all(0.01 <= x <= 1 for x in args.confidence + args.nms) or not all(
        0 <= x <= 0.75 for x in args.overlap
    ):
        parser.error("Invalid threshold or overlap")
    images = checked_images(json.loads(args.manifest.read_text()), args.image_root)
    import cv2
    import numpy as np
    import torch
    import ultralytics
    from felslager_processing.detection.photo import load_photo
    from felslager_processing.detection.runner import MODEL, get_detection_model
    from felslager_processing.detection.inference.tiled_inference import (
        merge_detections_nms as nms,
    )

    model = get_detection_model(MODEL)
    results = dict(
        modelSHA256=hashlib.sha256(MODEL.read_bytes()).hexdigest(),
        torch=torch.__version__,
        ultralytics=ultralytics.__version__,
        opencv=cv2.__version__,
        threads=torch.get_num_threads(),
        photos=[],
        summary={},
    )
    totals = {}
    for case, path, digest in images:
        image = cv2.cvtColor(np.asarray(load_photo(path)), cv2.COLOR_RGB2BGR)
        h, w = image.shape[:2]
        labels = reviewed_labels(case, w, h)
        windows = case.get("windows", [])
        if not isinstance(windows, list) or not all(
            valid(r, w, h) and all(type(v) is int for v in r) for r in windows
        ):
            raise ValueError("Invalid upright search window")
        photo = dict(
            image=case["image"],
            sha256=digest,
            size=[w, h],
            windows=windows,
            scored=labels is not None,
            passes={},
            rows=[],
        )
        results["photos"].append(photo)
        for overlap in args.overlap:
            passes = {}
            for i, rect in enumerate([[0, 0, w, h], *windows]):
                for scale in [1, 1.5]:
                    name = f"{overlap}/{i}/{scale}"
                    passes[name], photo["passes"][name] = run_pass(
                        model, image, rect, scale, overlap, min(args.confidence)
                    )
            native, extra, *target = passes
            methods = {"native": [native], "full": [native, extra]}
            if target:
                methods["guided"] = [native, *target]
            for method, keys in methods.items():
                for threshold in args.nms:
                    merged = nms(
                        [hit for key in keys for hit in nms(passes[key], threshold)],
                        threshold,
                    )
                    for confidence in args.confidence:
                        tag = f"{method}/{overlap}/{threshold}/{confidence}"
                        preds = [
                            dict(
                                bbox=d.bbox_xyxy.tolist(),
                                confidence=d.confidence,
                                **{"class": d.class_name},
                            )
                            for d in merged
                            if d.confidence >= confidence
                        ]
                        raw = sum(
                            d.confidence >= confidence
                            for key in keys
                            for d in passes[key]
                        )
                        row = dict(
                            tag=tag,
                            candidates=len(preds),
                            suppressed=int(raw - len(preds)),
                            seconds=round(
                                sum(photo["passes"][k]["seconds"] for k in keys), 3
                            ),
                        )
                        if labels is not None:
                            row.update(score(preds, labels))
                            total = totals.setdefault(
                                tag, dict(images=0, groups={}, confusion=Counter())
                            )
                            total["images"] += 1
                            total["confusion"].update(row["confusion"])
                            for group, counts in row["counts"].items():
                                total["groups"].setdefault(group, Counter()).update(
                                    counts
                                )
                        photo["rows"].append(row)
    for tag, total in totals.items():
        total["groups"] = {k: metrics(v) for k, v in total["groups"].items()}
        results["summary"][tag] = total
    results["device"] = str(model.device)
    args.output.write_text(json.dumps(results, indent=2) + "\n")


if __name__ == "__main__":
    main()
