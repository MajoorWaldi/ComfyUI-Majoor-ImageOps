"""ComfyUI VIDEO to clip and back."""
from __future__ import annotations

from fractions import Fraction

import av
import numpy as np
import torch
from comfy_api.latest import VideoComponents, VideoFromComponents

from .media import Clip, load_clip


def is_file(media) -> bool:
    """A file is read and cut from its container metadata, without decoding the frames left out."""
    return media is not None and not torch.is_tensor(media) and not isinstance(media, VideoFromComponents)


def read_timing(media, name: str = "image", fps: float | None = None) -> tuple[int, Fraction]:
    """Frame count and rate of an IMAGE or VIDEO. `fps` is the rate of an IMAGE."""
    if is_file(media):
        return media.get_frame_count(), Fraction(media.get_frame_rate())
    clip = load_clip(media, name, fps)
    return clip.frames.shape[0], clip.frame_rate


def cut_file(media, first: int, last: int):
    """The file itself when nothing is left out, so it can be saved without encoding it again."""
    if first == 0 and last == media.get_frame_count() - 1:
        return media
    fps = float(media.get_frame_rate())
    return media.as_trimmed(first / fps, (last - first + 1) / fps, False)


def load_range(media, first: int, last: int, name: str = "image", fps: float | None = None) -> Clip:
    """Frames first to last of a clip, with their audio."""
    if is_file(media):
        part = cut_file(media, first, last)
        if part is not None:
            return load_clip(part, name)
    clip = load_clip(media, name, fps)
    audio = clip.audio
    if audio is not None:
        rate = audio["sample_rate"] / clip.frame_rate
        audio = {**audio, "waveform": audio["waveform"][..., round(first * rate):round((last + 1) * rate)]}
    return clip.with_frames(clip.frames[first:last + 1], audio=audio)


def resample_audio(audio: dict, rate: int) -> torch.Tensor:
    """Waveform of an AUDIO at another sample rate."""
    waveform = audio["waveform"]
    if audio["sample_rate"] == rate or waveform.shape[-1] == 0:
        return waveform
    channels = []
    for samples in waveform.flatten(0, 1).float().cpu().contiguous().numpy():
        frame = av.AudioFrame.from_ndarray(samples[None], format="fltp", layout="mono")
        frame.sample_rate = audio["sample_rate"]
        resampler = av.AudioResampler(format="fltp", layout="mono", rate=rate)
        parts = resampler.resample(frame) + resampler.resample(None)
        channels.append(np.concatenate([part.to_ndarray()[0] for part in parts]))
    return torch.from_numpy(np.stack(channels)).view(*waveform.shape[:-1], -1).to(waveform)


def clip_to_video(clip: Clip) -> VideoFromComponents:
    frames, alpha = clip.frames, None
    if frames.shape[-1] == 4:
        frames, alpha = frames[..., :3], frames[..., 3]
    return VideoFromComponents(VideoComponents(images=frames, frame_rate=clip.frame_rate, audio=clip.audio, metadata=clip.metadata, alpha=alpha))
