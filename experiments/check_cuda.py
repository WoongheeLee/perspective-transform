"""Check gradients of an inverse sampling grid on a synthetic document."""

import numpy as np
import torch
from torch.nn.functional import affine_grid, grid_sample

from perspective_transform import rectify


def main() -> None:
    if not torch.cuda.is_available():
        raise SystemExit("CUDA is unavailable in this environment.")
    sheet = np.full((96, 80), 255, dtype=np.uint8)
    sheet[12:82:9, 12:68] = 0
    corners = [(8, 4), (71, 4), (74, 91), (5, 91)]
    page = torch.from_numpy(rectify(sheet, corners)).to("cuda", torch.float32) / 255
    page = page[None, None]
    matrix = torch.eye(2, 3, device="cuda")[None]
    grid = affine_grid(matrix, page.shape, align_corners=False)
    shift = torch.tensor(1 / page.shape[-2], device="cuda", requires_grad=True)
    sample = grid_sample(
        page,
        grid + torch.stack((torch.zeros_like(shift), shift)),
        padding_mode="border",
        align_corners=False,
    )
    loss = (sample - page).square().mean()
    loss.backward()
    if not torch.isfinite(shift.grad) or shift.grad.abs() == 0:
        raise RuntimeError("Expected a finite, nonzero sampling gradient")
    print(f"{torch.cuda.get_device_name(0)} | torch {torch.__version__}")
    print(f"Vertical shift gradient: {shift.grad.item():.6f}")


if __name__ == "__main__":
    main()
