import json

import torch
from comfy_api.latest import io

from ._effect import CATEGORY, clip_output, image_input, mask_input, media_outputs, process_chunks
from .core import matte as mattes
from .core.alpha import alpha_mask
from .core.color import hex_to_rgb, luma
from .core.masks import prepare_mask
from .core.media import load_clip
from .core.params import all_true, param_tensor, scalar, true_frames


def parse_key_colors(key_colors: str, key_color: str) -> list[tuple[float, float, float]]:
    """Colors picked in the node UI, stored as a JSON list, or the single key color."""
    try:
        colors = [hex_to_rgb(color) for color in json.loads(key_colors) if isinstance(color, str)]
    except (ValueError, TypeError):
        colors = []
    return colors or [hex_to_rgb(key_color)]


def chroma_plane(rgb: torch.Tensor) -> torch.Tensor:
    """Rec.709 Cb and Cr: what is left of a color without its brightness."""
    y = luma(rgb)
    return torch.cat([(rgb[..., 2:3] - y) / 1.8556, (rgb[..., 0:1] - y) / 1.5748], dim=-1)


def key_distance(rgb: torch.Tensor, mode: str, colors: list[tuple[float, float, float]]) -> torch.Tensor:
    """[B,H,W] distance to the closest key color in [0,1], or luma in luma mode."""
    rgb = rgb.clamp(0.0, 1.0)
    if mode == "luma":
        return luma(rgb)[..., 0]
    keys = torch.tensor(colors, device=rgb.device, dtype=rgb.dtype)
    if mode == "chroma":
        rgb, keys, scale = chroma_plane(rgb), chroma_plane(keys), 1.0
    else:
        scale = 3.0 ** 0.5
    return torch.stack([(rgb - key).norm(dim=-1) for key in keys]).amin(dim=0) / scale


def despill_rgb(rgb: torch.Tensor, screen: tuple[float, float, float], amount: torch.Tensor, mode: str) -> torch.Tensor:
    """Limit the screen channel by the two others."""
    index = max(range(3), key=lambda i: screen[i])
    a, b = (rgb[..., i:i + 1] for i in range(3) if i != index)
    limit = {"average": (a + b) / 2.0, "max": torch.maximum(a, b), "min": torch.minimum(a, b)}[mode]
    channel = rgb[..., index:index + 1]
    channel = channel + (torch.minimum(channel, limit) - channel) * amount
    return torch.cat([channel if i == index else rgb[..., i:i + 1] for i in range(3)], dim=-1)


class ImageOpsKeyer(io.ComfyNode):

    @classmethod
    def define_schema(cls) -> io.Schema:
        return io.Schema(
            node_id="ImageOpsKeyer",
            display_name="〽️ ImageOps Keyer",
            category=CATEGORY,
            essentials_category="Image Tools",
            description="Pull a matte from a screen color or from luma, clean it, and despill the foreground.",
            search_aliases=["keyer", "key", "chroma", "green screen", "blue screen", "luma key", "matte", "despill"],
            inputs=[
                io.Boolean.Input("bypass", default=False),
                io.Combo.Input("mode", options=["color", "luma", "chroma"], default="color", tooltip="color: RGB distance. chroma: hue and saturation only, for unevenly lit screens. luma: brightness."),
                io.Color.Input("key_color", default="#00ff00"),
                io.String.Input("key_colors", default="", multiline=False, tooltip="Colors picked in the preview, as a JSON list."),
                io.Float.Input("tolerance", default=0.25, min=0.0, max=1.0, step=0.01, display_mode=io.NumberDisplay.slider, tooltip="Distance to the key that is fully transparent."),
                io.Float.Input("softness", default=0.10, min=0.0, max=1.0, step=0.01, display_mode=io.NumberDisplay.slider, tooltip="Width of the transition after the tolerance."),
                io.Float.Input("gain", default=1.0, min=0.0, max=4.0, step=0.01, display_mode=io.NumberDisplay.slider, tooltip="Multiplies the matte."),
                io.Float.Input("blur", default=0.0, min=0.0, max=64.0, step=0.1, display_mode=io.NumberDisplay.slider, tooltip="Softens the matte, in pixels."),
                io.Float.Input("despill", default=0.0, min=0.0, max=1.0, step=0.01, display_mode=io.NumberDisplay.slider, tooltip="Removes the screen color reflected on the foreground."),
                io.Boolean.Input("invert", default=False, tooltip="Keep the keyed color instead."),
                io.Boolean.Input("invert_mask", default=False),
                image_input(),
                mask_input("Garbage matte: areas at 0 are removed whatever the key."),
                io.Float.Input("clip_black", default=0.0, min=0.0, max=1.0, step=0.01, display_mode=io.NumberDisplay.slider, optional=True, tooltip="Matte values below become transparent."),
                io.Float.Input("clip_white", default=1.0, min=0.0, max=1.0, step=0.01, display_mode=io.NumberDisplay.slider, optional=True, tooltip="Matte values above become opaque."),
                io.Int.Input("grow", default=0, min=-64, max=64, step=1, display_mode=io.NumberDisplay.slider, optional=True, tooltip="Expands the matte in pixels. Negative values erode it."),
                io.Combo.Input("despill_mode", options=["average", "max", "min"], default="average", optional=True, tooltip="Limit of the screen channel: average, highest or lowest of the two others."),
                io.Combo.Input("output", options=["straight", "premultiplied", "matte"], default="straight", optional=True, tooltip="straight for ImageOps Merge and Comp. premultiplied shows the subject on black. matte shows the key."),
            ],
            outputs=media_outputs(),
        )

    @classmethod
    def execute(cls, bypass, mode, key_color, key_colors, tolerance, softness, gain, blur, despill, invert, invert_mask, image=None, mask=None,
                clip_black=0.0, clip_white=1.0, grow=0, despill_mode="average", output="straight") -> io.NodeOutput:
        clip = load_clip(image)
        if all_true(bypass):
            return clip_output(clip, alpha_mask(clip.frames))
        mode, view = scalar(mode, str), scalar(output, str)
        colors = parse_key_colors(scalar(key_colors, str), scalar(key_color, str))

        def process(source, frames, garbage):
            def value(param):
                return param_tensor(param, frames, source)[..., 0]

            rgb = source[..., :3]
            low = value(tolerance)
            matte = mattes.smoothstep(low, low + value(softness).clamp(min=1e-4), key_distance(rgb, mode, colors))
            matte = mattes.levels((matte * value(gain)).clamp(0.0, 1.0), scalar(clip_black), scalar(clip_white))
            matte = mattes.feather(mattes.grow(matte, scalar(grow, int)), round(scalar(blur)))
            flipped = true_frames(invert, frames)
            matte[flipped] = 1.0 - matte[flipped]
            if garbage is not None:
                matte = matte * garbage
            if mode != "luma":
                rgb = despill_rgb(rgb, colors[0], param_tensor(despill, frames, source), scalar(despill_mode, str))
            matte = matte * alpha_mask(source)
            alpha = matte.unsqueeze(-1)
            if view == "matte":
                return alpha.expand(-1, -1, -1, 3), matte
            return torch.cat([rgb * alpha if view == "premultiplied" else rgb, alpha], dim=-1), matte

        out, matte = process_chunks(clip.frames, process, 10.0, prepare_mask(mask, *clip.frames.shape[:3], invert=invert_mask))
        return clip_output(clip.with_frames(out), matte)
