"""Conservative extraction of climbing topo feature symbols from depth and visual cues."""

import cv2 as cv
import numpy as np
from depth_shapes import _normalize_depth, blur, slopes, vegetation_mask


def _sky_mask(view, z):
    """Identify bright, low-saturation sky regions so they are not mislabeled as caves or roofs."""
    zh, zw = z.shape
    small = cv.resize(view, (zw, zh), interpolation=cv.INTER_AREA)
    hsv = cv.cvtColor(small, cv.COLOR_BGR2HSV)
    bright_low_sat = (hsv[:, :, 2] > 195) & (hsv[:, :, 1] < 55) & (z < 0.22)
    sky = cv.dilate(
        bright_low_sat.astype(np.uint8),
        cv.getStructuringElement(cv.MORPH_ELLIPSE, (35, 35)),
    ).astype(bool)
    return sky


def _pick_peaks(score_map, mask, min_val, max_count, min_dist_px):
    """Greedy non-maximum suppression returning (score, x, y) peaks."""
    work = np.where(mask, score_map, 0.0).astype(np.float32)
    h, w = work.shape
    margin = max(24, int(0.09 * min(h, w)))
    work[:margin, :] = 0
    work[-margin:, :] = 0
    work[:, :margin] = 0
    work[:, -margin:] = 0
    picks = []
    for _ in range(max_count):
        _, max_v, _, (mx, my) = cv.minMaxLoc(work)
        if max_v < min_val:
            break
        picks.append((float(max_v), int(mx), int(my)))
        cv.circle(work, (mx, my), int(min_dist_px), 0.0, -1)
    return picks


