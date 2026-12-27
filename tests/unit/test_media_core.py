from fractions import Fraction
from types import SimpleNamespace

import pytest
import torch

from nodes.core.media import load_clip


def test_image_batch_is_a_24_fps_clip():
    clip = load_clip(torch.zeros(2, 4, 4, 3))
    assert (clip.fps, clip.is_video, clip.audio) == (24.0, False, None)
    assert load_clip(torch.zeros(2, 4, 4, 3), fps=30.0).frame_rate == Fraction(30)


def test_video_alpha_becomes_rgba_and_the_rest_is_kept():
    components = SimpleNamespace(images=torch.zeros(2, 4, 4, 3), alpha=torch.ones(2, 4, 4), frame_rate=Fraction(30000, 1001), audio={"sample_rate": 48000}, metadata={"a": 1})
    clip = load_clip(SimpleNamespace(get_components=lambda: components))
    assert clip.frames.shape == (2, 4, 4, 4) and clip.is_video
    assert (clip.frame_rate, clip.audio, clip.metadata) == (components.frame_rate, components.audio, components.metadata)


def test_missing_input_names_the_socket():
    with pytest.raises(ValueError, match="'original' is not connected"):
        load_clip(None, "original")
