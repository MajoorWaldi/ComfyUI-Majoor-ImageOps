"""Color science shared by every node: transfer functions, luma, HSV and grading.

Images are display-referred sRGB unless a node exposes a linear option. Values
below 0 and above 1 are valid and survive every function here.
"""
from __future__ import annotations

import logging

import torch

from .params import all_close, param_tensor

LUMA_WEIGHTS = (0.2126, 0.7152, 0.0722)
MID_GREY = 0.18
_EPS = 1e-6

ZONES = ("shadows", "midtones", "highlights")
ZONE_PARAMS = ("temperature", "tint", "contrast", "saturation", "vibrance", "gamma", "brightness")


def srgb_to_linear(rgb: torch.Tensor) -> torch.Tensor:
    return torch.where(rgb <= 0.04045, rgb / 12.92, ((rgb.clamp(min=0.0) + 0.055) / 1.055).pow(2.4))


def linear_to_srgb(rgb: torch.Tensor) -> torch.Tensor:
    return torch.where(rgb <= 0.0031308, rgb * 12.92, 1.055 * rgb.clamp(min=0.0).pow(1.0 / 2.4) - 0.055)


def luma(rgb: torch.Tensor) -> torch.Tensor:
    """Rec.709 luma of the first three channels, keeping the channel axis."""
    weights = torch.tensor(LUMA_WEIGHTS, device=rgb.device, dtype=rgb.dtype)
    return (rgb[..., :3] * weights).sum(dim=-1, keepdim=True)


def hex_to_rgb(color: str) -> tuple[float, float, float]:
    text = str(color).strip().lstrip("#")
    if len(text) == 3:
        text = "".join(char * 2 for char in text)
    try:
        if len(text) != 6:
            raise ValueError
        return tuple(int(text[i:i + 2], 16) / 255.0 for i in (0, 2, 4))
    except ValueError:
        logging.warning("ImageOps: invalid hex color %r, using black", color)
        return (0.0, 0.0, 0.0)


def rgb_to_hsv(rgb: torch.Tensor) -> torch.Tensor:
    r, g, b = rgb[..., 0], rgb[..., 1], rgb[..., 2]
    value = rgb.amax(dim=-1)
    delta = value - rgb.amin(dim=-1)
    safe = delta.clamp(min=_EPS)
    hue = torch.where(value == r, (g - b) / safe, torch.where(value == g, 2.0 + (b - r) / safe, 4.0 + (r - g) / safe))
    hue = torch.where(delta > _EPS, (hue / 6.0) % 1.0, torch.zeros_like(hue))
    saturation = torch.where(value > _EPS, delta / value.clamp(min=_EPS), torch.zeros_like(value))
    return torch.stack([hue, saturation, value], dim=-1)


def hsv_to_rgb(hsv: torch.Tensor) -> torch.Tensor:
    hue, saturation, value = hsv[..., 0:1], hsv[..., 1:2], hsv[..., 2:3]
    offsets = torch.tensor([5.0, 3.0, 1.0], device=hsv.device, dtype=hsv.dtype)
    k = (offsets + hue * 6.0) % 6.0
    return value - value * saturation * torch.minimum(k, 4.0 - k).clamp(0.0, 1.0)


def zone_masks(rgb: torch.Tensor) -> dict[str, torch.Tensor]:
    """Smooth shadows/midtones/highlights partition of linear RGB; the three sum to 1."""
    y = luma(rgb)
    shadows = ((0.5 - y) / 0.5).clamp(0.0, 1.0).square()
    highlights = ((y - 0.5) / 0.5).clamp(0.0, 1.0).square()
    return {"shadows": shadows, "midtones": (1.0 - shadows - highlights).clamp(0.0, 1.0), "highlights": highlights}


def apply_temperature(rgb: torch.Tensor, temperature: torch.Tensor) -> torch.Tensor:
    warm, cool = temperature.clamp(min=0.0), (-temperature).clamp(min=0.0)
    return rgb * torch.cat([1.0 + warm, 1.0 + warm * 0.4, 1.0 + cool], dim=-1)


def apply_tint(rgb: torch.Tensor, tint: torch.Tensor) -> torch.Tensor:
    green, magenta = tint.clamp(min=0.0), (-tint).clamp(min=0.0)
    return rgb * torch.cat([1.0 + magenta * 0.5, 1.0 + green, 1.0 + magenta * 0.5], dim=-1)


def apply_vibrance(rgb: torch.Tensor, vibrance: torch.Tensor) -> torch.Tensor:
    """Saturation weighted toward the least saturated pixels."""
    chroma = (rgb.amax(dim=-1, keepdim=True) - rgb.amin(dim=-1, keepdim=True)).clamp(0.0, 1.0)
    y = luma(rgb)
    return y + (rgb - y) * (1.0 + vibrance.clamp(-1.0, 1.0) * (1.0 - chroma))


