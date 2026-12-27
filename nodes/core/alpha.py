"""Alpha contract: node sockets carry straight RGB(A), filters and warps work premultiplied.

RGB is scene-referred and never clamped; alpha always stays in [0, 1].
"""
from __future__ import annotations

import torch

_EPS = 1e-6


def split_rgba(image: torch.Tensor) -> tuple[torch.Tensor, torch.Tensor | None]:
    if image.shape[-1] >= 4:
        return image[..., :3], image[..., 3:4]
    return image[..., :3], None


def premultiply(rgb: torch.Tensor, alpha: torch.Tensor | None) -> torch.Tensor:
    return rgb if alpha is None else rgb * alpha


def unpremultiply(rgb: torch.Tensor, alpha: torch.Tensor | None, eps: float = _EPS) -> torch.Tensor:
    """Back to straight RGB; pixels without coverage become black."""
    if alpha is None:
        return rgb
    visible = alpha > eps
    return torch.where(visible, rgb / torch.where(visible, alpha, torch.ones_like(alpha)), torch.zeros_like(rgb))


def replace_alpha(image: torch.Tensor, alpha: torch.Tensor) -> torch.Tensor:
    return torch.cat((image[..., :3], alpha.clamp(0.0, 1.0)), dim=-1)


def ensure_rgba(image: torch.Tensor) -> torch.Tensor:
    if image.shape[-1] >= 4:
        return image[..., :4]
    return torch.cat([image[..., :3], torch.ones_like(image[..., :1])], dim=-1)


def alpha_mask(image: torch.Tensor) -> torch.Tensor:
    """[B,H,W] coverage of an image, opaque when it has no alpha channel."""
    if image.shape[-1] >= 4:
        return image[..., 3].clamp(0.0, 1.0)
    return torch.ones_like(image[..., 0])


def on_premultiplied(image: torch.Tensor, process) -> torch.Tensor:
    """Run a spatial `process` on premultiplied channels so hidden colors never bleed into edges."""
    rgb, alpha = split_rgba(image)
    if alpha is None:
        return process(rgb)
    alpha = alpha.clamp(0.0, 1.0)
    out = process(torch.cat([rgb * alpha, alpha], dim=-1))
    out_alpha = out[..., 3:4].clamp(0.0, 1.0)
    return torch.cat([unpremultiply(out[..., :3], out_alpha), out_alpha], dim=-1)
