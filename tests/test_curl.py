import numpy as np
import pytest

from perspective_transform import detect_curl


def curled():
    # Same blank sheet and overlap as paper-curl.test.js.
    y, x = np.indices((800, 600))
    s = x - y
    top = 42 + 0.00077 * np.maximum(0, 225 - s) ** 2
    side = 76 + 0.00067 * np.maximum(0, 230 + s) ** 2
    p = np.where(s < -45, side - s, np.where(s > 99, top + s, 168 - 0.11 * s))
    behind = (s > -45) & (s < 99) & (x + y < p - 1)
    return np.where(x + y > p, 202, np.where(behind, 106, 7)).astype(np.uint8)


def test_flat_sheets():
    page = np.full((800, 600), 211, np.uint8)
    assert detect_curl(page) is None
    page[:, :64] = 8
    page[:40, :] = 8
    assert detect_curl(page) is None


def test_correction_uses_both_edges_without_folding():
    page = curled()
    fit = detect_curl(page)
    assert fit is not None and not fit.cropped_top
    assert np.min(1 + np.diff(fit.dx) + fit.mu * np.diff(fit.dy)) >= 0.08
    np.testing.assert_array_equal(fit.apply(page, 0), page)
    fixed = fit.apply(page)
    np.testing.assert_array_equal(fixed[-300:], page[-300:])
    for region in (np.s_[130:260, :], np.s_[:, 150:260]):
        direction = 0 if region[0].start is None else 1
        before = np.argmax(page[region] > 155, axis=direction)
        after = np.argmax(fixed[region] > 155, axis=direction)
        assert 0 < after.min() and after.std() < 0.6 * before.std()
    with pytest.raises(ValueError):
        fit.apply(page, 1.2)


def test_manual_anchors_and_cropped_top():
    page = curled()
    anchors = [[38, 368], [50, 109], [125, 33], [351, 21]]
    assert detect_curl(page, anchors) is not None
    assert detect_curl(page, anchors[::-1]) is None
    cropped = np.stack([page[25:]] * 3, axis=-1)
    fit = detect_curl(cropped)
    assert fit is not None and fit.cropped_top
    fixed = fit.apply(cropped)
    assert fixed.shape == cropped.shape
    np.testing.assert_array_equal(fixed[-100:], cropped[-100:])
