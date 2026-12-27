"""Execution paths and socket definitions shared by the nodes that process a clip.

`run_filter` drives pixel and neighborhood effects, `run_warp` drives geometry.
Both decode the input once, stream it through the compute device in chunks that
fit in free memory, and return the image, mask and video outputs.
"""
from __future__ import annotations

import torch
from comfy_api.latest import io

from ._progress import start_progress
from .core.alpha import premultiply, split_rgba
from .core.masks import apply_mask_mix, output_mask, prepare_mask
from .core.media import Clip, load_clip
from .core.memory import check_interrupted, compute_plan, to_intermediate
from .core.params import all_true, true_frames
from .core.sampling import fill_uncovered, finish_premultiplied, resize, resize_image
from .core.video_io import clip_to_video

CATEGORY = "image/imageops"
FILL_MODES = ["transparent", "mirror", "stretch", "expand", "color"]


def image_input(tooltip: str = "IMAGE batch or VIDEO.") -> io.MultiType.Input:
    return io.MultiType.Input("image", types=[io.Image, io.Video], display_name="Images/Video", optional=True, tooltip=tooltip, extra_dict={"forceInput": True})


def mask_input(tooltip: str = "Limits the effect: 0 keeps the source, 1 shows the result.") -> io.Mask.Input:
    return io.Mask.Input("mask", optional=True, tooltip=tooltip)


def matte_input() -> io.Mask.Input:
    return mask_input("Matte that moves with the image.")


def working_space_input() -> io.Combo.Input:
    return io.Combo.Input("working_space", options=["linear", "srgb"], default="linear", optional=True, tooltip="linear mixes pixels like light, so highlights spread and edges keep their brightness. srgb mixes the encoded values.")


def media_outputs() -> list:
    return [
        io.Image.Output("image", display_name="image"),
        io.Mask.Output("mask", display_name="mask", tooltip="The connected mask, or the image alpha."),
        io.Video.Output("video", display_name="video", tooltip="Same frames as VIDEO, with the source audio and frame rate."),
    ]


def clip_output(clip: Clip, mask: torch.Tensor, ui: dict | None = None) -> io.NodeOutput:
    clip = clip.with_frames(to_intermediate(clip.frames))
    return io.NodeOutput(clip.frames, to_intermediate(mask), clip_to_video(clip), ui=ui)


def process_chunks(frames: torch.Tensor, process, working_set: float, *companions: torch.Tensor | None) -> list[torch.Tensor]:
    """Call `process(chunk, frame_indices, *companion_chunks)` over the clip and join what it returns.

    `process` returns one tensor or a tuple of tensors, each with the chunk as batch.
    """
    count, height, width, channels = frames.shape
    device, chunk = compute_plan(count, height * width * channels * 4, working_set)
    progress = start_progress(count)
    parts: list[list[torch.Tensor]] = []
    for start in range(0, count, chunk):
        check_interrupted()
        indices = range(start, min(count, start + chunk))
        window = slice(start, indices.stop)
        source = frames[window].to(device=device, dtype=torch.float32)
        extra = [None if item is None else item[window].to(device=device, dtype=torch.float32) for item in companions]
        out = process(source, indices, *extra)
        out = out if isinstance(out, tuple) else (out,)
        parts.append([to_intermediate(item) for item in out])
        progress.update(len(indices))
    if len(parts) == 1:
        return parts[0]
    return [torch.cat(items, dim=0) for items in zip(*parts)]


def run_filter(image, mask, invert_mask, bypass, process, *, working_set: float = 6.0, mix=1.0) -> io.NodeOutput:
    """Effect keeping the frame size. `process(source, frame_indices)` returns the processed chunk."""
    clip = image if isinstance(image, Clip) else load_clip(image)
    frames = clip.frames
    effect_mask = prepare_mask(mask, *frames.shape[:3], invert=invert_mask)
    if not all_true(bypass):
        def filtered(source, indices, matte):
            result = apply_mask_mix(source, process(source, indices), matte, mix)
            kept = true_frames(bypass, indices)
            if kept:
                result = result.clone()
                result[kept] = source[kept] if result.shape[-1] == source.shape[-1] else torch.cat([source[kept], torch.ones_like(source[kept][..., :1])], dim=-1)
            return result
        (frames,) = process_chunks(frames, filtered, working_set, effect_mask)
    return clip_output(clip.with_frames(frames), output_mask(effect_mask, clip.frames, invert_mask))


def run_warp(image, mask, invert_mask, bypass, process, *, fill_mode: str = "transparent", fill_color: str = "#000000", working_set: float = 10.0) -> io.NodeOutput:
    """Geometry carrying the matte with the image.

    `process(layers, frame_indices)` resamples [B,H,W,5] layers: premultiplied RGB,
    alpha and matte. The mask output is the resampled matte, empty outside the image.
    """
    clip = image if isinstance(image, Clip) else load_clip(image)
    return warp_clip(clip, mask, invert_mask, bypass, process, fill_mode=fill_mode, fill_color=fill_color, working_set=working_set)


def warp_clip(clip: Clip, mask, invert_mask, bypass, process, *, fill_mode="transparent", fill_color="#000000", working_set=10.0) -> io.NodeOutput:
    frames = clip.frames
    matte = output_mask(prepare_mask(mask, *frames.shape[:3], invert=invert_mask), frames, invert_mask)
    if all_true(bypass):
        return clip_output(clip, matte)

    def warped(source, indices, matte):
        rgb, alpha = split_rgba(source)
        coverage = torch.ones_like(matte.unsqueeze(-1)) if alpha is None else alpha.clamp(0.0, 1.0)
        layers = process(torch.cat([premultiply(rgb, coverage), coverage, matte.unsqueeze(-1)], dim=-1), indices)
        out = finish_premultiplied(layers[..., :4])
        height, width = out.shape[1:3]
        out = fill_uncovered(out, resize_image(source, width, height), fill_mode, fill_color)
        out = out[..., :source.shape[-1]]
        out_matte = layers[..., 4].clamp(0.0, 1.0)
        kept = true_frames(bypass, indices)
        if kept:
            out[kept] = resize_image(source[kept], width, height)
            out_matte[kept] = resize(matte[kept].unsqueeze(-1), width, height, "bilinear")[..., 0]
        return out, out_matte

    out, out_matte = process_chunks(frames, warped, working_set, matte)
    return clip_output(clip.with_frames(out), out_matte)
