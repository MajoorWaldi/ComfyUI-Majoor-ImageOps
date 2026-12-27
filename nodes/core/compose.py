"""Layer compositing: blend modes and Porter-Duff operators over straight RGBA."""
from __future__ import annotations

import torch

from .alpha import ensure_rgba, unpremultiply
from .blend import blend_rgb, normalize_blend_mode
from .color import linear_to_srgb, srgb_to_linear
from .sampling import resize_image

# The canvas of the Comp editor can only draw these.
COMP_MODES = ["over", "add", "multiply", "screen", "overlay", "soft_light", "difference", "lighten", "darken", "color_dodge", "color_burn", "exclusion", "hard_light"]
MERGE_MODES = COMP_MODES + [
    "subtract", "divide", "linear_burn", "linear_light", "vivid_light", "pin_light", "hard_mix", "grain_extract", "grain_merge",
    "under", "in", "out", "atop", "xor", "mask", "stencil",
]

# Weights of foreground and background coverage, from their alphas (fa, ba).
OPERATORS = {
    "under": lambda fa, ba: (1.0 - ba, 1.0),
    "in": lambda fa, ba: (ba, 0.0),
    "out": lambda fa, ba: (1.0 - ba, 0.0),
    "atop": lambda fa, ba: (ba, 1.0 - fa),
    "xor": lambda fa, ba: (1.0 - ba, 1.0 - fa),
    "mask": lambda fa, ba: (0.0, fa),
    "stencil": lambda fa, ba: (0.0, 1.0 - fa),
}


def composite(background: torch.Tensor, foreground: torch.Tensor, mode: str, opacity=1.0, linear: bool = False) -> torch.Tensor:
    """Composite straight `foreground` on `background`; the result keeps RGB when it is always opaque.

    Blend modes follow the W3C formula, so they only act where both layers have
    coverage. `opacity` dissolves an operator, and scales the foreground of a mode.
    """
    mode = normalize_blend_mode(mode)
    opaque = background.shape[-1] < 4 and mode not in OPERATORS
    bg, fg = ensure_rgba(background), ensure_rgba(foreground)
    ba, fa = bg[..., 3:4].clamp(0.0, 1.0), fg[..., 3:4].clamp(0.0, 1.0)
    bg_rgb, fg_rgb = bg[..., :3], fg[..., :3]
    if linear:
        bg_rgb, fg_rgb = srgb_to_linear(bg_rgb), srgb_to_linear(fg_rgb)

    if mode in OPERATORS:
        fg_weight, bg_weight = OPERATORS[mode](fa, ba)
        alpha = fa * fg_weight + ba * bg_weight
        rgb = fg_rgb * fa * fg_weight + bg_rgb * ba * bg_weight
        rgb = bg_rgb * ba + (rgb - bg_rgb * ba) * opacity
        alpha = ba + (alpha - ba) * opacity
    else:
        fa = fa * opacity
        blended = fg_rgb if mode == "over" else fg_rgb * (1.0 - ba) + blend_rgb(bg_rgb, fg_rgb, mode) * ba
        alpha = fa + ba * (1.0 - fa)
        rgb = blended * fa + bg_rgb * ba * (1.0 - fa)

    if not opaque:
        rgb = unpremultiply(rgb, alpha)
    if linear:
        rgb = linear_to_srgb(rgb)
    return rgb if opaque else torch.cat([rgb, alpha], dim=-1)


def fit_image(image: torch.Tensor, width: int, height: int, fit: str) -> torch.Tensor:
    """Place an image in a width x height frame: stretch, contain with transparent bars, cover, or centered 1:1."""
    source_h, source_w = image.shape[1:3]
    if (source_h, source_w) == (height, width):
        return image
    if fit == "stretch":
        return resize_image(image, width, height)
    if fit in ("contain", "fit", "letterbox", "pad", "cover"):
        scale = (max if fit == "cover" else min)(width / source_w, height / source_h)
        image = resize_image(image, max(1, round(source_w * scale)), max(1, round(source_h * scale)))
    image = ensure_rgba(image)
    source_h, source_w = image.shape[1:3]
    left, top = (width - source_w) // 2, (height - source_h) // 2
    out = image.new_zeros(image.shape[0], height, width, 4)
    x0, y0, x1, y1 = max(0, left), max(0, top), min(width, left + source_w), min(height, top + source_h)
    out[:, y0:y1, x0:x1] = image[:, y0 - top:y1 - top, x0 - left:x1 - left]
    return out
