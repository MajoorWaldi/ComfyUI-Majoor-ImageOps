"""Matte operations on [B,H,W] masks."""
from __future__ import annotations

import torch
import torch.nn.functional as F

from .filters import gaussian_blur


def grow(matte: torch.Tensor, pixels: int) -> torch.Tensor:
    """Dilate by `pixels`, or erode when negative."""
    if pixels == 0:
        return matte
    sign = 1.0 if pixels > 0 else -1.0
    x = matte.unsqueeze(1) * sign
    for _ in range(abs(pixels) // 8):
        x = F.max_pool2d(x, 17, stride=1, padding=8)
    rest = abs(pixels) % 8
    if rest:
        x = F.max_pool2d(x, rest * 2 + 1, stride=1, padding=rest)
    return x.squeeze(1) * sign


def feather(matte: torch.Tensor, radius: int) -> torch.Tensor:
    return gaussian_blur(matte.unsqueeze(-1), radius)[..., 0].clamp(0.0, 1.0)


def levels(matte: torch.Tensor, black: float, white: float) -> torch.Tensor:
    """Clip the matte: `black` and below become 0, `white` and above 1."""
    return ((matte - black) / max(1e-6, white - black)).clamp(0.0, 1.0)


def smoothstep(low, high, x: torch.Tensor) -> torch.Tensor:
    t = ((x - low) / (high - low)).clamp(0.0, 1.0)
    return t * t * (3.0 - 2.0 * t)
