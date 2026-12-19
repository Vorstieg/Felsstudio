"""Offline diagnostic for long, cross-scale edges in upright wall photographs."""

import argparse
import json
from pathlib import Path
import cv2 as cv
import numpy as np


def lines(gray, *, depth=False, support=None, exclude=None):
    # Look for coherent fine edges supported by a much broader transition.
    fine = cv.GaussianBlur(gray, (0, 0), 1.6)
    broad = cv.GaussianBlur(gray, (0, 0), 5)
    gradient = cv.magnitude(
        cv.Sobel(broad, cv.CV_32F, 1, 0), cv.Sobel(broad, cv.CV_32F, 0, 1)
    )
    low, high = (5, 14) if depth else (22, 55)
    edges = cv.Canny(fine, low, high, L2gradient=True)
    edges[gradient < max(3 if depth else 8, np.percentile(gradient, 68))] = 0
    if exclude is not None:
        edges[exclude] = 0
    contours, _ = cv.findContours(edges, cv.RETR_LIST, cv.CHAIN_APPROX_NONE)
    proposals = []
    minimum = 0.065 if support is not None else 0.1
    for contour in contours:
        if len(contour) < 140:
            continue
        # Canny contours frequently double back along their own opposite side.
        pts = contour[:, 0, :]
        a = np.linalg.norm(pts - pts[0], axis=1).argmax()
        b = np.linalg.norm(pts - pts[a], axis=1).argmax()
        if a > b:
            a, b = b, a
        span = np.linalg.norm(pts[a] - pts[b])
        if span < minimum * max(gray.shape):
            continue
        for arc in (pts[a : b + 1], np.concatenate([pts[b:], pts[: a + 1]])):
            path = cv.approxPolyDP(arc, 3, False)[:, 0, :]
            length = cv.arcLength(path, False)
            if length > 1.35 * span:
                continue
            score = (
                span
                * float(np.median(gradient[arc[:, 1], arc[:, 0]]))
                * (span / length) ** 2
            )
            if support is not None:
                # Rank visible contours by proximity to a relative depth change.
                evidence = support[arc[:, 1], arc[:, 0]]
                if np.mean(evidence > 0.18) < 0.3:
                    continue
                score *= float(evidence.mean())
            proposals.append((score, path, arc))
    used = np.zeros_like(gray)
    for score, path, arc in sorted(proposals, key=lambda item: -item[0]):
        if np.mean(used[arc[:, 1], arc[:, 0]]) > 0.15:
            continue
        cv.polylines(used, [path], False, 1, 58 if support is not None else 32)
        yield path


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    parser.add_argument("photos", type=Path, nargs="+")
    args = parser.parse_args()
    args.output.mkdir(parents=True, exist_ok=True)
    for photo in args.photos:
        image = cv.imread(str(photo))
        h, w = image.shape[:2]
        ratio = min(1, 1200 / max(w, h))
        view = cv.resize(
            image, (round(w * ratio), round(h * ratio)), interpolation=cv.INTER_AREA
        )
        candidates = []
        for path in lines(cv.cvtColor(view, cv.COLOR_BGR2GRAY)):
            candidates.append((path / [view.shape[1], view.shape[0]]).round(6).tolist())
            cv.polylines(view, [path], False, (255, 255, 255), 5, cv.LINE_AA)
            cv.polylines(view, [path], False, (222, 117, 0), 2, cv.LINE_AA)
            if len(candidates) == 4:
                break
        prefix = args.output / photo.stem
        prefix.with_suffix(".json").write_text(json.dumps(candidates, indent=2))
        cv.imwrite(str(prefix.with_suffix(".jpg")), view)
        print(photo.name, len(candidates))


if __name__ == "__main__":
    main()
