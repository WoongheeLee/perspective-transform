"""Rectify a document locally and save a new PNG."""

import argparse
import sys
from pathlib import Path

import cv2
import numpy as np

from .curl import detect_curl
from .geometry import rectify
from .output import encode_png
from .scan import scan


def main() -> None:
    parser = argparse.ArgumentParser(
        prog="python -m perspective_transform", description=__doc__
    )
    parser.add_argument("photo", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument(
        "--a4", choices=("portrait", "landscape"), help="Fit on A4 at 300 dpi"
    )
    parser.add_argument(
        "--scan", action="store_true", help="Reduce shadows and save in grayscale"
    )
    parser.add_argument(
        "--rotate",
        type=int,
        default=0,
        choices=(0, 90, 180, 270),
        help="Clockwise rotation before detection",
    )
    parser.add_argument(
        "--curl",
        type=float,
        nargs="?",
        const=0.88,
        default=0,
        metavar="STRENGTH",
        help="Correct an upper-left curl (0 to 1, default 0.88 when enabled)",
    )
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
    if not 0 <= args.curl <= 1:
        parser.error("--curl strength must be between 0 and 1")

    try:
        # Let pathlib handle Unicode filenames on Windows.
        photo = cv2.imdecode(
            np.frombuffer(args.photo.read_bytes(), np.uint8), cv2.IMREAD_COLOR
        )
        if photo is None:
            parser.error("Cannot decode input image")
        if args.rotate:
            photo = np.ascontiguousarray(np.rot90(photo, -(args.rotate // 90)))
        if args.curl:
            curl = detect_curl(photo)
            if curl is None:
                print(
                    "No reliable curled corner found. Skipping curl correction.",
                    file=sys.stderr,
                )
            else:
                photo = curl.apply(photo, args.curl)
        corners = np.reshape(args.corners, (4, 2)) if args.corners else None
        result = rectify(photo, corners, dewarp=args.dewarp)
        if args.scan:
            result = scan(result)
        png = encode_png(result, args.a4)
        args.output.parent.mkdir(parents=True, exist_ok=True)
        with args.output.open("xb") as stream:
            stream.write(png)
    except (OSError, ValueError, cv2.error) as error:
        parser.error(str(error))


if __name__ == "__main__":
    main()
