"""Estimate curved lines on a preview and sample the photograph once."""

import cv2
import numpy as np


def _peaks(ink, step, radius):
    # Smooth over a vertical strip, then find local maxima in its row density.
    density = cv2.blur(ink, (2 * step, 1))
    kernel = np.arange(-radius, radius + 1)
    weights = (radius + 1 - np.abs(kernel)) / (radius + 1) ** 2
    smooth = cv2.filter2D(density, -1, weights[:, None])
    columns = []
    for x in range(step, ink.shape[1] - step // 2, step):
        v = smooth[:, x]
        peaks = np.flatnonzero(
            (v > 0.035) & (v > np.roll(v, 1)) & (v >= np.roll(v, -1))
        )
        candidates = []
        for y in peaks[(peaks >= 2 * radius) & (peaks < len(v) - 2 * radius)]:
            window = density[y - radius : y + radius + 1, x]
            center = y + (window @ kernel) / window.sum()
            if candidates and center - candidates[-1][1] < 1.7 * radius:
                if v[y] <= candidates[-1][2]:
                    continue
                candidates.pop()
            candidates.append((x, center, v[y]))
        columns.append(candidates)
    return columns


def _follow(columns, seed, index, direction, radius):
    trace = []
    x, y, _ = seed
    slope = 0.0
    missed = 0
    for i in range(index + direction, len(columns) if direction > 0 else -1, direction):
        best, score = None, np.inf
        for point in columns[i]:
            dx, dy = point[0] - x, point[1] - y
            error = abs(dy - slope * dx / (1 + 0.24 * missed))
            if abs(dy) > 0.46 * abs(dx) or error > radius * (1.12 + 0.17 * missed):
                continue
            cost = error + 0.15 * abs(dy) - min(point[2], 0.32) * radius
            if cost < score:
                best, score = point, cost
        if best is None:
            missed += 1
            if missed >= 6:
                break
            continue
        missed = 0
        slope = 0.55 * slope + 0.45 * (best[1] - y) / (best[0] - x)
        x, y, _ = best
        trace.append(best)
    return trace


def _curve(trace, ink, step, radius, vertical):
    """Sample a guide at each column, fading displacement beyond the observed ends."""
    h, w = ink.shape
    x, y, strength = np.array(trace).T
    span = x[-1] - x[0]
    if span < (0.35 if vertical else 0.46) * w or len(x) * step < 0.77 * span:
        return None
    xs = np.arange(int(x[0]), int(x[-1]) + 1)
    ys = np.rint(np.interp(xs, x, y)).astype(int)
    band = ink[ys[None, :] + np.arange(-radius, radius + 1)[:, None], xs]
    hits = band.max(axis=0) > 0.15
    thin = (band > 0.20).sum(axis=0) <= max(3, radius * 0.54)
    if vertical and (hits.mean() < 0.83 or thin[hits].mean() < 0.76):
        return None
    if hits.mean() < 0.32:
        return None

    # Local linear regression limits noise from the varying heights of letters.
    positions = np.linspace(x[0], x[-1], 7)
    d = (x - positions[:, None]) / step
    weight = np.exp(-(d**2) / 5)
    a, b, c = weight.sum(1), (weight * d).sum(1), (weight * d**2).sum(1)
    fitted = (c * (weight @ y) - b * ((weight * d) @ y)) / (a * c - b**2)
    residual = np.mean(np.abs(np.interp(x, positions, fitted) - y))
    if residual > radius * 0.37 or np.ptp(fitted) > 0.17 * w:
        return None
    if np.max(np.abs(np.diff(fitted, n=2))) > radius * (
        4 if hits.mean() > 0.88 else 1.9
    ):
        return None
    if fitted.min() < h * 0.026 or fitted.max() > h * 0.974:
        return None
    axis = np.arange(w)
    target = np.trapezoid(fitted) / (len(fitted) - 1)
    values = np.interp(axis, positions, fitted)
    fade = np.clip(np.maximum(x[0] - axis, axis - x[-1]) / (0.14 * w), 0, 1)
    values += (target - values) * fade**2 * (3 - 2 * fade)
    if np.ptp(fitted) < max(1.2, 0.002 * w):
        if vertical:
            return None
        values[:] = target
    return strength.sum() / (1 + residual / radius), target, values


def _guides(ink, vertical):
    h, w = ink.shape
    if w < 100 or h < 50:
        return []
    step = max(6, round(w / 36))
    radius = int(np.clip(round(w / 114), 3, 14))
    columns = _peaks(ink, step, radius)
    candidates, used = [], set()
    for fraction in (0.5, 0.33, 0.67, 0.19, 0.81):
        index = round((len(columns) - 1) * fraction)
        for seed in columns[index]:
            if seed in used:
                continue
            before = _follow(columns, seed, index, -1, radius)
            after = _follow(columns, seed, index, 1, radius)
            trace = before[::-1] + [seed] + after
            curve = _curve(trace, ink, step, radius, vertical)
            if curve is not None:
                candidates.append(curve)
                used.update(trace)
    guides = []
    for _, target, values in sorted(candidates, key=lambda c: -c[0]):
        # Never reorder or intersect adjacent lines while flattening.
        if any(
            abs(target - t) < max(4 * radius, 0.054 * h)
            or np.min((values - v) * np.sign(target - t)) < 2 * radius
            for t, v in guides
        ):
            continue
        guides.append((target, values))
        if len(guides) == 12:
            break
    return sorted(guides, key=lambda g: g[0])


def _displacement(guides, shape):
    h, w = shape
    delta = np.zeros(shape, np.float32)
    if not guides:
        return delta
    targets = np.array([0, *(t for t, _ in guides), h - 1])
    offsets = np.stack([np.zeros(w), *(v - t for t, v in guides), np.zeros(w)])
    rows = np.arange(h)
    for x in range(w):
        delta[:, x] = np.interp(rows, targets, offsets[:, x])
    return delta


def line_offsets(image: np.ndarray) -> np.ndarray | None:
    """Return (dx, dy) from flat to photographed positions on a rectified preview."""
    gray = image if image.ndim == 2 else cv2.cvtColor(image, cv2.COLOR_BGR2GRAY)
    gray = gray.astype(np.float32)
    h, w = gray.shape
    r = int(np.clip(round(w / 65), 5, 24))
    background = cv2.blur(gray, (2 * r + 1, 2 * r + 1))
    ink = np.clip((background - gray - 10) / (0.33 * background + 1), 0, 1)
    rows, columns = _guides(ink, False), _guides(ink.T, True)
    if not rows and not columns:
        return None
    dy = _displacement(rows, (h, w))
    dx = _displacement(columns, (w, h)).T
    if rows and columns:
        y, x = np.indices((h, w), dtype=np.float32)
        dx = cv2.remap(dx, x, y + dy, cv2.INTER_LINEAR)
    if not (dx.any() or dy.any()):
        return None
    return np.stack((dx, dy), axis=-1)


def render_guided(image, matrix, size):
    """Compose line correction with the homography before sampling full resolution."""
    w, h = size
    scale = min(1, 1400 / max(w, h))
    pw, ph = max(2, round(w * scale)), max(2, round(h * scale))
    sx, sy = (w - 1) / (pw - 1), (h - 1) / (ph - 1)
    preview = cv2.warpPerspective(
        image,
        matrix @ np.diag([sx, sy, 1]),
        (pw, ph),
        flags=cv2.INTER_LINEAR | cv2.WARP_INVERSE_MAP,
        borderMode=cv2.BORDER_REPLICATE,
    )
    offsets = line_offsets(preview)
    if offsets is None:
        if size == (pw, ph):
            return preview
        return cv2.warpPerspective(
            image,
            matrix,
            size,
            flags=cv2.INTER_LINEAR | cv2.WARP_INVERSE_MAP,
            borderMode=cv2.BORDER_REPLICATE,
        )

    # Work in strips to bound temporary map storage for full-resolution photos.
    result = np.empty((h, w, *image.shape[2:]), image.dtype)
    offsets *= (sx, sy)
    for start in range(0, h, 256):
        stop = min(start + 256, h)
        grid = np.empty((stop - start, w, 2), np.float32)
        grid[:, :, 0] = np.arange(w)
        grid[:, :, 1] = np.arange(start, stop)[:, None]
        grid += cv2.remap(
            offsets,
            grid / np.float32([sx, sy]),
            None,
            cv2.INTER_LINEAR,
            borderMode=cv2.BORDER_REPLICATE,
        )
        source = cv2.perspectiveTransform(grid, matrix)
        result[start:stop] = cv2.remap(
            image,
            source,
            None,
            cv2.INTER_LINEAR,
            borderMode=cv2.BORDER_REPLICATE,
        )
    return result
