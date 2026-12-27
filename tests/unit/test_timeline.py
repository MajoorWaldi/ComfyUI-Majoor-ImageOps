import pytest
import torch

from nodes.core.timeline import change_tempo, conform_indices, follow_audio, frame_plan, join_overlaps, parse_frames, plan_audio, trim_range


def test_trim():
    assert trim_range(10, 2, 4, label="t") == (2, 4)
    assert trim_range(3, 0, -1, label="t") == (0, 2)
    assert trim_range(10, -4, 99, label="t") == (6, 9)
    with pytest.raises(ValueError, match="precedes"):
        trim_range(5, 3, 1, label="t")


@pytest.mark.parametrize("text, expected", [
    ("0-3, 7", [0, 1, 2, 3, 7]), ("3-0", [3, 2, 1, 0]), ("0-9:4", [0, 4, 8]), ("-1", [9]), ("-3--1", [7, 8, 9]), ("8-40", [8, 9]),
    ("~3", [0, 5, 9]), ("~1", [5]), ("~50", list(range(10))), ("2, 2\n5;", [2, 2, 5]),
])
def test_written_frames(text, expected):
    assert parse_frames(text, 10, label="t") == expected


@pytest.mark.parametrize("text", ["", "abc", "1-", "0-5:0", "30"])
def test_unreadable_frames(text):
    with pytest.raises(ValueError):
        parse_frames(text, 10, label="t")


def test_conform_keeps_the_duration():
    assert conform_indices(4, 24, 24) == [0, 1, 2, 3]
    assert conform_indices(4, 24, 48) == [0, 0, 1, 1, 2, 2, 3, 3]
    assert len(conform_indices(300, 30000 / 1001, 24)) == 240
    assert conform_indices(1, 24, 1) == [0]


def test_bounce_loops_without_doubling_its_ends():
    plan = frame_plan(4, 24, 24, direction="bounce", length_mode="custom", length=8)
    assert plan.indices == [0, 1, 2, 3, 2, 1, 0, 1]


def test_overlaps_leave_room_for_both_transitions():
    assert join_overlaps([10, 4, 1, 20], 6) == [2, 0, 0]


def test_audio_follows_the_frames():
    audio = {"waveform": torch.arange(40.0).view(1, 1, 40), "sample_rate": 100}
    assert follow_audio(audio, [1, 2, 0], 10)["waveform"].flatten().tolist() == [*range(10, 30), *range(0, 10)]
    assert follow_audio(audio, [2, 1], 10)["waveform"].flatten().tolist() == [*range(29, 9, -1)]
    assert follow_audio(audio, [1, 1, 1], 10)["waveform"].abs().max() == 0
    assert follow_audio(audio, [3, 4], 10)["waveform"].flatten().tolist() == [*range(30, 40), *[0] * 10]
    assert follow_audio(audio, [0, 2], 10)["waveform"].flatten().tolist() == [*range(0, 10), *range(20, 30)]


def test_plan_audio_lasts_as_long_as_the_frames():
    audio = {"waveform": torch.rand(1, 2, 48000), "sample_rate": 48000}
    for values in ({"speed": 1.7}, {"hold_start": 3, "hold_end": 2}, {"length_mode": "custom", "length": 100}, {"direction": "bounce", "speed": 0.4}):
        plan = frame_plan(30, 30, 25, **values)
        out = plan_audio(audio, plan, 30, 25, values.get("speed", 1.0))
        assert out["waveform"].shape == (1, 2, round(len(plan.indices) * 48000 / 25))
    assert plan_audio(None, plan, 30, 25) is None


def test_tempo_keeps_the_level():
    assert torch.allclose(change_tempo(torch.ones(1, 1, 1000), 400), torch.ones(1, 1, 400), atol=1e-5)
