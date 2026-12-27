"""Frames selected by ComfyUI's native VIDEO_EDIT trim."""
import math


def trim_frame_range(edit, fps, frame_count):
    if frame_count <= 0 or not math.isfinite(fps) or fps <= 0:
        raise ValueError('Video edit requires a non-empty source and a positive frame rate.')
    trim = (edit or {}).get('trim') or {}
    start = float(trim.get('start_time', 0))
    duration = float(trim.get('duration', 0))
    if not math.isfinite(start) or not math.isfinite(duration) or duration < 0:
        raise ValueError('Video edit requires finite times and a non-negative duration.')
    total_duration = frame_count / fps
    start = max(0.0, total_duration + start if start < 0 else start)
    first = min(frame_count - 1, max(0, int(start * fps + 0.5)))
    count = max(1, int(duration * fps + 0.5)) if duration > 0 else frame_count
    return first, min(frame_count - 1, first + count - 1)
