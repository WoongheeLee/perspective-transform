"""Four-corner baseline matching the browser's original-size page mode."""

import cv2
import numpy as np
from numpy.typing import ArrayLike

from .corners import detect_corners
from .dewarp import render_guided


def rectify(
    image: np.ndarray, corners: ArrayLike | None = None, *, dewarp: bool = False
) -> np.ndarray:
    """Use TL, TR, BR, BL coordinates or detect them and keep the frame on failure."""
    if image.ndim not in (2, 3) or min(image.shape[:2]) < 2:
        raise ValueError("Expected a grayscale or color image at least 2 by 2 pixels")
    height, width = image.shape[:2]
    if corners is None:
        corners = detect_corners(image)
        if corners is None:
            if dewarp:
                return render_guided(image, np.eye(3), (width, height))
            return image.copy()
    points = np.asarray(corners, dtype=np.float32)
    if points.shape != (4, 2) or not np.isfinite(points).all():
        raise ValueError("Expected four finite (x, y) corners")
    if (points < 0).any() or (points > [width - 1, height - 1]).any():
        raise ValueError("Corners must be inside the image")
    if not cv2.isContourConvex(points) or cv2.contourArea(points, oriented=True) <= 0:
        raise ValueError("Expected a convex page in clockwise order from the top left")

    # Opposite edges include both endpoint pixels. Match Math.round in script.js.
    edges = np.linalg.norm(
        np.roll(points.astype(np.float64), -1, axis=0) - points, axis=1
    )
    w = max(2, int(max(edges[0], edges[2]) + 1.5))
    h = max(2, int(max(edges[1], edges[3]) + 1.5))
    rectangle = np.float32([[0, 0], [w - 1, 0], [w - 1, h - 1], [0, h - 1]])
    # As in Dewarp.render, map output pixels back to the input photograph.
    matrix = cv2.getPerspectiveTransform(rectangle, points)
    if dewarp:
        return render_guided(image, matrix, (w, h))
    return cv2.warpPerspective(
        image,
        matrix,
        (w, h),
        flags=cv2.INTER_LINEAR | cv2.WARP_INVERSE_MAP,
        borderMode=cv2.BORDER_REPLICATE,
    )