def extract_depth_symbols(depth, view=None, exclude=None):
    """Extract conservative climbing geometry symbols from a relative depth field.

    Convention: higher depth values are closer to the camera; y increases downward.
    """
    z = _normalize_depth(depth)
    if z is None:
        return []
    zh, zw = z.shape
    bare = np.ones((zh, zw), dtype=bool)
    if exclude is not None:
        excl = (
            cv.resize(exclude.astype(np.uint8), (zw, zh), interpolation=cv.INTER_AREA)
            > 0
        )
        bare &= ~cv.dilate(
            excl.astype(np.uint8),
            cv.getStructuringElement(cv.MORPH_ELLIPSE, (15, 15)),
        ).astype(bool)
    if view is not None:
        bare &= ~_sky_mask(view, z)

    min_dist = 0.22 * max(zw, zh)
    candidates = []

    # 1. Concave vertical valleys -> corner (Verschneidung) / chimney (Kamin)
    # In a valley (recessed relative to left/right walls), d²z/dx² > 0.
    z_med = blur(z, 7)
    gx, gy = slopes(z_med)
    gxx, gxy = slopes(gx)
    _, gyy = slopes(gy)
    # Principal curvature angle & max eigenvalue (positive = concave valley)
    trace = gxx + gyy
    diff = cv.magnitude(gxx - gyy, 2 * gxy)
    k_max = 0.5 * (trace + diff)
    angle = 0.5 * np.arctan2(2 * gxy, gxx - gyy)
    # Normal should be mostly horizontal (|cos(angle)| > 0.65) -> valley runs vertically/steeply.
    vertical_valley = np.maximum(0.0, k_max) * (np.abs(np.cos(angle)) > 0.65)
    # Require vertical persistence along a tall corridor
    valley_sustained = cv.blur(vertical_valley, (5, 51)) * (7**2)
    # Measure broad depth drop to separate wide deep chimneys from sharper corners
    z_broad = blur(z, 18)
    broad_recess = np.maximum(0.0, z_broad - z_med)

    for score, mx, my in _pick_peaks(valley_sustained, bare, 0.012, 2, min_dist):
        recess = float(broad_recess[my, mx])
        kind = "chimney" if recess > 0.065 else "corner"
        conf = min(1.0, score / 0.045)
        candidates.append(
            {
                "kind": kind,
                "source": "depth",
                "x": round(mx / zw, 4),
                "y": round(my / zh, 4),
                "confidence": round(conf, 3),
            }
        )

    # 2. Horizontal depth steps -> overhang / roof (upper closer: dy < 0) vs ledge (lower closer: dy > 0)
    z_s6 = blur(z, 6)
    z_s18 = blur(z, 18)
    gx6, gy6 = slopes(z_s6)
    _, gy18 = slopes(z_s18)
    # Keep mostly horizontal transitions (|gy| dominates |gx|)
    horiz = np.abs(gy6) > 1.35 * np.abs(gx6)
    # Excess vertical slope (side-lobe-free)
    overhang_sig = np.where(horiz & (gy6 < 0), np.maximum(0.0, -(gy6 - gy18)), 0.0) * 6.0
    ledge_sig = np.where(horiz & (gy6 > 0), np.maximum(0.0, (gy6 - gy18)), 0.0) * 6.0
    overhang_sust = cv.blur(overhang_sig.astype(np.float32), (51, 5))
    ledge_sust = cv.blur(ledge_sig.astype(np.float32), (51, 5))

    for score, mx, my in _pick_peaks(overhang_sust, bare, 0.016, 1, min_dist):
        # Sharp depth jump -> roof, gentler -> overhang
        y0, y1 = max(0, my - 18), min(zh - 1, my + 18)
        jump = float(z_s6[y0, mx] - z_s6[y1, mx])
        kind = "roof" if jump > 0.14 else "overhang"
        conf = min(1.0, score / 0.05)
        candidates.append(
            {
                "kind": kind,
                "source": "depth",
                "x": round(mx / zw, 4),
                "y": round(my / zh, 4),
                "confidence": round(conf, 3),
            }
        )

    for score, mx, my in _pick_peaks(ledge_sust, bare, 0.014, 1, min_dist):
        conf = min(1.0, score / 0.045)
        candidates.append(
            {
                "kind": "ledge",
                "source": "depth",
                "x": round(mx / zw, 4),
                "y": round(my / zh, 4),
                "confidence": round(conf, 3),
            }
        )

    # 3. 2D recessed dark pocket -> cave (Höhle)
    # Must be concave in BOTH x and y (gxx > 0 and gyy > 0) and deep relative to broad ring.
    pocket = (
        np.maximum(0.0, blur(z, 26) - blur(z, 6))
        * (gxx > 0.0002)
        * (gyy > 0.0002)
    )
    for score, mx, my in _pick_peaks(pocket.astype(np.float32), bare, 0.13, 1, min_dist):
        conf = min(1.0, score / 0.25)
        candidates.append(
            {
                "kind": "cave",
                "source": "depth",
                "x": round(mx / zw, 4),
                "y": round(my / zh, 4),
                "confidence": round(conf, 3),
            }
        )

    # 4. Large smooth rock face -> slab (Platte)
    # Low curvature and low step energy over a large contiguous bare-rock patch.
    roughness = cv.blur((np.abs(gxx) + np.abs(gyy)) * 49.0, (41, 41))
    smooth_rock = bare & (roughness < 0.011)
    n_labels, labels, stats, centroids = cv.connectedComponentsWithStats(
        smooth_rock.astype(np.uint8)
    )
    best_slab = None
    for idx in range(1, n_labels):
        area = stats[idx, cv.CC_STAT_AREA]
        frac = area / float(zh * zw)
        if frac < 0.18:
            continue
        cx, cy = centroids[idx]
        if best_slab is None or frac > best_slab[0]:
            best_slab = (frac, cx, cy)
    if best_slab is not None:
        frac, cx, cy = best_slab
        candidates.append(
            {
                "kind": "slab",
                "source": "depth",
                "x": round(float(cx) / zw, 4),
                "y": round(float(cy) / zh, 4),
                "confidence": round(min(1.0, frac / 0.45), 3),
            }
        )

    return _deduplicate(candidates, max_total=4, min_dist=0.14)


