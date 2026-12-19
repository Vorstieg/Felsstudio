"""Long steps and folds in a floating point relative depth field."""

import cv2 as cv
import numpy as np


def blur(z, sigma):
    pad = round(4 * sigma)
    extended = np.pad(z, pad, mode="reflect", reflect_type="odd")
    return cv.GaussianBlur(extended, (0, 0), sigma)[pad:-pad, pad:-pad]


def slopes(z):
    return [cv.Sobel(z, cv.CV_32F, i, 1 - i, scale=0.125) for i in [1, 0]]


def responses(z, sigma):
    # Subtract the broad slope so that even a steep planar wall has zero response.
    # Project onto the fine gradient direction and clamp to zero so the negative
    # side-lobes of the broad subtraction cannot create parallel echoes.
    x, y = slopes(blur(z, sigma))
    u, v = slopes(blur(z, sigma * 3))
    dx, dy = x - u, y - v
    grad_mag = np.maximum(cv.magnitude(x, y), 1e-8)
    gx, gy = x / grad_mag, y / grad_mag
    excess = np.maximum(0.0, dx * gx + dy * gy)
    yield excess * sigma, gx, gy
    # The principal curvature normal also exists where the slope itself is zero.
    xx, xy = slopes(x)
    _, yy = slopes(y)
    angle = 0.5 * np.arctan2(2 * xy, xx - yy)
    angle[xx + yy < 0] += np.pi / 2
    strength = cv.magnitude(xx - yy, 2 * xy) * sigma**2 * 1.25
    yield strength, np.cos(angle), np.sin(angle)


def vegetation_mask(view, depth=None):
    """Mask green foliage, bushes, and thin foreground branches while preserving sky."""
    b, g, r = cv.split(view.astype(np.float32))
    green = (2 * g - r - b > 20) & (g > r * 0.94) & (g > b * 1.06)
    hsv = cv.cvtColor(view, cv.COLOR_BGR2HSV)
    foliage = (
        (hsv[:, :, 0] >= 22)
        & (hsv[:, :, 0] <= 92)
        & (hsv[:, :, 1] > 48)
        & (hsv[:, :, 2] > 25)
    )
    mask = cv.GaussianBlur((green | foliage).astype(np.float32), (0, 0), 5) > 0.22
    if depth is not None:
        h, w = view.shape[:2]
        scale = 600 / max(w, h)
        z = cv.resize(
            depth.astype(np.float32), None, fx=scale, fy=scale, interpolation=cv.INTER_AREA
        )
        lo, hi = np.percentile(z, [1, 99])
        span = max(hi - lo, float(z.max() - lo))
        if span > 1e-6:
            z = ((z - lo) / span).astype(np.float32)
            kernel = cv.getStructuringElement(cv.MORPH_ELLIPSE, (19, 19))
            tophat = z - cv.morphologyEx(z, cv.MORPH_OPEN, kernel)
            twigs = tophat > 0.14
            twigs = cv.dilate(
                twigs.astype(np.uint8),
                cv.getStructuringElement(cv.MORPH_ELLIPSE, (11, 11)),
            ).astype(bool)
            twigs_full = cv.resize(
                twigs.astype(np.uint8), (w, h), interpolation=cv.INTER_NEAREST
            ).astype(bool)
            mask |= twigs_full
    return mask


def tracks(response, nx, ny, sigma, exclude=None):
    h, w = response.shape
    y, x = np.indices((h, w), np.float32)

    def sample(k):
        return cv.remap(response, x + k * nx, y + k * ny, cv.INTER_LINEAR)

    peak = (response >= sample(1.5)) & (response > sample(-1.5))
    # Local normalization prevents a single foreground step dominating a whole wall,
    # while a floor suppresses faint ripples on smooth tilted planes.
    evidence = response / (0.0025 + cv.boxFilter(response, -1, (61, 61)))
    margin = round(3 * sigma)
    peak[:margin] = peak[-margin:] = False
    peak[:, :margin] = peak[:, -margin:] = False
    peak &= (evidence > 0.65) & (response > 0.0025)
    if exclude is not None:
        peak &= ~exclude
    ys, xs = np.where(peak)
    visited = np.zeros((h, w), np.uint8)
    seeds = np.argsort(-evidence[ys, xs])
    for i in seeds:
        a, b = int(xs[i]), int(ys[i])
        if visited[b, a] or evidence[b, a] < 1.05:
            continue

        def extend(sign):
            tx, ty = sign * float(ny[b, a]), -sign * float(nx[b, a])
            px, py = a, b
            points = []
            for _ in range(160):
                # Search a short arc ahead of the tangent. Allow small gaps but
                # never jump across a change of orientation or a parallel ledge.
                best = None
                for d in (4, 8):
                    for offset in (0, -1, 1, -2, 2, -3, 3):
                        q = round(px + tx * d - ty * offset)
                        r = round(py + ty * d + tx * offset)
                        if not (margin <= q < w - margin and margin <= r < h - margin):
                            continue
                        if exclude is not None and exclude[r, q]:
                            continue
                        dot = tx * ny[r, q] - ty * nx[r, q]
                        if abs(dot) < 0.76 or evidence[r, q] < 0.58:
                            continue
                        value = response[r, q] * (1 - 0.032 * offset**2) * abs(dot)
                        if best is None or value > best[0]:
                            best = (value, q, r, dot)
                    if best:
                        break
                if best is None:
                    break
                _, px, py, dot = best
                direction = 1 if dot >= 0 else -1
                tx = direction * float(ny[py, px])
                ty = -direction * float(nx[py, px])
                if points and len(points) > 5 and (px - a) ** 2 + (py - b) ** 2 < 25:
                    break
                points.append((px, py))
            return points

        path = np.array(extend(-1)[::-1] + [(a, b)] + extend(1), np.int32)
        cv.polylines(visited, [path], False, 1, 9)
        if len(path) < 15:
            continue
        span = np.linalg.norm(path[-1] - path[0])
        length = cv.arcLength(path, False)
        if span < 0.16 * max(h, w) or length > 1.45 * span:
            continue
        ix, iy = path.T
        if float(np.median(response[iy, ix])) < 0.0038:
            continue
        score = span**1.25 * (span / length) * np.mean(np.minimum(evidence[iy, ix], 3))
        yield score, path


