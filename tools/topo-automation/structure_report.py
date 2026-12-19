"""Generate a private, standalone comparison of structural line proposals."""

import argparse
import base64
import hashlib
from itertools import islice
import json
from pathlib import Path
from time import perf_counter

import cv2 as cv
import numpy as np
from structure import lines
from depth_shapes import guidance_map, shapes, vegetation_mask
from depth_symbols import extract_symbols


def predict(session, view):
    h, w = view.shape[:2]
    scale = min(518 / min(h, w), 980 / max(h, w))
    size = tuple(max(14, round(n * scale / 14) * 14) for n in (w, h))
    rgb = cv.resize(view, size, interpolation=cv.INTER_CUBIC)[:, :, ::-1] / 255.0
    x = ((rgb - [0.485, 0.456, 0.406]) / [0.229, 0.224, 0.225]).astype(np.float32)
    result = session.run(
        None, {session.get_inputs()[0].name: x.transpose(2, 0, 1)[None]}
    )[0].squeeze()
    small, large = np.percentile(result, [1, 99])
    scaled = np.clip((result - small) * 255 / max(large - small, 1e-6), 0, 255)
    return cv.resize(scaled, (w, h), interpolation=cv.INTER_LINEAR).astype(
        np.uint8
    ), cv.resize(result, (w, h))


def compare(view, depth):
    gray = cv.cvtColor(view, cv.COLOR_BGR2GRAY)
    b, g, r = cv.split(view.astype(np.float32))
    green = (2 * g - b - r > 26) & (g > r * 0.96) & (g > b * 1.1)
    colorful = cv.cvtColor(view, cv.COLOR_BGR2HSV)[:, :, 1] > 110
    exclude = cv.GaussianBlur((green | colorful).astype(np.float32), (0, 0), 5) > 0.23
    smooth = cv.GaussianBlur(depth, (0, 0), 4)
    grad = cv.magnitude(
        cv.Sobel(smooth, cv.CV_32F, 1, 0), cv.Sobel(smooth, cv.CV_32F, 0, 1)
    )
    support = cv.dilate(
        np.clip(grad / max(12, np.percentile(grad, 97)), 0, 1),
        cv.getStructuringElement(cv.MORPH_ELLIPSE, (17, 17)),
    )
    return {
        "edges": lines(gray),
        "depth": lines(depth, depth=True),
        "combined": lines(gray, support=support, exclude=exclude),
    }


def jpeg(image):
    ok, encoded = cv.imencode(".jpg", image, [cv.IMWRITE_JPEG_QUALITY, 90])
    if not ok:
        raise ValueError("JPEG encoding failed")
    return "data:image/jpeg;base64," + base64.b64encode(encoded).decode()


def main():
    import onnxruntime as ort

    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    parser.add_argument("model", type=Path)
    parser.add_argument("photos", type=Path, nargs="+")
    parser.add_argument(
        "--notes",
        type=Path,
        help="Optional JSON mapping folder/file to [English, German] observations",
    )
    parser.add_argument(
        "--large-structures",
        action="store_true",
        help="Compare the original depth edges to long steps and folds",
    )
    args = parser.parse_args()
    notes = json.loads(args.notes.read_text()) if args.notes else {}
    args.output.mkdir(parents=True, exist_ok=True)
    opt = ort.SessionOptions()
    opt.intra_op_num_threads = 4
    session = ort.InferenceSession(
        str(args.model), opt, providers=["CPUExecutionProvider"]
    )
    cv.setNumThreads(4)
    rows = []
    for photo in args.photos:
        im = cv.imread(str(photo))
        if im is None:
            raise ValueError(photo)
        h, w = im.shape[:2]
        ratio = min(1, 1200 / max(w, h))
        view = cv.resize(
            im, (round(w * ratio), round(h * ratio)), interpolation=cv.INTER_AREA
        )
        start = perf_counter()
        depth, raw = predict(session, view)
        elapsed = round(perf_counter() - start, 3)
        size = list(view.shape[:2][::-1])
        methods = {}
        exclude = vegetation_mask(view, depth=raw) if args.large_structures else None
        candidates = (
            {"depth": lines(depth, depth=True), "shapes": shapes(raw, exclude=exclude)}
            if args.large_structures
            else compare(view, depth)
        )
        for name, paths in candidates.items():
            extracted = perf_counter()
            methods[name] = [
                (path / size).round(6).tolist() for path in islice(paths, 4)
            ]
            if name == "shapes":
                shape_seconds = round(perf_counter() - extracted, 3)
        row = dict(
            name=photo.parent.name + "/" + photo.name,
            size=size,
            original=[w, h],
            seconds=elapsed,
            methods=methods,
        )
        if args.large_structures:
            row["shapeSeconds"] = shape_seconds
            row["symbols"] = extract_symbols(raw, view, exclude=exclude)
            guide = guidance_map(raw, view=view, exclude=exclude, long_edge=220)
            guide_payload = {
                "w": int(guide.shape[1]),
                "h": int(guide.shape[0]),
                "data": base64.b64encode(guide.tobytes()).decode(),
            }
        else:
            guide_payload = None
        row["note"] = notes.get(row["name"])
        print(
            row["name"],
            elapsed,
            {k: len(v) for k, v in methods.items()},
            [s["kind"] for s in row.get("symbols", [])],
        )
        full_row = dict(row, photo=jpeg(view), map=jpeg(depth))
        if guide_payload is not None:
            full_row["guide"] = guide_payload
        rows.append(full_row)
    stats = dict(
        modelSHA256=hashlib.sha256(args.model.read_bytes()).hexdigest(),
        images=[
            {k: v for k, v in row.items() if k not in ("photo", "map", "guide")}
            for row in rows
        ],
    )
    (args.output / "comparison.json").write_text(json.dumps(stats, indent=2))
    template = Path(__file__).with_name("structure_report.html").read_text()
    payload = json.dumps(rows, separators=(",", ":")).replace("<", r"\u003c")
    (args.output / "report.html").write_text(
        template.replace("/* WALLS */ []", payload)
    )


if __name__ == "__main__":
    main()
