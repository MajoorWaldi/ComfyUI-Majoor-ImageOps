import pytest
from nodes.core.video_edit import trim_frame_range


def test_native_trim_seconds_to_inclusive_frames():
    assert trim_frame_range({'trim': {'start_time': 0.5, 'duration': 1}}, 30, 100) == (15, 44)
    assert trim_frame_range({'trim': {'start_time': -1, 'duration': 0}}, 30, 100) == (70, 99)
    assert trim_frame_range({}, 30, 100) == (0, 99)
    assert trim_frame_range({'trim': {'start_time': 100, 'duration': 1}}, 30, 100) == (99, 99)
    for duration in [-1, float('nan'), float('inf')]:
        with pytest.raises(ValueError): trim_frame_range({'trim': {'duration': duration}}, 30, 100)