def _normalize_depth(depth):
    h, w = depth.shape
    scale = 600 / max(w, h)
    z = cv.resize(
        depth.astype(np.float32), None, fx=scale, fy=scale, interpolation=cv.INTER_AREA
    )
    lo, hi = np.percentile(z, [1, 99])
    if hi - lo < 1e-6:
        return None
    return ((z - lo) / (hi - lo)).astype(np.float32)


def shapes(depth, exclude=None):
    h, w = depth.shape
    z = _normalize_depth(depth)
    if z is None:
        return
    excl = None
    if exclude is not None:
        excl = cv.resize(
            exclude.astype(np.uint8), (z.shape[1], z.shape[0]), interpolation=cv.INTER_AREA
        ) > 0
    candidates = []
    for sigma in (4, 9):
        for response in responses(z, sigma):
            candidates.extend(tracks(*response, sigma, exclude=excl))
    used = np.zeros_like(z, np.uint8)
    envelopes = []
    for _, path in sorted(candidates, key=lambda x: -x[0]):
        x, y = path.T
        if used[y, x].mean() > 0.24:
            continue
        if any(band[y, x].mean() > 0.78 for band in envelopes):
            continue
        band = np.zeros_like(used)
        cv.polylines(band, [path], False, 1, 94)
        envelopes.append(band)
        cv.polylines(used, [path], False, 1, 44)
        yield cv.approxPolyDP(path, 2.2, False)[:, 0, :] / [
            z.shape[1] / w,
            z.shape[0] / h,
        ]


def guidance_map(depth, view=None, exclude=None, long_edge=220):
    """Build a compact 0..255 ridge-strength map for interactive 2-click tracing."""
    z = _normalize_depth(depth)
    if z is None:
        h, w = depth.shape
        scale = long_edge / max(w, h)
        return np.zeros((max(1, round(h * scale)), max(1, round(w * scale))), np.uint8)
    acc = np.zeros_like(z, np.float32)
    for sigma in (4, 9):
        for resp, _, _ in responses(z, sigma):
            p99 = float(np.percentile(resp, 99))
            if p99 > 1e-6:
                acc = np.maximum(acc, np.clip(resp / p99, 0.0, 1.0))
    if view is not None:
        gray = cv.cvtColor(view, cv.COLOR_BGR2GRAY)
        gray_s = cv.resize(gray, (z.shape[1], z.shape[0]), interpolation=cv.INTER_AREA)
        smooth = cv.GaussianBlur(gray_s.astype(np.float32), (0, 0), 1.4)
        gx, gy = slopes(smooth)
        gmag = cv.magnitude(gx, gy)
        gp99 = float(np.percentile(gmag, 99))
        if gp99 > 1e-6:
            acc = np.clip(0.72 * acc + 0.28 * np.clip(gmag / gp99, 0.0, 1.0), 0.0, 1.0)
    if exclude is not None:
        excl = cv.resize(
            exclude.astype(np.uint8), (z.shape[1], z.shape[0]), interpolation=cv.INTER_AREA
        ) > 0
        acc[excl] *= 0.15
    zh, zw = z.shape
    scale = long_edge / max(zw, zh)
    small = cv.resize(
        acc, (max(1, round(zw * scale)), max(1, round(zh * scale))), interpolation=cv.INTER_AREA
    )
    return np.clip(small * 255.0, 0, 255).astype(np.uint8)
