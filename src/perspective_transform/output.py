"""PNG export for original dimensions or a 300 dpi A4 sheet."""

import struct
import zlib

import cv2
import numpy as np


def _a4(image, orientation):
    if orientation not in ("portrait", "landscape"):
        raise ValueError("A4 orientation must be portrait or landscape")
    w, h = (2480, 3508) if orientation == "portrait" else (3508, 2480)
    # Round up 5 mm at 300 dpi to 60 pixels per side.
    margin = 60
    height, width = image.shape[:2]
    scale = min((w - 2 * margin) / width, (h - 2 * margin) / height)
    rw, rh = max(1, round(width * scale)), max(1, round(height * scale))
    x, y = (w - rw) // 2, (h - rh) // 2
    page = np.full((h, w, *image.shape[2:]), 255, dtype=image.dtype)
    interpolation = cv2.INTER_AREA if scale < 1 else cv2.INTER_LINEAR
    page[y : y + rh, x : x + rw] = cv2.resize(
        image, (rw, rh), interpolation=interpolation
    )
    return page


def encode_png(image: np.ndarray, a4: str | None = None) -> bytes:
    """Encode BGR or grayscale pixels, tagging A4 with pixels per metre."""
    ok, encoded = cv2.imencode(".png", _a4(image, a4) if a4 else image)
    if not ok:
        raise ValueError("Cannot encode PNG")
    png = encoded.tobytes()
    if not a4:
        return png

    # OpenCV supplies the PNG chunks. Set one pHYs chunk right after IHDR.
    ppm = round(300 / 0.0254)
    density = struct.pack(">4sIIB", b"pHYs", ppm, ppm, 1)
    chunk = struct.pack(">I", 9) + density + struct.pack(">I", zlib.crc32(density))
    parts = [png[:33], chunk]
    cursor = 33
    while cursor < len(png):
        length = struct.unpack_from(">I", png, cursor)[0]
        end = cursor + 12 + length
        if png[cursor + 4 : cursor + 8] != b"pHYs":
            parts.append(png[cursor:end])
        cursor = end
    return b"".join(parts)
