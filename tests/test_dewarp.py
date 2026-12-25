import numpy as np
import pytest

from perspective_transform import rectify
from perspective_transform.dewarp import line_offsets


def bent_rows():
    y, x = np.indices((870, 640))
    base = np.rint(y - 28 * np.sin((x - 25) * np.pi / 590))
    ink = (x >= 22) & (x <= 618) & (base >= 65) & (base <= 810)
    ink &= (base % 55 < 10) & (x % 17 > 4) & (x % 100 > 6)
    return np.where(ink, 22, 240).astype(np.uint8)


def spread(image):
    deviations = []
    for row in range(165, 661, 55):
        y, x = np.where(image[row - 5 : row + 44, 32:-32] < 105)
        counts = np.bincount(x)
        visible = counts > 0
        assert visible.sum() > 200
        centers = np.bincount(x, weights=y)[visible] / counts[visible]
        deviations.extend(centers - centers.mean())
    return np.std(deviations)


def test_curved_rows():
    image = bent_rows()
    fixed = rectify(image, dewarp=True)
    assert fixed.shape == image.shape
    assert spread(fixed) < 0.25 * spread(image)
    offsets = line_offsets(image)
    assert np.min(1 + np.diff(offsets[:, :, 1], axis=0)) > 0
    assert np.all(offsets[[0, -1], :, 1] == 0)


def test_vertical_table_border():
    y, x = np.indices((870, 640))
    ink = np.abs(x - 213 - 15 * np.sin(np.pi * y / 870)) < 1.4
    image = np.where(ink, 16, 238).astype(np.uint8)
    output = rectify(image, dewarp=True)

    def column_spread(page):
        rows, cols = np.where(page[40:-40] < 127)
        counts = np.bincount(rows, minlength=len(page) - 80)
        assert np.all(counts > 0)
        return np.std(np.bincount(rows, weights=cols) / counts)

    assert column_spread(output) < 0.25 * column_spread(image)


@pytest.mark.parametrize("height,width", [(22, 20), (650, 450), (1650, 1500)])
def test_no_guides_keeps_perspective_result(height, width):
    _, x = np.indices((height, width))
    page = np.uint8(140 + x * 80 / width)
    corners = [(3, 1), (width - 1, 0), (width - 1, height - 1), (0, height - 1)]
    np.testing.assert_array_equal(
        rectify(page, corners, dewarp=True), rectify(page, corners)
    )


def test_scaled_color_preview_with_offset():
    image = np.repeat(np.repeat(bent_rows(), 2, axis=0), 2, axis=1)
    full = np.pad(image, 10)
    corners = [(10, 10), (1289, 10), (1289, 1749), (10, 1749)]
    result = rectify(np.stack([full] * 3, axis=-1), corners, dewarp=True)
    assert result.shape == (1740, 1280, 3)
    assert spread(result[::2, ::2, 0]) < 2
