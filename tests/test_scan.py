import numpy as np
import pytest

from perspective_transform import scan


@pytest.mark.parametrize("shape", [(128, 128), (1601, 1310)])
def test_shadows_are_flattened_and_ink_remains(shape):
    h, w = shape
    paper = np.broadcast_to(np.linspace(135, 220, w), (h, w)).astype(np.uint8)
    paper[16:-16, 42] = 20
    paper[16:-16, 55] = 115
    image = np.stack([paper] * 3, axis=-1)
    corrected = scan(image)
    assert corrected.dtype == np.uint8 and corrected.shape == shape
    assert corrected[h // 2, 42] < 30
    assert 30 < corrected[h // 2, 55] < 250
    assert corrected[h // 2, 30] > 248
    np.testing.assert_array_equal(image[:, :, 0], paper)


def test_small_black_page_has_no_zero_division():
    page = np.zeros((3, 3), np.uint8)
    np.testing.assert_array_equal(scan(page), page)