def extract_visual_symbols(view, depth=None, veg_mask=None):
    """Extract conservative visual-only markers: cracks, water streaks, trees, grass."""
    h, w = view.shape[:2]
    scale = 600 / max(w, h)
    sw, sh = max(1, round(w * scale)), max(1, round(h * scale))
    small = cv.resize(view, (sw, sh), interpolation=cv.INTER_AREA)
    gray = cv.cvtColor(small, cv.COLOR_BGR2GRAY).astype(np.float32)

    if veg_mask is None:
        veg_full = vegetation_mask(view, depth=None)
    else:
        veg_full = veg_mask
    veg = (
        cv.resize(veg_full.astype(np.uint8), (sw, sh), interpolation=cv.INTER_AREA) > 0
    )

    hsv = cv.cvtColor(small, cv.COLOR_BGR2HSV)
    sky = (hsv[:, :, 2] > 200) & (hsv[:, :, 1] < 50)
    bare = ~(
        cv.dilate(
            (veg | sky).astype(np.uint8),
            cv.getStructuringElement(cv.MORPH_ELLIPSE, (17, 17)),
        ).astype(bool)
    )

    candidates = []
    min_dist = 0.22 * max(sw, sh)

    # 1. Visual cracks (Riss): thin dark elongated crevices on bare rock.
    bh_kernel = cv.getStructuringElement(cv.MORPH_ELLIPSE, (9, 9))
    blackhat = cv.morphologyEx(gray, cv.MORPH_BLACKHAT, bh_kernel)
    # Check elongated line persistence in 4 orientations (vertical, horizontal, 2 diagonals)
    line_resp = np.zeros_like(blackhat)
    for ksize in ((3, 35), (35, 3)):
        line_resp = np.maximum(line_resp, cv.blur(blackhat, ksize))
    # Require strong dark crack contrast (> 38 gray levels along 35px span)
    for score, mx, my in _pick_peaks(line_resp, bare, 38.0, 1, min_dist):
        candidates.append(
            {
                "kind": "crack",
                "source": "visual",
                "x": round(mx / sw, 4),
                "y": round(my / sh, 4),
                "confidence": round(min(1.0, score / 65.0), 3),
            }
        )

    # 2. Water streaks (Wasserrinnen): tall dark vertical bands on lighter bare rock.
    v_smooth = cv.blur(gray, (5, 75))
    h_bg = cv.blur(gray, (45, 75))
    streak = np.maximum(0.0, h_bg - v_smooth)
    # Must be clearly darker than rock background
    for score, mx, my in _pick_peaks(streak, bare, 34.0, 1, min_dist):
        candidates.append(
            {
                "kind": "water_streak",
                "source": "visual",
                "x": round(mx / sw, 4),
                "y": round(my / sh, 4),
                "confidence": round(min(1.0, score / 48.0), 3),
            }
        )

    # 3. Trees / Grass from the greenery mask (at most 2 largest patches > 4% area).
    # Use only color-based greenery here (not depth twigs) for cleaner patch shapes.
    veg_clean = cv.morphologyEx(
        veg.astype(np.uint8),
        cv.MORPH_OPEN,
        cv.getStructuringElement(cv.MORPH_ELLIPSE, (9, 9)),
    )
    n_labels, _, stats, centroids = cv.connectedComponentsWithStats(veg_clean)
    veg_patches = []
    for idx in range(1, n_labels):
        area = stats[idx, cv.CC_STAT_AREA]
        frac = area / float(sh * sw)
        if frac < 0.04:
            continue
        bw = stats[idx, cv.CC_STAT_WIDTH]
        bh = stats[idx, cv.CC_STAT_HEIGHT]
        cx, cy = centroids[idx]
        # Upper or tall canopy -> tree; lower wide band -> grass
        kind = "tree" if (cy / sh < 0.48 or bh > bw * 0.85) else "grass"
        veg_patches.append((frac, kind, cx / sw, cy / sh))
    for frac, kind, cx, cy in sorted(veg_patches, reverse=True)[:2]:
        candidates.append(
            {
                "kind": kind,
                "source": "visual",
                "x": round(float(cx), 4),
                "y": round(float(cy), 4),
                "confidence": round(min(1.0, frac / 0.18), 3),
            }
        )

    return _deduplicate(candidates, max_total=3, min_dist=0.14)


def _deduplicate(items, max_total, min_dist):
    kept = []
    for item in sorted(items, key=lambda d: -d["confidence"]):
        if any(
            (item["x"] - k["x"]) ** 2 + (item["y"] - k["y"]) ** 2 < min_dist**2
            for k in kept
        ):
            continue
        kept.append(item)
        if len(kept) >= max_total:
            break
    return kept


def extract_symbols(depth, view, exclude=None):
    """Combine conservative depth-derived and visual-cue symbols."""
    depth_syms = extract_depth_symbols(depth, view=view, exclude=exclude)
    # Pass color-only vegetation mask to visual extractor for clean tree/grass patches
    veg_color = vegetation_mask(view, depth=None)
    visual_syms = extract_visual_symbols(view, depth=depth, veg_mask=veg_color)
    return _deduplicate(depth_syms + visual_syms, max_total=4, min_dist=0.14)
