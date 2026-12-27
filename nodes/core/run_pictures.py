"""Pictures a run leaves in the temp folder for the live previews."""
import os

import torch
from comfy_api.latest import io, ui

from .sampling import resize_image

MAX_PICTURES = 240


def save_pictures(frames: torch.Tensor, name: str, largest: int, cls=None) -> dict:
    """Copies of a clip spread over its length, no side longer than `largest`."""
    count, height, width = frames.shape[:3]
    kept = min(count, MAX_PICTURES)
    shrink = min(1.0, largest / max(width, height))
    size = max(1, round(width * shrink)), max(1, round(height * shrink))
    small = torch.cat([resize_image(frames[i * count // kept][None].float(), *size) for i in range(kept)]).clamp(0.0, 1.0)
    return {"count": count, "files": ui.ImageSaveHelper.save_images(small, f"imageops_{name}_{os.urandom(4).hex()}", io.FolderType.temp, cls, compress_level=1)}
