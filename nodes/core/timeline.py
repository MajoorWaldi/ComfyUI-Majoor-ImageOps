"""Which source frame each output frame shows, and the audio that goes with it.

src/preview/core/timeline.ts mirrors the index functions for the live preview;
tests/golden/timeline.json keeps both in step.
"""
from __future__ import annotations

import math
import re
from dataclasses import dataclass, replace

import torch
import torch.nn.functional as F

SELECT_MODES = ["range", "frames", "single_frame"]
DIRECTIONS = ["forward", "reverse", "bounce"]
LENGTH_MODES = ["selection", "source", "custom"]
FILL_MODES = ["loop", "hold"]

_SPAN = re.compile(r"(-?\d+)(?:\s*-\s*(-?\d+))?(?:\s*:\s*([1-9]\d*))?")


def clamp_frame(frame: int, count: int) -> int:
    """Index of a frame, counted from the end when negative, inside the clip."""
    return max(0, min(count - 1, frame + count if frame < 0 else frame))


def trim_range(count: int, start: int, end: int, *, label: str) -> tuple[int, int]:
    """First and last frame of [start, end]. -1 is the last frame of the clip."""
    if count <= 0:
        raise ValueError(f"{label}: empty source")
    first, last = clamp_frame(start, count), clamp_frame(end, count)
    if last < first:
        raise ValueError(f"{label}: the last frame ({end}) precedes the first one ({start}).")
    return first, last


