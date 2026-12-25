"""Grayscale scan with a spatially varying paper brightness estimate."""

import cv2
import numpy as np


def scan(image: np.ndarray) -> np.ndarray:
    """Lighten shadows without binarizing faint writing. Color inputs use BGR."""
    gray = image if image.ndim == 2 else cv2.cvtColor(image, cv2.COLOR_BGR2GRAY)
    h, w = gray.shape
    # Limit the percentile calculation to a preview, keeping all ink at full size.
    ratio = min(1, 1200 / max(w, h))
    size = max(1, round(w * ratio)), max(1, round(h * ratio))
    preview = cv2.resize(gray, size, interpolation=cv2.INTER_AREA)
    step = max(5, round(size[0] / 100))
    radius = 2 * step
    side = 2 * radius + 1
    padded = np.pad(preview, radius + step, mode="reflect")
    windows = np.lib.stride_tricks.sliding_window_view(padded, (side, side))
    samples = windows[step::step, step::step]
    # The bright 78th percentile is less sensitive to printed strokes than the mean.
    rank = int(side * side * 0.78)
    tiles = samples.reshape(*samples.shape[:2], -1)
    tiles.partition(rank, axis=-1)
    grid = np.maximum(42, tiles[:, :, rank]).astype(np.float32)
    background = cv2.resize(
        grid,
        (grid.shape[1] * step, grid.shape[0] * step),
        interpolation=cv2.INTER_LINEAR,
    )
    half = step // 2
    background = background[half : half + size[1], half : half + size[0]]
    background = cv2.resize(background, (w, h), interpolation=cv2.INTER_LINEAR)
    darkness = np.maximum(0, 0.965 - gray / background)
    return np.clip(255 - 255 * 1.65 * darkness, 0, 255).astype(np.uint8)
