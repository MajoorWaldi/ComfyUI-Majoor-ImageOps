"""Crop and aspect-ratio arithmetic, in whole pixels."""
from __future__ import annotations

ASPECT_RATIOS = {"custom": None, "1:1": 1.0, "3:4": 3 / 4, "4:3": 4 / 3, "16:9": 16 / 9, "9:16": 9 / 16}


def crop_box(source_w: int, source_h: int, ratio: float, center_x: float, center_y: float, scale: float) -> tuple[int, int, int, int]:
    """Largest x, y, width, height box of this ratio, scaled around a center and kept inside the source."""
    if source_w / source_h > ratio:
        width, height = min(source_w, round(source_h * ratio)), source_h
    else:
        width, height = source_w, min(source_h, round(source_w / ratio))
    scale = max(0.05, min(1.0, scale))
    width, height = max(1, round(width * scale)), max(1, round(height * scale))
    x = max(0, min(source_w - width, round(center_x * source_w - width / 2.0)))
    y = max(0, min(source_h - height, round(center_y * source_h - height / 2.0)))
    return x, y, width, height
