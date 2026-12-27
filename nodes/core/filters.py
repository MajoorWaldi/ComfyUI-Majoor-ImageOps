"""Spatial filters on [B,H,W,C] tensors. Callers handle premultiplication and color space."""
from __future__ import annotations

import math

import torch
import torch.nn.functional as F

from .params import frame_groups

# Above this radius three box passes match the Gaussian and stay fast on CPU.
GAUSSIAN_BOX_THRESHOLD = 32
SURFACE_MAX_RADIUS = 16
FFT_RADIUS = 10
_EPS = 1e-6


def _pad(x: torch.Tensor, pad: tuple[int, int, int, int]) -> torch.Tensor:
    mode = "reflect" if x.shape[-1] > pad[0] and x.shape[-2] > pad[2] else "replicate"
    return F.pad(x, pad, mode=mode)


def _box_pass(x: torch.Tensor, radius: int, dim: int) -> torch.Tensor:
    """Running mean along one axis of a [B,C,H,W] tensor, at a cost independent of the radius."""
    if radius <= 0:
        return x
    size = radius * 2 + 1
    # float32 prefix sums drift visibly on wide images; MPS has no float64.
    accumulator = torch.float32 if x.device.type == "mps" else torch.float64
    padded = _pad(x, (radius, radius, 0, 0) if dim == -1 else (0, 0, radius, radius))
    prefix = F.pad(padded.cumsum(dim=dim, dtype=accumulator), (1, 0, 0, 0) if dim == -1 else (0, 0, 1, 0))
    length = prefix.shape[dim] - size
    return ((prefix.narrow(dim, size, length) - prefix.narrow(dim, 0, length)) / size).to(x.dtype)


def _separable(image: torch.Tensor, kernel: torch.Tensor) -> torch.Tensor:
    x = image.movedim(-1, 1)
    channels = x.shape[1]
    radius = kernel.numel() // 2
    kernel = kernel.to(device=x.device, dtype=x.dtype)
    x = F.conv2d(_pad(x, (radius, radius, 0, 0)), kernel.view(1, 1, 1, -1).expand(channels, 1, 1, -1), groups=channels)
    x = F.conv2d(_pad(x, (0, 0, radius, radius)), kernel.view(1, 1, -1, 1).expand(channels, 1, -1, 1), groups=channels)
    return x.movedim(1, -1)


def gaussian_kernel(radius: int, sigma: float) -> torch.Tensor:
    xs = torch.arange(-radius, radius + 1, dtype=torch.float32)
    kernel = torch.exp(-(xs * xs) / (2.0 * sigma * sigma))
    return kernel / kernel.sum()


