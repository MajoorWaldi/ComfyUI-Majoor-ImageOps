"""Widget values that may arrive as one scalar or as a per-frame list.

A list shorter than the clip holds its last value. Every per-frame function takes
`frames`, the absolute frame indices of the chunk being processed, so a clip can
be split into chunks without shifting its animation.
"""
from __future__ import annotations

from typing import Iterable, Iterator, Sequence

import torch


def scalar(value, typ=float, index: int = 0):
    if isinstance(value, (list, tuple)):
        value = value[min(index, len(value) - 1)]
        while isinstance(value, (list, tuple)):
            value = value[0]
    return typ(value)


def is_animated(*values) -> bool:
    return any(isinstance(value, (list, tuple)) for value in values)


def all_close(value, target: float, tolerance: float = 1e-6) -> bool:
    if isinstance(value, (list, tuple)):
        return all(all_close(item, target, tolerance) for item in value)
    return abs(float(value) - target) <= tolerance


def param_tensor(value, frames: Sequence[int], reference: torch.Tensor) -> torch.Tensor:
    """[B,1,1,1] tensor holding `value` for each frame, on the device of `reference`."""
    values = [scalar(value, index=i) for i in frames]
    return torch.tensor(values, device=reference.device, dtype=reference.dtype).view(-1, 1, 1, 1)


def frame_groups(frames: Sequence[int], *params: tuple) -> Iterator[tuple[list[int], tuple]]:
    """Group chunk positions sharing the same parameters.

    `params` are (value, type) pairs; yields (positions, resolved values).
    """
    groups: dict[tuple, list[int]] = {}
    for position, index in enumerate(frames):
        key = tuple(scalar(value, typ, index) for value, typ in params)
        groups.setdefault(key, []).append(position)
    for key, positions in groups.items():
        yield positions, key


def all_true(value) -> bool:
    if isinstance(value, (list, tuple)):
        return len(value) > 0 and all(scalar(item, bool) for item in value)
    return bool(value)


def true_frames(value, frames: Iterable[int]) -> list[int]:
    """Chunk positions for which the boolean `value` is set."""
    return [position for position, index in enumerate(frames) if scalar(value, bool, index)]
