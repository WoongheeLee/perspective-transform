"""Rectify a document locally and save a new PNG."""

import argparse
from pathlib import Path

import cv2
import numpy as np

from .geometry import rectify


def main() -> None:
    parser = argparse.ArgumentParser(
        prog="python -m perspective_transform", description=__doc__
    )
    parser.add_argument("photo", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument(
        "--dewarp", action="store_true", help="Straighten text rows and vertical rules"
    )
    parser.add_argument(
        "--corners",
        type=float,
        nargs=8,
        metavar=("X1", "Y1", "X2", "Y2", "X3", "Y3", "X4", "Y4"),
        help="Override detection with pixel coordinates clockwise from top left",
    )
    args = parser.parse_args()
    if args.output.suffix.lower() != ".png":
        parser.error("Output must be a PNG file")

    try:
        # Let pathlib handle Unicode filenames on Windows.
        photo = cv2.imdecode(
            np.frombuffer(args.photo.read_bytes(), np.uint8), cv2.IMREAD_COLOR
        )
        if photo is None:
            parser.error("Cannot decode input image")
        corners = np.reshape(args.corners, (4, 2)) if args.corners else None
        result = rectify(photo, corners, dewarp=args.dewarp)
        ok, png = cv2.imencode(".png", result)
        if not ok:
            parser.error("Cannot encode PNG")
        args.output.parent.mkdir(parents=True, exist_ok=True)
        with args.output.open("xb") as stream:
            stream.write(png)
    except (OSError, ValueError, cv2.error) as error:
        parser.error(str(error))


if __name__ == "__main__":
    main()
