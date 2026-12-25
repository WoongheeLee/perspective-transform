import struct
import zlib

import cv2
import numpy as np
import pytest

from perspective_transform.output import encode_png


@pytest.mark.parametrize("orientation", ["portrait", "landscape"])
def test_a4_size_margins_aspect_and_density(orientation):
    portrait = orientation == "portrait"
    image = np.zeros((120, 100) if portrait else (100, 120, 3), np.uint8)
    png = encode_png(image, orientation)
    assert png[37:41] == b"pHYs"
    assert struct.unpack_from(">IIB", png, 41) == (11811, 11811, 1)
    assert struct.unpack_from(">I", png, 50)[0] == zlib.crc32(png[37:50])
    page = cv2.imdecode(np.frombuffer(png, np.uint8), cv2.IMREAD_UNCHANGED)
    assert page.shape == ((3508, 2480) if portrait else (2480, 3508, 3))
    mask = page if portrait else page[:, :, 0].T
    assert np.all(mask[:, :60] == 255) and np.all(mask[:, -60:] == 255)
    assert np.all(mask[:338] == 255) and np.all(mask[-338:] == 255)
    assert np.all(mask[338:-338, 60:-60] == 0)