def apply_hue(rgb: torch.Tensor, turns: torch.Tensor) -> torch.Tensor:
    hsv = rgb_to_hsv(rgb)
    return hsv_to_rgb(torch.cat([(hsv[..., :1] + turns) % 1.0, hsv[..., 1:]], dim=-1))


def signed_pow(rgb: torch.Tensor, exponent: torch.Tensor) -> torch.Tensor:
    """pow() that leaves negative values untouched, as a grading gamma must."""
    return torch.where(rgb > 0.0, rgb.clamp(min=0.0).pow(exponent), rgb)


def grade(rgb: torch.Tensor, params: dict, frames) -> torch.Tensor:
    """Color-correct linear RGB. `params` maps widget names to scalars or per-frame lists.

    Order: Grade (black/white point, lift, gain, multiply, offset), exposure,
    temperature, tint, contrast around mid grey, saturation, vibrance, hue, zone
    wheels, gamma. A zone slider adds to its global slider inside that zone.
    """
    def value(name, default=0.0):
        return params.get(name, default)

    def tensor(name, default=0.0):
        return param_tensor(value(name, default), frames, rgb)

    if not (all_close(value("blackpoint"), 0.0) and all_close(value("whitepoint", 1.0), 1.0)):
        black = tensor("blackpoint")
        span = tensor("whitepoint", 1.0) - black
        rgb = (rgb - black) / torch.where(span.abs() < _EPS, torch.full_like(span, _EPS), span)
    if not (all_close(value("lift"), 0.0) and all_close(value("gain", 1.0), 1.0)):
        lift = tensor("lift")
        rgb = rgb * (tensor("gain", 1.0) - lift) + lift
    if not all_close(value("multiply", 1.0), 1.0):
        rgb = rgb * tensor("multiply", 1.0)
    if not all_close(value("offset"), 0.0):
        rgb = rgb + tensor("offset")

    zoned = any(
        not all_close(value(f"{zone}_{name}", 1.0 if name == "gamma" else 0.0), 1.0 if name == "gamma" else 0.0)
        for zone in ZONES for name in ZONE_PARAMS
    )
    wheels = [zone for zone in ZONES if not all_close(value(f"{zone}_amount"), 0.0)]
    masks = zone_masks(rgb) if zoned or wheels else None

    def resolve(name, neutral=0.0):
        """Global plus zone contributions as a delta from neutral, or None when neutral."""
        total = None
        if not all_close(value(name, neutral), neutral):
            total = tensor(name, neutral) - neutral
        for zone in ZONES:
            zone_value = value(f"{zone}_{name}", neutral)
            if not all_close(zone_value, neutral):
                part = (param_tensor(zone_value, frames, rgb) - neutral) * masks[zone]
                total = part if total is None else total + part
        return total

    if not all_close(value("exposure"), 0.0):
        rgb = rgb * torch.pow(2.0, tensor("exposure"))
    if (brightness := resolve("brightness")) is not None:
        rgb = rgb * (1.0 + brightness / 100.0)
    if (temperature := resolve("temperature")) is not None:
        rgb = apply_temperature(rgb, temperature / 100.0)
    if (tint := resolve("tint")) is not None:
        rgb = apply_tint(rgb, tint / 100.0)
    if (contrast := resolve("contrast")) is not None:
        rgb = MID_GREY + (rgb - MID_GREY) * (1.0 + contrast / 100.0)
    if (saturation := resolve("saturation")) is not None:
        y = luma(rgb)
        rgb = y + (rgb - y) * (1.0 + saturation / 100.0)
    if (vibrance := resolve("vibrance")) is not None:
        rgb = apply_vibrance(rgb, vibrance / 100.0)
    if not all_close(value("hue"), 0.0):
        rgb = apply_hue(rgb, tensor("hue") / 360.0)
    for zone in wheels:
        amount = (tensor(f"{zone}_amount").abs() / 100.0).clamp(0.0, 1.0)
        hue = (tensor(f"{zone}_hue") / 360.0) % 1.0
        wheel = srgb_to_linear(hsv_to_rgb(torch.cat([hue, amount, torch.ones_like(hue)], dim=-1)))
        rgb = rgb * (1.0 + (wheel - 0.5) * amount * masks[zone] * 0.85)
    if (gamma := resolve("gamma", 1.0)) is not None:
        rgb = signed_pow(rgb, 1.0 / (1.0 + gamma).clamp(0.01, 10.0))
    return rgb
