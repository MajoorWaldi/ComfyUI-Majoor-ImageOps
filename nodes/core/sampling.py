"""Resampling and warping on [B,H,W,C] tensors.

Positions are continuous pixel coordinates: the image spans [0, W] x [0, H] and
pixel i is centered at i + 0.5. Transforms are 3x3 matrices in those pixels, so
rotations stay rigid on non-square images. Alpha is sampled premultiplied.
"""
from __future__ import annotations

import torch
import torch.nn.functional as F

from .alpha import ensure_rgba, on_premultiplied, unpremultiply
from .color import hex_to_rgb, linear_to_srgb, srgb_to_linear

FILTERS = ("nearest", "bilinear", "bicubic")
_PADDING = {"expand": "border", "mirror": "reflection"}


def resize(image: torch.Tensor, width: int, height: int, mode: str = "bicubic") -> torch.Tensor:
    """Resize any channel count; minification is anti-aliased."""
    if image.shape[1:3] == (height, width):
        return image
    options = {} if mode == "nearest" else {"align_corners": False, "antialias": True}
    if mode == "nearest":
        mode = "nearest-exact"
    return F.interpolate(image.movedim(-1, 1), size=(height, width), mode=mode, **options).movedim(1, -1)


def resize_image(image: torch.Tensor, width: int, height: int, mode: str = "bicubic") -> torch.Tensor:
    """Resize straight RGB(A) through premultiplied alpha."""
    if image.shape[1:3] == (height, width):
        return image
    return on_premultiplied(image, lambda x: resize(x, width, height, mode))


def in_linear_light(image: torch.Tensor, process, enabled: bool = True) -> torch.Tensor:
    """Run `process` on linear RGB, leaving the alpha channel alone."""
    if not enabled:
        return process(image)
    out = process(torch.cat([srgb_to_linear(image[..., :3]), image[..., 3:]], dim=-1))
    return torch.cat([linear_to_srgb(out[..., :3]), out[..., 3:]], dim=-1)


def pixel_grid(height: int, width: int, reference: torch.Tensor) -> tuple[torch.Tensor, torch.Tensor]:
    """x and y pixel-center coordinates, each [H,W]."""
    y = torch.arange(height, device=reference.device, dtype=reference.dtype) + 0.5
    x = torch.arange(width, device=reference.device, dtype=reference.dtype) + 0.5
    y, x = torch.meshgrid(y, x, indexing="ij")
    return x, y


def sample_at(image: torch.Tensor, x: torch.Tensor, y: torch.Tensor, mode: str = "bilinear", padding: str = "zeros") -> torch.Tensor:
    """Read `image` at pixel coordinates x, y of shape [B,H,W]."""
    height, width = image.shape[1:3]
    grid = torch.stack([x * 2.0 / width - 1.0, y * 2.0 / height - 1.0], dim=-1)
    return F.grid_sample(image.movedim(-1, 1), grid, mode=mode, padding_mode=padding, align_corners=False).movedim(1, -1)


def project(matrix: torch.Tensor, x: torch.Tensor, y: torch.Tensor) -> tuple[torch.Tensor, torch.Tensor, torch.Tensor]:
    """Apply [B,3,3] matrices to [H,W] coordinates; returns x, y and the homogeneous depth."""
    m = matrix[:, :, :, None, None]
    w = m[:, 2, 0] * x + m[:, 2, 1] * y + m[:, 2, 2]
    safe = torch.where(w.abs() < 1e-8, torch.full_like(w, 1e-8), w)
    return (m[:, 0, 0] * x + m[:, 0, 1] * y + m[:, 0, 2]) / safe, (m[:, 1, 0] * x + m[:, 1, 1] * y + m[:, 1, 2]) / safe, w


