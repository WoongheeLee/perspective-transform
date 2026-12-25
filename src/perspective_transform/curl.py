"""Single-axis correction for a curled upper-left corner, following paper-curl.js.

Internally the photo width is 3000 units. The diagonal section parameter
x + mu*y is an image coordinate, not a recovered 3D depth.
"""

from dataclasses import dataclass

import cv2
import numpy as np


def _sample(gray, x, y):
    return cv2.remap(gray, x.astype(np.float32), y.astype(np.float32), cv2.INTER_LINEAR)


def _outline(gray, anchors=None):
    # Trace the dark-to-light transition along p=x+y as t=x-y increases.
    scale = gray.shape[1] / 3000
    if anchors is None:
        step, dp, span, radius = 10, 4, 610, 3
        start, stop = -min(1650, round(gray.shape[0] / scale * 0.61)), 1650
    else:
        step, dp, span, radius = 8, 2, 160, 5
        axis = anchors[:, 0] - anchors[:, 1]
        start, stop = axis[0], axis[-1]
    t = np.linspace(start, stop, round((stop - start) / step) + 1)
    estimate = (
        span + np.abs(t) if anchors is None else np.interp(t, axis, anchors.sum(1))
    )
    base = np.floor(estimate / dp + 0.5).astype(int) - span // dp
    p = (base[:, None] + np.arange(2 * span // dp + 1)) * dp
    x, y = (p + t[:, None]) / 2, (p - t[:, None]) / 2

    def sample(r, k=0):
        return _sample(gray, (x + r + k) * scale, (y + r - k) * scale)

    def side(sign):
        near = (sample(2.1 * sign) + sample(3 * sign, -1.5) + sample(2 * sign, 1.5)) / 3
        far = (sample(10 * sign) + sample(8 * sign, -3) + sample(8 * sign, 3)) / 3
        return near, far

    a, before = side(-1)
    b, after = side(1)
    inner = np.clip((b - a) / (np.maximum(25, b) + 10), 0, 1)
    outer = np.clip((after - before) / (np.maximum(35, after) + 10), -0.4, 1)
    quality = 1.5 * inner + 0.75 * outer
    if anchors is None:
        penalty = 0.12 * (p - np.abs(t[:, None])) / (2 * span)
    else:
        distance = np.min(np.abs(t[:, None] - axis), axis=1)
        sigma = np.minimum(98, 24 + 0.21 * distance)
        penalty = 0.34 * ((p - estimate[:, None]) / sigma[:, None]) ** 2
    scores = np.where((x <= 3) | (y <= 3), -4, quality) - penalty

    # Dynamic programming in the moving search window. Retain predecessor indices.
    n = scores.shape[1]
    prev = np.zeros(scores.shape, np.int32)
    delta = np.arange(-radius, radius + 1)[:, None]
    jumps = np.arange(n) + delta
    smooth = 0.16 * (delta * dp / step) ** 2
    for i in range(1, len(t)):
        source = jumps + base[i] - base[i - 1]
        candidates = np.where(
            (source >= 0) & (source < n),
            scores[i - 1, source.clip(0, n - 1)] - smooth,
            -1e10,
        )
        best = candidates.argmax(axis=0)
        prev[i] = source[best, np.arange(n)].clip(0, n - 1)
        scores[i] += candidates[best, np.arange(n)]
    path = np.empty(len(t), int)
    path[-1] = scores[-1].argmax()
    for i in range(len(t) - 1, 0, -1):
        path[i - 1] = prev[i, path[i]]
    indices = (np.arange(len(t)), path)
    return t, p[indices], quality[indices]


def _smooth(axis, values, target, radius):
    """Gaussian weighted local linear regression along a boundary or section."""
    u = (axis - np.asarray(target)[..., None]) / np.asarray(radius)[..., None]
    weight = np.exp(-0.5 * u**2) * (np.abs(u) <= 3.5)
    a, b, c = weight.sum(-1), (weight * u).sum(-1), (weight * u**2).sum(-1)
    denom = a * c - b**2
    num = (weight * values).sum(-1) * c - (weight * u * values).sum(-1) * b
    return np.where(
        denom > 1e-7, num / np.maximum(denom, 1e-7), np.interp(target, axis, values)
    )


def _anchors(gray):
    t, p, quality = _outline(gray)
    scale = gray.shape[1] / 3000
    x, y = (p + t) / 2, (p - t) / 2
    outer = np.mean(
        [_sample(gray, (x - d) * scale, (y - d) * scale).ravel() for d in (12, 20, 32)],
        axis=0,
    )
    # The middle segment should have another sheet behind it, with dark background
    # along the straight edges on either side.
    overlap = t[outer > 48]
    groups = np.split(overlap, np.flatnonzero(np.diff(overlap) > 105) + 1)
    group = max(
        (g for g in groups if len(g) >= 16 and g[0] < 150 and g[-1] > -150),
        key=len,
        default=None,
    )
    strong = (quality > 1.15) & (outer < 48)
    left = t[strong & (t < -450) & (2 * x > 49)]
    if group is None or not len(left):
        return None
    top = t[strong & (t > group[-1] + 45)]
    missing = len(top) < 30
    if missing:
        turn = np.clip(min(group[-1] - 80, _smooth(t, p, 0, 35) - 240), 180, 585)
        end = _smooth(t, p, turn, 32) - 14
    else:
        turn, end = group[-1] - 28, top[-1]
    u = np.array([left[0], group[0] - 22, turn, end])
    v = _smooth(t, p, u, 36)
    points = np.column_stack(((v + u) / 2, (v - u) / 2))
    if missing:
        points[-1] = [end + 8, 8]
    return points, missing


@dataclass
class Curl:
    """Inverse sampling offsets in units of 1/3000 of image width."""

    mu: float
    origin: float
    dx: np.ndarray
    dy: np.ndarray
    cropped_top: bool

    def apply(self, image: np.ndarray, strength: float = 0.88) -> np.ndarray:
        if not 0 <= strength <= 1:
            raise ValueError("Curl strength must be between 0 and 1")
        if strength == 0:
            return image.copy()
        h, w = image.shape[:2]
        scale = w / 3000
        limit = (self.origin + len(self.dx)) * scale
        height = min(h, int(np.ceil(limit / self.mu)))
        width = min(w, int(np.ceil(limit)))
        axis = np.arange(len(self.dx))
        output = image.copy()
        for start in range(0, height, 256):
            stop = min(start + 256, height)
            end = min(width, int(np.ceil(limit - self.mu * start)))
            y = np.arange(start, stop)[:, None]
            x = np.arange(end)
            s = (x + self.mu * y) / scale - self.origin
            u = x + scale * strength * np.interp(s, axis, self.dx, right=0)
            v = y + scale * strength * np.interp(s, axis, self.dy, right=0)
            if self.cropped_top:
                v = y + (v - y) * np.minimum(1, y / (145 * scale))
            valid = (
                (u >= 0) & (v >= 0) & (u < w - 1) & (v < h - 1) & (s < len(axis) - 1)
            )
            sampled = _sample(image, u, v)
            output[start:stop, :end][valid] = sampled[valid]
        return output


def _fit(t, p, left, top, missing):
    x, y = (p + t) / 2, (p - t) / 2
    # Extrapolate straight portions of the left and top edges to their intersection.
    ends = t <= left
    start = t >= top
    n = int(np.ceil(ends.sum() * 0.29))
    m = int(np.ceil(start.sum() * 0.35))
    if np.ptp(y[:n]) < 1 or (not missing and np.ptp(x[-m:]) < 1):
        return None
    b, xx = np.polyfit(y[:n], x[:n], 1)
    a, yy = (0, 0) if missing else np.polyfit(x[-m:], y[-m:], 1)
    if abs(a) > 0.45 or abs(b) > 0.48:
        return None
    x0 = (xx + b * yy) / (1 - b * a)
    y0 = yy + a * x0
    turns = np.array([left, top])
    boundary = _smooth(t, p, turns, 28)
    xl, xt = (boundary + turns) / 2
    yl, yt = (boundary - turns) / 2
    if yl <= yt or xt <= xl:
        return None
    mu = np.clip((xt - xl) / (yl - yt), 0.68, 1.36)
    origin = x0 + mu * y0
    kl, kt = b / (mu + b), 1 / (1 + mu * a)
    z = x + mu * y
    zmin = xl + mu * yl
    zmax = z[ends].max() if missing else z[ends | start].max()
    if kt - kl < 0.5 or zmax - zmin < 160:
        return None
    sections = np.arange(zmin, zmax + 160, 5)

    def side(mask, slope):
        indices = np.flatnonzero(mask)
        order = indices[np.argsort(z[indices])]
        r = np.clip((sections - zmin) * 0.28 + 9, 11, 56)
        actual = _smooth(z[order], x[order], sections, r)
        return np.where(
            sections > z[order[-1]], x0 + slope * (sections - origin), actual
        )

    l = side(ends, kl)
    if missing:
        # A cropped top supplies no second width measurement.
        factor = 1 - kl * (1 + 0.95 * mu)
        if abs(factor) < 1e-6:
            return None
        dx = (l - x0 - kl * (sections - origin)) / factor
        dy = dx * 0.95
        s = sections - origin - dx - mu * dy
    else:
        s = (side(start, kt) - l) / (kt - kl)
        dx = l - (x0 + kl * s)
        dy = (sections - origin - s - dx) / mu

    keep = np.r_[True, s[1:] > np.maximum.accumulate(s[:-1]) + 0.01]
    s, dx, dy = s[keep], dx[keep], dy[keep]
    if (
        len(s) < 8
        or s[0] < 0
        or s[-1] > 6500
        or not 20 <= np.hypot(dx[0], dy[0]) <= 650
    ):
        return None
    k = np.arange(np.ceil(s[-1]) + 1)
    # Regress at the knots, then interpolate; bound memory independently of image size.
    extra = np.maximum(s[0] - k, 0) * 0.38
    dx = np.interp(k, s, _smooth(s, dx, s, 35)) + extra
    dy = np.interp(k, s, _smooth(s, dy, s, 35)) + extra / mu
    jac = 1 + np.diff(dx) + mu * np.diff(dy)
    if not np.isfinite(jac).all() or jac.min() < 0.08:
        return None
    return Curl(mu, origin, dx, dy, missing)


def detect_curl(image: np.ndarray, anchors=None, *, cropped_top=False) -> Curl | None:
    """Fit one upper-left curl, with optional four edge anchors in image pixels."""
    h, w = image.shape[:2]
    if min(w, h) < 130:
        return None
    gray = image if image.ndim == 2 else cv2.cvtColor(image, cv2.COLOR_BGR2GRAY)
    gray = gray.astype(np.float32)
    if anchors is None:
        found = _anchors(gray)
        if found is None:
            return None
        anchors, cropped_top = found
    else:
        anchors = np.asarray(anchors, dtype=float) * (3000 / w)
    if (
        anchors.shape != (4, 2)
        or not np.isfinite(anchors).all()
        or (anchors < 0).any()
        or (anchors >= [3000, 3000 * h / w]).any()
    ):
        return None
    axis = anchors[:, 0] - anchors[:, 1]
    if (np.diff(axis) < [290, 150, 50 if cropped_top else 290]).any():
        return None
    t, p, quality = _outline(gray, anchors)
    if (quality > 0.52).mean() < 0.48:
        return None
    _, left, top, end = axis
    mid = (t >= left) & (t <= top)
    q = _smooth(t, p, t, np.where(mid, 35, 22))
    p = np.where(mid, _smooth(t, q, t, 39), q)
    if cropped_top:
        p[t > top] = np.interp(
            t[t > top], [top, end], [_smooth(t, q, top, 39), anchors[-1].sum()]
        )
        p -= 9 * np.clip((t - left) / (top - left), 0, 1)
    return _fit(t, p, left, top, cropped_top)
