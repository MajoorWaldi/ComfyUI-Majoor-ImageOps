"""Lens and panorama projections: where each output pixel reads in the source.

Positions run from -1 to 1 across the width and height. The same formulas drive
the live preview (src/preview/ops/geometry/spherize.ts), checked by
tests/golden/spherize.json.
"""
from __future__ import annotations

import math

import torch

INVERSE_MODES = {"fisheye": "defisheye", "defisheye": "fisheye", "latlong": "unlatlong", "unlatlong": "latlong"}
_EPS = 1e-6


def project_lens(x: torch.Tensor, y: torch.Tensor, aspect: float, mode: str, strength: float, invert: bool = False,
                 k1: float = 0.0, k2: float = 0.0, yaw: float = 0.0, pitch: float = 0.0) -> tuple[torch.Tensor, torch.Tensor, torch.Tensor]:
    """Source positions and a visibility mask for output positions x, y; `aspect` is width / height."""
    visible = torch.ones_like(x, dtype=torch.bool)
    if invert:
        mode = INVERSE_MODES.get(mode, mode)

    if mode in ("latlong", "unlatlong"):
        half_fov = math.tan(math.radians(max(1.0, min(170.0, strength * 90.0))) / 2.0)
        return _panorama(x, y, aspect, mode, half_fov, math.radians(yaw), math.radians(pitch))

    # Radial modes work on square pixels: a sphere on the short side, lenses on the diagonal.
    unit = min(aspect, 1.0) if mode == "spherize" else math.hypot(aspect, 1.0)
    px, py = x * aspect / unit, y / unit
    r = torch.hypot(px, py)
    safe = r.clamp(min=_EPS)

    if mode == "spherize":
        inside = r.clamp(max=1.0)
        curve = torch.sin(inside * math.pi / 2.0) if invert else torch.asin(inside) / (math.pi / 2.0)
        scale = torch.where(r < 1.0, 1.0 + (curve / safe - 1.0) * strength, torch.ones_like(r))
        scale = torch.where(r > _EPS, scale, torch.ones_like(r))
    elif mode == "lens":
        if invert:
            source = r
            for _ in range(8):
                source = r / (1.0 + k1 * source.square() + k2 * source.pow(4)).clamp(min=0.1)
            scale = torch.where(r > _EPS, source / safe, torch.ones_like(r))
        else:
            scale = 1.0 + k1 * r.square() + k2 * r.pow(4)
    else:
        half_angle = min(strength * math.pi / 4.0, math.radians(85.0))
        if half_angle < 1e-4:
            return x, y, visible
        if mode == "fisheye":
            source = torch.tan((r * half_angle).clamp(max=1.5)) / math.tan(half_angle)
        else:
            source = torch.atan(r * math.tan(half_angle)) / half_angle
        scale = torch.where(r > _EPS, source / safe, torch.ones_like(r))
    return x * scale, y * scale, visible


def _panorama(x, y, aspect, mode, half_fov, yaw, pitch):
    if mode == "latlong":
        dx, dy, dz = x * half_fov, y * half_fov / aspect, torch.ones_like(x)
        dy, dz = dy * math.cos(pitch) - dz * math.sin(pitch), dy * math.sin(pitch) + dz * math.cos(pitch)
        longitude = torch.atan2(dx, dz) + yaw
        longitude = torch.remainder(longitude + math.pi, 2.0 * math.pi) - math.pi
        latitude = torch.atan2(dy, torch.hypot(dx, dz))
        return longitude / math.pi, latitude / (math.pi / 2.0), torch.ones_like(x, dtype=torch.bool)
    longitude, latitude = x * math.pi - yaw, y * math.pi / 2.0
    dx, dy, dz = torch.cos(latitude) * torch.sin(longitude), torch.sin(latitude), torch.cos(latitude) * torch.cos(longitude)
    dy, dz = dy * math.cos(pitch) + dz * math.sin(pitch), dz * math.cos(pitch) - dy * math.sin(pitch)
    depth = dz.clamp(min=_EPS)
    source_x, source_y = dx / depth / half_fov, dy / depth / half_fov * aspect
    return source_x, source_y, (dz > _EPS) & (source_x.abs() <= 1.0) & (source_y.abs() <= 1.0)