def gaussian_box_radii(radius: int, sigma: float, passes: int = 3) -> list[int]:
    """Box radii whose successive passes have the variance of the truncated Gaussian."""
    xs = torch.arange(-radius, radius + 1, dtype=torch.float32)
    variance = float((gaussian_kernel(radius, sigma) * xs * xs).sum())
    lower = int(math.sqrt(12.0 * variance / passes + 1.0))
    lower -= 1 - lower % 2
    lower = max(1, lower)
    small = round((12.0 * variance - passes * (lower * lower + 4 * lower + 3)) / (-4.0 * lower - 4.0))
    return [(lower if i < small else lower + 2) // 2 for i in range(passes)]


def gaussian_blur(image: torch.Tensor, radius: int, sigma: float = 0.0) -> torch.Tensor:
    """Gaussian truncated at `radius` pixels; sigma 0 means radius / 3."""
    if radius <= 0:
        return image
    sigma = sigma if sigma > 0.0 else radius / 3.0
    if radius <= GAUSSIAN_BOX_THRESHOLD:
        return _separable(image, gaussian_kernel(radius, sigma))
    x = image.movedim(-1, 1)
    for box in gaussian_box_radii(radius, sigma):
        x = _box_pass(_box_pass(x, box, -1), box, -2)
    return x.movedim(1, -1)


def box_blur(image: torch.Tensor, radius: int) -> torch.Tensor:
    x = image.movedim(-1, 1)
    return _box_pass(_box_pass(x, radius, -1), radius, -2).movedim(1, -1)


def aperture_kernel(radius: int, sides: int = 0) -> torch.Tensor:
    """Anti-aliased lens aperture: a disk, or a regular polygon from 3 sides."""
    axis = torch.arange(-radius, radius + 1, dtype=torch.float32)
    ys, xs = torch.meshgrid(axis, axis, indexing="ij")
    distance = torch.hypot(xs, ys)
    boundary = float(radius)
    if sides >= 3:
        sector = 2.0 * math.pi / sides
        theta = torch.remainder(torch.atan2(ys, xs), sector) - sector / 2.0
        boundary = radius * math.cos(math.pi / sides) / torch.cos(theta)
    kernel = 1.0 - (distance - boundary).clamp(0.0, 1.0)
    return kernel / kernel.sum()


def shape_kernel(radius: int, shape: torch.Tensor) -> torch.Tensor:
    """Aperture resampled from an [H,W] bokeh picture."""
    size = radius * 2 + 1
    kernel = F.interpolate(shape[None, None], size=(size, size), mode="bilinear", align_corners=False, antialias=True)[0, 0]
    kernel = kernel.clamp(min=0.0)
    return kernel / kernel.sum().clamp(min=_EPS)


def convolve(image: torch.Tensor, kernel: torch.Tensor) -> torch.Tensor:
    """Convolve with a square kernel, through the FFT once the kernel is large."""
    x = image.movedim(-1, 1)
    channels = x.shape[1]
    radius = kernel.shape[-1] // 2
    kernel = kernel.to(device=x.device, dtype=x.dtype)
    if radius > FFT_RADIUS:
        padded = _pad(x, (radius,) * 4)
        size = padded.shape[-2:]
        spectrum = torch.fft.rfft2(padded) * torch.fft.rfft2(kernel, s=size)
        # The kernel starts at the origin, so the valid area begins at its full width.
        return torch.fft.irfft2(spectrum, s=size)[..., radius * 2:, radius * 2:].movedim(1, -1)
    kernel = kernel.expand(channels, 1, -1, -1)
    return F.conv2d(_pad(x, (radius,) * 4), kernel, groups=channels).movedim(1, -1)


def surface_blur(image: torch.Tensor, radius: int, threshold: float = 0.0, guide: torch.Tensor | None = None) -> torch.Tensor:
    """Bilateral blur; `threshold` is the color distance that still mixes (0 = 0.15)."""
    radius = min(radius, SURFACE_MAX_RADIUS)
    threshold = threshold if threshold > 0.0 else 0.15
    height, width = image.shape[1:3]
    x = image.movedim(-1, 1)
    g = x if guide is None else guide.movedim(-1, 1)
    padded, padded_guide = _pad(x, (radius,) * 4), _pad(g, (radius,) * 4)
    total = torch.zeros_like(x)
    weights = torch.zeros_like(x[:, :1])
    for dy in range(-radius, radius + 1):
        for dx in range(-radius, radius + 1):
            window = (..., slice(radius + dy, radius + dy + height), slice(radius + dx, radius + dx + width))
            spatial = -(dx * dx + dy * dy) * 4.5 / (radius * radius)
            weight = torch.exp(spatial - (padded_guide[window] - g).square().sum(dim=1, keepdim=True) / (2.0 * threshold * threshold))
            total += padded[window] * weight
            weights += weight
    return (total / weights).movedim(1, -1)


def blur(image: torch.Tensor, radius, sigma, blur_type: str, frames) -> torch.Tensor:
    """Per-frame blur dispatcher."""
    out = None
    for positions, (r, s) in frame_groups(frames, (radius, int), (sigma, float)):
        x = image if len(positions) == image.shape[0] else image[positions]
        if r > 0:
            if blur_type == "box":
                x = box_blur(x, r)
            elif blur_type == "defocus":
                x = convolve(x, aperture_kernel(r))
            elif blur_type == "surface":
                x = surface_blur(x, r, s)
            else:
                x = gaussian_blur(x, r, s)
        if len(positions) == image.shape[0]:
            return x
        if out is None:
            out = torch.empty_like(image)
        out[positions] = x
    return out
