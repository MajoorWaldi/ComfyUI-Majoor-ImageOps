"""One clip type for IMAGE batches and VIDEO inputs."""
from __future__ import annotations

from dataclasses import dataclass, replace
from fractions import Fraction

import torch

DEFAULT_FRAME_RATE = Fraction(24)


@dataclass(frozen=True)
class Clip:
    """Frames as [B,H,W,C] plus what a VIDEO carries. `audio` is a ComfyUI AUDIO dict."""

    frames: torch.Tensor
    frame_rate: Fraction = DEFAULT_FRAME_RATE
    audio: dict | None = None
    metadata: dict | None = None
    is_video: bool = False

    @property
    def fps(self) -> float:
        return float(self.frame_rate)

    def with_frames(self, frames: torch.Tensor, **changes) -> "Clip":
        return replace(self, frames=frames, **changes)


def frame_rate(fps: float) -> Fraction:
    return Fraction(fps).limit_denominator(1_000_000)


def load_clip(media, name: str = "image", fps: float | None = None) -> Clip:
    """Decode a VIDEO once, or wrap an IMAGE batch. A transparent video becomes RGBA frames."""
    if media is None:
        raise ValueError(f"'{name}' is not connected: plug an IMAGE or a VIDEO.")
    if torch.is_tensor(media):
        return Clip(media, DEFAULT_FRAME_RATE if fps is None else frame_rate(fps))
    components = media.get_components()
    frames = components.images
    if components.alpha is not None and frames.shape[-1] == 3:
        alpha = components.alpha.reshape(*frames.shape[:3], 1).to(frames)
        frames = torch.cat([frames, alpha], dim=-1)
    return Clip(frames, Fraction(components.frame_rate), components.audio, components.metadata, True)
