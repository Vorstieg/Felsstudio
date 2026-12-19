"""Experimental, local detail-to-overview registration. Never writes topo data."""

import argparse
import json
from pathlib import Path
import cv2 as cv
import numpy as np
from felslager_processing.detection.photo import load_photo

cv.setNumThreads(2)
cv.setRNGSeed(8)


def read(path, side=1440):
    photo = load_photo(path)
    w, h = photo.size
    photo.thumbnail((side, side))
    image = cv.cvtColor(np.asarray(photo), cv.COLOR_RGB2BGR)
    return image, np.array(photo.size) / [w, h]


def describe(image, method):
    extractor = cv.SIFT_create(4500) if method == "SIFT" else cv.ORB_create(4500)
    return extractor.detectAndCompute(cv.cvtColor(image, cv.COLOR_BGR2GRAY), None)


def match(a, b, method):
    norm = cv.NORM_L2 if method == "SIFT" else cv.NORM_HAMMING
    if len(a[0]) < 2 or len(b[0]) < 2:
        return np.empty((0, 2, 2))

    def good(x, y):
        return {
            m.queryIdx: m.trainIdx
            for m, n in cv.BFMatcher(norm).knnMatch(x[1], y[1], k=2)
            if m.distance < 0.75 * n.distance
        }

    reverse = good(b, a)
    pairs = [
        [a[0][i].pt, b[0][j].pt] for i, j in good(a, b).items() if reverse.get(j) == i
    ]
    return np.unique(np.float32(pairs).reshape((-1, 2, 2)), axis=0)


def project(points, H):
    return cv.perspectiveTransform(
        points.astype(np.float32).reshape(-1, 1, 2), H
    ).reshape(-1, 2)


def align(pairs, size, manual):
    info = dict(matches=len(pairs))
    if len(pairs) < (8 if manual else 20):
        return None, dict(info, rejected="few matches")
    a, b = pairs[:, 0], pairs[:, 1]
    H, mask = cv.findHomography(a, b, cv.RANSAC, 4)
    if H is None:
        return None, dict(info, rejected="degenerate")
    keep = mask.ravel() == 1
    a, b = a[keep], b[keep]
    spread = cv.contourArea(cv.convexHull(a)) / np.prod(size)
    info.update(inliers=len(a), coverage=float(spread))
    if len(a) < (8 if manual else 18) or keep.mean() < 0.4 or spread < 0.08:
        return None, dict(info, rejected="insufficient support")
    w, h = size
    corners = project(np.float32([[0, 0], [w, 0], [w, h], [0, h]]), H)
    residual = np.linalg.norm(project(a, H) - b, axis=1)
    info.update(p90=float(np.percentile(residual, 90)))
    if (
        not cv.isContourConvex(corners)
        or cv.contourArea(corners, oriented=True) <= 0
        or info["p90"] > 3.5
    ):
        return None, dict(info, rejected="distortion or residual")
    info["homographyPreviewPixels"] = H.tolist()
    return (H, a, b, pairs[~keep, 0]), info


