"""Estimate each page edge independently, including cropped photographs."""

import cv2
import numpy as np


def _edge(gray: np.ndarray):
    """Fit depth = slope * position + offset, looking inward from row 0."""
    depth, length = gray.shape
    x = np.rint(np.linspace(0.04, 0.96, 76) * (length - 1)).astype(int)
    d = max(2, round(depth * 0.003))
    rows = np.arange(d, round(depth * 0.37))
    samples = gray[:, x].astype(np.float32)
    jump = samples[rows + d] - samples[rows - d]
    offsets = np.arange(2 * d, 5 * d + 1)
    contrast = np.mean(
        [samples[rows + k] - samples[np.maximum(0, rows - k)] for k in offsets],
        axis=0,
    )
    paper = (samples[rows + d] + samples[rows + 2 * d] + samples[rows + 5 * d]) / 3
    dark = sum(samples[rows * k // 7] < paper - 16 for k in range(7))
    score = np.minimum(np.minimum(jump, 1.3 * contrast), 110)
    score *= 1 - 0.9 * rows[:, None] / depth
    score[(jump < 20) | (contrast < 23) | (dark < 5)] = 0
    keep = score.max(axis=0) > 17
    if keep.sum() < 17:
        return None
    x, y = x[keep], rows[score[:, keep].argmax(axis=0)]

    # Score all sufficiently separated pairs, then refit only their inliers.
    i, j = np.where(x[None, :] - x[:, None] >= 0.2 * length)
    if not len(i):
        return None
    slopes = (y[j] - y[i]) / (x[j] - x[i])
    predicted = y[i, None] + slopes[:, None] * (x - x[i, None])
    inliers = (np.abs(y - predicted) < 2.2 * d) & (np.abs(slopes[:, None]) <= 0.55)
    best = inliers[inliers.sum(axis=1).argmax()]
    if best.sum() < 17 or np.ptp(x[best]) < 0.23 * length:
        return None
    slope, intercept = np.polyfit(x[best], y[best], 1)
    return slope, intercept - d


def detect_corners(image: np.ndarray) -> np.ndarray | None:
    """Return clockwise page corners, or None when cropping is unreliable."""
    h, w = image.shape[:2]
    if min(h, w) < 96:
        return None
    scale = min(1, 1400 / max(w, h))
    preview = cv2.resize(image, None, fx=scale, fy=scale, interpolation=cv2.INTER_AREA)
    gray = preview if preview.ndim == 2 else preview[:, :, :3].min(axis=2)
    ph, pw = gray.shape
    if min(ph, pw) < 96:
        return None
    left, right = _edge(gray.T), _edge(gray.T[::-1])
    top, bottom = _edge(gray), _edge(gray[::-1])
    if sum(side is not None for side in (left, right, top, bottom)) < 2:
        return None

    def corner(right_side, bottom_side):
        a, b = (right if right_side else left) or (0, 0)
        c, d = (bottom if bottom_side else top) or (0, 0)
        if right_side:
            a, b = -a, pw - 1 - b
        if bottom_side:
            c, d = -c, ph - 1 - d
        x = (a * d + b) / (1 - a * c)
        return x, c * x + d

    points = np.array(
        [
            corner(False, False),
            corner(True, False),
            corner(True, True),
            corner(False, True),
        ]
    )
    points = np.clip(points, 0, [pw - 1, ph - 1])
    points = np.rint(points * [(w - 1) / (pw - 1), (h - 1) / (ph - 1)]).astype(
        np.float32
    )
    if (
        not cv2.isContourConvex(points)
        or cv2.contourArea(points, oriented=True) < w * h * 0.38
    ):
        return None
    return points
