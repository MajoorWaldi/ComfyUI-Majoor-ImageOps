"""Mask contract shared by every node.

Filters read `mask` as an effect mask: 0 keeps the source, 1 shows the result.
Geometry nodes read it as a matte that travels with the image. The mask output is
the connected mask, or the image alpha when none is connected.
"""
from __future__ import annotations

import torch

from .alpha import alpha_mask, split_rgba, unpremultiply
from .batch import cycle_to_length
from .params import true_frames

_EPS = 1e-6


def resize_mask(mask: torch.Tensor, height: int, width: int) -> torch.Tensor:
    if mask.shape[-2:] == (height, width):
        return mask
    shrink = height < mask.shape[-2] or width < mask.shape[-1]
    return torch.nn.functional.interpolate(
        mask.unsqueeze(1), size=(height, width), mode="bilinear", align_corners=False, antialias=shrink
    ).squeeze(1)


def prepare_mask(mask: torch.Tensor | None, batch: int, height: int, width: int, invert=False) -> torch.Tensor | None:
    """Fit a MASK to [batch,height,width] in [0,1], cycling shorter clips."""
    if mask is None:
        return None
    if mask.ndim == 2:
        mask = mask.unsqueeze(0)
    mask = resize_mask(mask.float(), height, width).clamp(0.0, 1.0)
    return invert_frames(cycle_to_length(mask, batch), invert)


def invert_frames(mask: torch.Tensor, invert) -> torch.Tensor:
    positions = true_frames(invert, range(mask.shape[0]))
    if len(positions) == mask.shape[0]:
        return 1.0 - mask
    if positions:
        mask = mask.clone()
        mask[positions] = 1.0 - mask[positions]
    return mask


def output_mask(mask: torch.Tensor | None, image: torch.Tensor, invert=False) -> torch.Tensor:
    return mask if mask is not None else invert_frames(alpha_mask(image), invert)


def apply_mask_mix(source: torch.Tensor, processed: torch.Tensor, mask: torch.Tensor | None, mix: float | torch.Tensor = 1.0) -> torch.Tensor:
    """Dissolve source -> processed by mask * mix, on premultiplied color when alpha changes."""
    weight = mix if mask is None else (mask.unsqueeze(-1) if mask.ndim == 3 else mask) * mix
    if not torch.is_tensor(weight):
        if weight >= 1.0:
            return processed
        if weight <= 0.0:
            return source
    source_rgb, source_alpha = split_rgba(source)
    rgb, alpha = split_rgba(processed)
    straight = source_rgb + (rgb - source_rgb) * weight
    if source_alpha is None and alpha is None:
        return straight
    source_alpha = torch.ones_like(source_rgb[..., :1]) if source_alpha is None else source_alpha
    alpha = torch.ones_like(rgb[..., :1]) if alpha is None else alpha
    out_alpha = source_alpha + (alpha - source_alpha) * weight
    premultiplied = source_rgb * source_alpha + (rgb * alpha - source_rgb * source_alpha) * weight
    out_rgb = torch.where((source_alpha == alpha) | (out_alpha <= _EPS), straight, unpremultiply(premultiplied, out_alpha))
    return torch.cat([out_rgb, out_alpha], dim=-1)