def warp(rgba: torch.Tensor, inverse: torch.Tensor, width: int, height: int, mode: str = "bilinear", padding: str = "zeros") -> torch.Tensor:
    """Warp premultiplied channels by [B,3,3] matrices mapping output pixels to source pixels.

    Minification is prefiltered: the source is first shrunk by the scale of the
    matrix, which plain grid_sample would alias.
    """
    if mode != "nearest":
        scale = inverse[:, :2, :2].norm(dim=1).amin(dim=0)
        source_h, source_w = rgba.shape[1:3]
        small_w = max(1, round(source_w / max(1.0, float(scale[0]))))
        small_h = max(1, round(source_h / max(1.0, float(scale[1]))))
        if (small_w, small_h) != (source_w, source_h):
            rgba = resize(rgba, small_w, small_h, "bilinear")
            shrink = torch.diag(torch.tensor([small_w / source_w, small_h / source_h, 1.0], device=inverse.device, dtype=inverse.dtype))
            inverse = shrink @ inverse
    x, y = pixel_grid(height, width, rgba)
    source_x, source_y, depth = project(inverse, x, y)
    out = sample_at(rgba, source_x, source_y, mode, padding)
    return out * (depth > 0).unsqueeze(-1)


def finish_premultiplied(out: torch.Tensor, keep_alpha: bool = True) -> torch.Tensor:
    """Premultiplied RGBA to straight RGBA, clamping the overshoot of bicubic alpha."""
    alpha = out[..., 3:4].clamp(0.0, 1.0)
    rgb = unpremultiply(out[..., :3], out[..., 3:4].clamp(min=0.0))
    return torch.cat([rgb, alpha], dim=-1) if keep_alpha else rgb


def sampling_padding(fill_mode: str) -> str:
    return _PADDING.get(fill_mode, "zeros")


def fill_uncovered(image: torch.Tensor, source: torch.Tensor, fill_mode: str, fill_color: str) -> torch.Tensor:
    """Fill what a warp left empty: `color` with a flat color, `stretch` with the untransformed source."""
    if fill_mode == "color":
        background = torch.tensor(hex_to_rgb(fill_color), device=image.device, dtype=image.dtype)
    elif fill_mode == "stretch":
        background = source[..., :3]
    else:
        return image
    rgba = ensure_rgba(image)
    alpha = rgba[..., 3:4]
    return torch.cat([rgba[..., :3] * alpha + background * (1.0 - alpha), torch.ones_like(alpha)], dim=-1)


def homography(source: torch.Tensor, target: torch.Tensor) -> tuple[torch.Tensor, torch.Tensor]:
    """[B,3,3] matrices sending the 4 `source` points [B,4,2] to `target`, and their validity [B]."""
    x, y = source.double().unbind(-1)
    u, v = target.double().unbind(-1)
    zero, one = torch.zeros_like(x), torch.ones_like(x)
    rows_u = torch.stack([x, y, one, zero, zero, zero, -u * x, -u * y], dim=-1)
    rows_v = torch.stack([zero, zero, zero, x, y, one, -v * x, -v * y], dim=-1)
    solution, info = torch.linalg.solve_ex(torch.cat([rows_u, rows_v], dim=1), torch.cat([u, v], dim=1))
    matrix = torch.cat([solution, torch.ones_like(solution[:, :1])], dim=1).view(-1, 3, 3)
    valid = (info == 0) & torch.isfinite(matrix).flatten(1).all(dim=1)
    matrix = torch.where(valid[:, None, None], matrix, torch.eye(3, device=matrix.device, dtype=matrix.dtype))
    valid &= torch.linalg.det(matrix).abs() > 1e-9
    # Depth is positive on the side of the horizon that holds the source points.
    depth = matrix[:, 2, 0] * x[:, 0] + matrix[:, 2, 1] * y[:, 0] + matrix[:, 2, 2]
    matrix = torch.where((depth < 0)[:, None, None], -matrix, matrix)
    return torch.where(valid[:, None, None], matrix, torch.eye(3, device=matrix.device, dtype=matrix.dtype)), valid
