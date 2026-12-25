"""Exercise the optional research packages with synthetic data and no model downloads."""

import numpy as np
import pytest

from perspective_transform import rectify


def test_ml_robust_top_edge_for_rectification():
    linear = pytest.importorskip("sklearn.linear_model")
    image = np.zeros((40, 64), dtype=np.uint8)
    image[5:36, 4:60] = 255
    x = np.arange(4, 60)
    y = image[:, x].argmax(axis=0)
    y[::5] += 12  # Simulate boundary detections landing on printed text.
    model = linear.RANSACRegressor(random_state=7, residual_threshold=1)
    model.fit(x[:, None], y)
    left, right = model.predict([[4], [59]])
    page = rectify(image, [(4, left), (59, right), (59, 35), (4, 35)])
    np.testing.assert_array_equal(page, image[5:36, 4:60])


def test_dl_training_step_on_rectified_page():
    torch = pytest.importorskip("torch")
    transforms = pytest.importorskip("torchvision.transforms.functional")
    image = np.full((48, 64), 255, dtype=np.uint8)
    image[16:18, 8:56] = 0
    page = rectify(image, [(4, 3), (59, 3), (62, 44), (1, 44)])
    batch = transforms.to_tensor(page).unsqueeze(0)

    # One CPU step checks the image-to-tensor path and gradient propagation.
    model = torch.nn.Conv2d(1, 1, 3, padding=1)
    optimizer = torch.optim.SGD(model.parameters(), lr=0.01)
    before = model.weight.detach().clone()
    loss = torch.nn.functional.binary_cross_entropy_with_logits(model(batch), 1 - batch)
    loss.backward()
    optimizer.step()
    assert torch.isfinite(loss) and torch.isfinite(model.weight).all()
    assert not torch.equal(before, model.weight)
