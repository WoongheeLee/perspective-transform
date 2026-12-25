import subprocess
import sys

import cv2
import numpy as np
import pytest

from perspective_transform import detect_corners, rectify


def test_hidden_corner_and_cropped_bottom():
    y, x = np.indices((870, 640))
    outside = (y < 50 + 0.05 * x) | (x < 85 - 0.09 * y) | (x > 540 + 0.08 * y)
    image = np.where(outside, 65, 218).astype(np.uint8)
    image[:160, :100] = 135
    expected = [[80, 54], [546, 77], [610, 869], [7, 869]]
    np.testing.assert_allclose(detect_corners(image), expected, atol=7)
    assert rectify(image).shape[1] < image.shape[1]


def test_no_visible_page_keeps_the_whole_image():
    image = np.full((320, 240, 3), 230, dtype=np.uint8)
    image[30::20, 20:220] = 25
    assert detect_corners(image) is None
    np.testing.assert_array_equal(rectify(image), image)


def test_identity_includes_last_row_and_column():
    image = np.arange(8 * 16, dtype=np.uint8).reshape(8, 16)
    output = rectify(image, [(0, 0), (15, 0), (15, 7), (0, 7)])
    np.testing.assert_array_equal(output, image)


def test_trapezoid_uses_longer_edges_and_maps_all_four_corners():
    y, x = np.indices((25, 30))
    image = np.stack([x, y, x + y], axis=-1).astype(np.uint8)
    corners = np.array([(5, 2), (23, 2), (28, 20), (1, 20)])
    output = rectify(image, corners)
    assert output.shape == (20, 28, 3)
    np.testing.assert_array_equal(
        output[[0, 0, -1, -1], [0, -1, -1, 0]], image[corners[:, 1], corners[:, 0]]
    )


@pytest.mark.parametrize(
    "corners",
    [
        [(0, 0), (9, 0), (9, 9)],
        [(0, 0), (np.nan, 0), (9, 9), (0, 9)],
        [(0, 0), (10, 0), (9, 9), (0, 9)],
        [(0, 0), (0, 9), (9, 9), (9, 0)],
        [(0, 0), (9, 9), (0, 9), (9, 0)],
        [(0, 0), (9, 0), (9, 0), (0, 9)],
    ],
)
def test_invalid_coordinates_are_rejected(corners):
    with pytest.raises(ValueError):
        rectify(np.zeros((10, 10), dtype=np.uint8), corners)


def test_cli_unicode_paths_and_no_overwrite(tmp_path):
    photo = tmp_path / "합성 문서.png"
    output = tmp_path / "결과" / "보정.png"
    image = np.arange(12 * 8 * 3, dtype=np.uint8).reshape(12, 8, 3)
    photo.write_bytes(cv2.imencode(".png", image)[1].tobytes())
    command = [sys.executable, "-m", "perspective_transform", str(photo)]
    corners = ["--corners", "1", "2", "6", "2", "6", "10", "1", "10"]
    subprocess.run([*command, str(output), *corners], check=True)
    result = cv2.imdecode(
        np.frombuffer(output.read_bytes(), np.uint8), cv2.IMREAD_COLOR
    )
    np.testing.assert_array_equal(result, image[2:11, 1:7])

    original = photo.read_bytes()
    in_place = subprocess.run(
        [*command, str(photo), *corners], check=False, capture_output=True
    )
    assert in_place.returncode == 2
    assert photo.read_bytes() == original
