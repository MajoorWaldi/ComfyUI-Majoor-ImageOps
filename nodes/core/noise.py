"""Procedural noise and seeded randomness.

The integer hashes match src/preview/ops/procedural.ts bit for bit, so the live
preview draws the same pattern the node renders, on any device.
"""
from __future__ import annotations

import math

import torch

_MASK = 0xFFFFFFFF
_GRADIENTS = (
    (1, 1, 0), (-1, 1, 0), (1, -1, 0), (-1, -1, 0), (1, 0, 1), (-1, 0, 1), (1, 0, -1), (-1, 0, -1),
    (0, 1, 1), (0, -1, 1), (0, 1, -1), (0, -1, -1), (1, 1, 0), (-1, 1, 0), (0, -1, 1), (0, 1, -1),
)


def _mix(value, shift_a: int, factor_a: int, shift_b: int, factor_b: int | None = None, shift_c: int = 0):
    """uint32 avalanche on Python ints or int64 tensors (products wrap modulo 2^64)."""
    value = value & _MASK
    value = ((value ^ (value >> shift_a)) * factor_a) & _MASK
    value = value ^ (value >> shift_b)
    if factor_b is not None:
        value = (value * factor_b) & _MASK
        value = value ^ (value >> shift_c)
    return value


def lattice_hash(x: torch.Tensor, y: torch.Tensor, z: int, seed: int) -> torch.Tensor:
    """Uniform [0,1] value per integer lattice point."""
    value = x * 374761393 + y * 668265263 + z * 2246822519 + seed * 1442695041
    return _mix(value, 13, 1274126177, 16).double().div(_MASK).float()


def pixel_hash(x: torch.Tensor, y: torch.Tensor, seed: int, channel: int, frame: int) -> torch.Tensor:
    """Uniform [0,1] value per pixel, channel and frame."""
    value = (seed & _MASK) ^ (((x + 374761393) * 668265263) & _MASK) ^ (((y + 2246822519) * 3266489917) & _MASK)
    value = value ^ (((channel + 1) * 1274126177) & _MASK) ^ (((frame + 1) * 1597334677) & _MASK)
    return _mix(value, 15, 2246822519, 13, 3266489917, 16).double().div(_MASK).float()


def frame_random(seed: int, frame: int, salt: int) -> float:
    """Uniform [-1,1] value per frame and motion channel."""
    value = (seed & _MASK) ^ (((frame + 1) * 1597334677) & _MASK) ^ (((salt + 1) * 3812015801) & _MASK)
    return _mix(value, 15, 2246822519, 13, 3266489917, 16) / _MASK * 2.0 - 1.0


def _fade(t):
    return t * t * t * (t * (t * 6.0 - 15.0) + 10.0)


def _lattice(size: int, scale: float, seamless: bool, device) -> tuple[torch.Tensor, int]:
    axis = torch.arange(size, device=device, dtype=torch.float32)
    if not seamless:
        return axis / scale, 0
    period = max(1, round(size / scale))
    return axis * (period / size), period


def noise_field(basis: str, width: int, height: int, scale: float, offset_z: float, seed: int, seamless: bool, device) -> torch.Tensor:
    """[H,W] signed noise in [-1,1]."""
    if basis == "white":
        scale = 1.0
    x, period_x = _lattice(width, scale, seamless, device)
    y, period_y = _lattice(height, scale, seamless, device)
    z = offset_z / scale
    z0 = math.floor(z)
    x0, y0 = x.floor(), y.floor()
    fx, fy, fz = (x - x0).view(1, -1), (y - y0).view(-1, 1), z - z0
    ix, iy = x0.long().view(1, -1), y0.long().view(-1, 1)
    gradients = torch.tensor(_GRADIENTS, device=device, dtype=torch.float32)

    def corner(dx, dy, dz):
        cx = (ix + dx) % period_x if period_x else ix + dx
        cy = (iy + dy) % period_y if period_y else iy + dy
        value = lattice_hash(cx, cy, z0 + dz, seed)
        if basis != "perlin":
            return value * 2.0 - 1.0
        gradient = gradients[(value * 16.0).long().clamp(max=15)]
        return gradient[..., 0] * (fx - dx) + gradient[..., 1] * (fy - dy) + gradient[..., 2] * (fz - dz)

    def plane(dz):
        if basis == "white":
            return corner(0, 0, dz)
        u, v = _fade(fx), _fade(fy)
        top = torch.lerp(corner(0, 0, dz), corner(1, 0, dz), u.expand(height, width))
        bottom = torch.lerp(corner(0, 1, dz), corner(1, 1, dz), u.expand(height, width))
        return torch.lerp(top, bottom, v.expand(height, width))

    field = plane(0)
    if fz > 0.0:
        field = torch.lerp(field, plane(1), _fade(fz))
    return (field * 1.15470053838 if basis == "perlin" else field).clamp(-1.0, 1.0)


def fractal_noise(basis: str, fractal: str, width: int, height: int, scale: float, octaves: int, lacunarity: float, gain: float, offset_z: float, seed: int, seamless: bool, device) -> torch.Tensor:
    """[H,W] noise in [0,1]. Levels are absolute, so an animation keeps a steady exposure."""
    if fractal == "none":
        return noise_field(basis, width, height, scale, offset_z, seed, seamless, device) * 0.5 + 0.5
    total = torch.zeros((height, width), device=device)
    amplitude, amplitude_sum, energy = 1.0, 0.0, 0.0
    for octave in range(octaves):
        field = noise_field(basis, width, height, max(1.0, scale), offset_z, seed + octave * 10007, seamless, device)
        if fractal == "turbulence":
            field = field.abs()
        elif fractal == "ridged":
            field = 1.0 - field.abs()
        total += field * amplitude
        amplitude_sum += amplitude
        energy += amplitude * amplitude
        amplitude *= gain
        scale /= lacunarity
    if fractal == "ridged":
        return total / amplitude_sum
    # Independent octaves add in energy: this keeps the contrast steady as octaves are added.
    total = total / math.sqrt(energy)
    if fractal == "turbulence":
        return total.clamp(0.0, 1.0)
    return (total * 0.5 + 0.5).clamp(0.0, 1.0)