def local(point, fit, size, manual):
    H, a, b, rejected = fit
    distance = np.linalg.norm(a - point, axis=1)
    near = np.argsort(distance)[:24]
    near = near[distance[near] < min(size) * (0.45 if manual else 0.19)]
    if len(near) < (5 if manual else 8):
        return None
    # A cluster of discarded correspondences could belong to a second depth plane.
    conflicts = np.linalg.norm(rejected - point, axis=1) <= distance[near[-1]]
    if np.count_nonzero(conflicts) >= len(near):
        return None
    a, b = a[near], b[near]
    if cv.pointPolygonTest(cv.convexHull(a), tuple(map(float, point)), False) < 0:
        return None
    # Compare a nearby affine fit with the global warp before using either.
    matrix, mask = cv.estimateAffine2D(a, b, ransacReprojThreshold=2.5)
    if matrix is None or mask.mean() < 0.75 or np.linalg.det(matrix[:, :2]) <= 0:
        return None
    xy = matrix @ [*point, 1]
    disagreement = np.linalg.norm(xy - project(point, H)[0])
    residual = np.linalg.norm(a @ matrix[:, :2].T + matrix[:, 2] - b, axis=1)
    error = max(disagreement, np.percentile(residual, 90))
    if error > 3 or not np.isfinite(error):
        return None
    return xy, error


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("detail", type=Path)
    parser.add_argument("detections", type=Path)
    parser.add_argument("out", type=Path)
    parser.add_argument("overviews", type=Path, nargs="+")
    parser.add_argument("--pairs", type=Path)
    parser.add_argument(
        "--detail-size", type=int, choices=[480, 720, 1440], default=1440
    )
    args = parser.parse_args()
    if args.pairs and len(args.overviews) != 1:
        parser.error("Use one overview with manual correspondences")
    data = json.loads(args.detections.read_text())
    src, s = read(args.detail, args.detail_size)
    size = src.shape[1::-1]
    if not np.allclose([data["width"], data["height"]], np.array(size) / s):
        parser.error("Detection dimensions differ")
    results = []
    for method in ["manual"] if args.pairs else ["SIFT", "ORB"]:
        manual = method == "manual"
        features = None if manual else describe(src, method)
        for path in args.overviews:
            dst, t = read(path)
            if manual:
                pairs = np.float32(json.loads(args.pairs.read_text())) * np.float32(
                    [s, t]
                )
                if (
                    pairs.ndim != 3
                    or pairs.shape[1:] != (2, 2)
                    or any(
                        len(np.unique(pairs[:, i], axis=0)) != len(pairs)
                        for i in [0, 1]
                    )
                    or not np.isfinite(pairs).all()
                    or (pairs < 0).any()
                    or (pairs >= np.array([size, dst.shape[1::-1]])).any()
                ):
                    parser.error("Invalid pair coordinates")
            else:
                pairs = match(features, describe(dst, method), method)
            fit, info = align(pairs, size, manual)
            review = []
            info.update(
                detailSize=args.detail_size,
                method=method,
                detail=args.detail.name,
                overview=path.name,
                review=review,
            )
            results.append(info)
            if fit is None:
                continue
            left = src.copy()
            for i, hit in enumerate(data["detections"]):
                point = np.array(hit["bbox"]).reshape(2, 2).mean(axis=0) * s
                result = local(point, fit, size, manual)
                if result is None:
                    continue
                xy, error = result
                if (xy < 0).any() or (xy >= dst.shape[1::-1]).any():
                    continue
                review.append(
                    dict(
                        index=i,
                        kind=hit["class"],
                        confidence=hit["confidence"],
                        overviewCenter=(xy / t).tolist(),
                        errorProxyPx=float(error / min(t)),
                    )
                )
                for frame, center in [(left, point), (dst, xy)]:
                    pos = tuple(np.int32(np.round(center)))
                    cv.circle(frame, pos, 12, (0, 0, 0), 4)
                    cv.circle(frame, pos, 12, (0, 255, 255), 2)
                    cv.putText(
                        frame,
                        str(i),
                        (pos[0] + 14, pos[1]),
                        cv.FONT_HERSHEY_SIMPLEX,
                        0.7,
                        (0, 255, 255),
                        2,
                    )
            if review:
                canvas = np.zeros(
                    (max(len(left), len(dst)), left.shape[1] + dst.shape[1], 3),
                    dtype="uint8",
                )
                canvas[: len(left), : left.shape[1]] = left
                canvas[: len(dst), left.shape[1] :] = dst
                cv.imwrite(f"{args.out}-{path.stem}-{method}.jpg", canvas)
    Path(f"{args.out}-report.json").write_text(json.dumps(results, indent=2) + "\n")
    for row in results:
        print(
            row["method"],
            row["overview"],
            row["matches"],
            row.get("inliers"),
            row.get("rejected"),
            len(row["review"]),
        )


if __name__ == "__main__":
    main()