def parse_frames(text: str, count: int, *, label: str) -> list[int]:
    """Frames of '0-10, 24, 30-90:5, -1, ~8', in the order written. Those outside the clip are skipped."""
    frames = []
    for part in filter(None, (part.strip() for part in re.split(r"[,;\n]", text))):
        if re.fullmatch(r"~\s*[1-9]\d*", part):
            kept = min(int(part[1:]), count)
            frames += [count // 2] if kept == 1 else [(2 * i * (count - 1) + kept - 1) // (2 * (kept - 1)) for i in range(kept)]
            continue
        match = _SPAN.fullmatch(part)
        if match is None:
            raise ValueError(f"{label}: cannot read the frames '{part}'. Write numbers, ranges like 10-20 or 10-20:2, or ~8 for 8 frames spread evenly.")
        first = int(match[1])
        last = first if match[2] is None else int(match[2])
        first, last = (max(-count, min(2 * count, frame + count if frame < 0 else frame)) for frame in (first, last))
        step = int(match[3] or 1)
        span = range(first, last + 1, step) if first <= last else range(first, last - 1, -step)
        frames += [frame for frame in span if 0 <= frame < count]
    if not frames:
        raise ValueError(f"{label}: '{text}' selects no frame of this {count}-frame clip.")
    return frames


def conform_indices(count: int, source_fps: float, fps: float) -> list[int]:
    """Frames that play `count` frames of `source_fps` in the same time at `fps`."""
    ratio = float(source_fps) / float(fps)
    length = max(1, math.floor(count / ratio + 0.5))
    return [min(count - 1, math.floor(i * ratio + 1e-6)) for i in range(length)]


@dataclass(frozen=True)
class FramePlan:
    """`indices` is the source frame of each output frame. The rest says how the audio follows."""

    indices: list[int]
    pattern: list[int]
    played: int
    hold_start: int
    body: int

    def shifted(self, offset: int) -> "FramePlan":
        """The same plan over a clip that starts `offset` frames later."""
        return replace(self, pattern=[frame + offset for frame in self.pattern])


def frame_plan(count: int, source_fps, fps, *, select="range", trim_start=0, trim_end=-1, step=1, frames="", single_frame=0, direction="forward",
               speed=1.0, hold_start=0, hold_end=0, length_mode="selection", length=1, fill="loop", label="") -> FramePlan:
    """Pick frames, order them, retime them, hold both ends, then set the length."""
    if count <= 0:
        raise ValueError(f"{label}: empty source")
    if select == "frames":
        pattern = parse_frames(frames, count, label=label)
    elif select == "single_frame":
        pattern = [clamp_frame(single_frame, count)]
    else:
        first, last = trim_range(count, trim_start, trim_end, label=label)
        pattern = list(range(first, last + 1, step))
    if direction == "reverse":
        pattern = pattern[::-1]
    elif direction == "bounce":
        pattern = pattern + pattern[-2:0:-1]
    played = [pattern[i] for i in conform_indices(len(pattern), float(source_fps) * speed, fps)]
    body = [played[0]] * hold_start + played + [played[-1]] * hold_end
    total = {"source": len(conform_indices(count, source_fps, fps)), "custom": length}.get(length_mode, len(body))
    indices = [body[i % len(body) if fill == "loop" else min(i, len(body) - 1)] for i in range(total)]
    return FramePlan(indices, pattern, len(played), hold_start, len(body))


def join_overlaps(lengths: list[int], frames: int) -> list[int]:
    """Transition frames at each cut: never more than half of the clips around it."""
    return [min(frames, before // 2, after // 2) for before, after in zip(lengths, lengths[1:])]


def fit_samples(waveform: torch.Tensor, length: int) -> torch.Tensor:
    """Cut a waveform to `length` samples, or complete it with silence."""
    return F.pad(waveform, (0, length - waveform.shape[-1]))


def change_tempo(waveform: torch.Tensor, length: int) -> torch.Tensor:
    """Play a waveform faster or slower so it lasts `length` samples. The pitch follows, as on tape."""
    if waveform.shape[-1] in (0, length) or length == 0:
        return fit_samples(waveform, length)
    return F.interpolate(waveform.float().unsqueeze(-2), size=(1, length), mode="bicubic", align_corners=False, antialias=True).squeeze(-2)


def follow_audio(audio: dict, indices: list[int], fps) -> dict:
    """Audio of frames played at the rate of their clip: backwards or faster with them, silent under a held one."""
    waveform, rate = audio["waveform"], audio["sample_rate"]

    def sample(frame):
        return round(frame * rate / fps)

    out = waveform.new_zeros(*waveform.shape[:-1], sample(len(indices)))
    start = 0
    while start < len(indices):
        stop, stride = start + 1, 1
        if stop < len(indices):
            stride = indices[stop] - indices[start]
            while stop < len(indices) and indices[stop] - indices[stop - 1] == stride:
                stop += 1
            if stop - start == 2 and abs(stride) > 1:  # two frames far apart are a cut, not a fast motion
                stop, stride = start + 1, 1
        if stride:
            first, last = sorted((indices[start], indices[stop - 1]))
            begin, end = sample(first), sample(last + abs(stride))
            part = fit_samples(waveform[..., begin:end], end - begin)
            part = part.flip(-1) if stride < 0 else part
            length = sample(stop) - sample(start)
            out[..., sample(start):sample(stop)] = change_tempo(part, length) if abs(stride) > 1 else fit_samples(part, length)
        start = stop
    return {**audio, "waveform": out}


def plan_audio(audio: dict | None, plan: FramePlan, source_fps, fps, speed: float = 1.0, fill: str = "loop") -> dict | None:
    """Audio of a frame plan. Held frames are silent."""
    if audio is None:
        return None
    rate = audio["sample_rate"]
    waveform = follow_audio(audio, plan.pattern, source_fps)["waveform"]
    if speed != 1.0:
        waveform = change_tempo(waveform, round(len(plan.pattern) * rate / (source_fps * speed)))
    waveform = fit_samples(waveform, round(plan.played * rate / fps))
    held = round(plan.hold_start * rate / fps)
    waveform = fit_samples(F.pad(waveform, (held, 0)), round(plan.body * rate / fps))
    total = round(len(plan.indices) * rate / fps)
    if fill == "loop" and total > waveform.shape[-1] > 0:
        waveform = waveform.repeat(1, 1, math.ceil(total / waveform.shape[-1]))
    return {**audio, "waveform": fit_samples(waveform, total)}
