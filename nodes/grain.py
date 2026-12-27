import math

import torch
from comfy_api.latest import io

from ._effect import CATEGORY, image_input, mask_input, media_outputs, run_filter
from .core.blend import blend_rgb
from .core.color import luma
from .core.media import frame_rate, load_clip
from .core.noise import pixel_hash
from .core.params import param_tensor, scalar
from .core.sampling import pixel_grid, sample_at


def grain_field(height: int, width: int, seed: int, channels: int, frame: int, size: float, device) -> torch.Tensor:
    """[H,W,C] zero-mean grain with the spread of uniform noise in +-0.5 and a bell-shaped density."""
    grid_h, grid_w = math.ceil(height / size), math.ceil(width / size)
    y = torch.arange(grid_h, device=device).view(-1, 1)
    x = torch.arange(grid_w, device=device).view(1, -1)
    grain = torch.stack([(pixel_hash(x, y, seed, c, frame) + pixel_hash(x, y, seed, c + 3, frame) - 1.0) * math.sqrt(0.5) for c in range(channels)], dim=-1)
    if size == 1.0:
        return grain
    px, py = pixel_grid(height, width, grain)
    return sample_at(grain[None], px[None] / size, py[None] / size, padding="border")[0]


class ImageOpsGrain(io.ComfyNode):

    @classmethod
    def define_schema(cls) -> io.Schema:
        return io.Schema(
            node_id="ImageOpsGrain",
            display_name="〽️ ImageOps Grain",
            category=CATEGORY,
            essentials_category="Image Tools",
            description="Film grain, identical on every device for a given seed.",
            search_aliases=["grain", "film grain", "noise", "texture"],
            inputs=[
                io.Boolean.Input("bypass", default=False),
                io.Float.Input("amount", default=0.08, min=0.0, max=1.0, step=0.001, display_mode=io.NumberDisplay.slider),
                io.Combo.Input("blend_mode", options=["add", "overlay", "soft_light"], default="add"),
                io.Float.Input("size", default=1.0, min=1.0, max=8.0, step=0.1, display_mode=io.NumberDisplay.slider, tooltip="Size of the grain in pixels."),
                io.Float.Input("luma_response", default=0.0, min=0.0, max=1.0, step=0.01, display_mode=io.NumberDisplay.slider, tooltip="0 is uniform. 1 keeps the grain in the midtones, as film does."),
                io.Boolean.Input("monochrome", default=True),
                io.Boolean.Input("animated", default=True, tooltip="New grain on every frame."),
                io.Int.Input("frame_length", default=1, min=1, max=256, step=1, tooltip="Frames to produce from a single image."),
                io.Float.Input("fps", default=12.0, min=1.0, max=120.0, step=0.1, tooltip="Frame rate of the output when the input is not a VIDEO."),
                io.Int.Input("seed", default=12345, min=0, max=0xFFFFFFFFFFFFFFFF),
                io.Boolean.Input("invert_mask", default=False),
                image_input(),
                mask_input(),
            ],
            outputs=media_outputs(),
        )

    @classmethod
    def execute(cls, bypass, amount, blend_mode, size, luma_response, monochrome, animated, frame_length, fps, seed, invert_mask, image=None, mask=None) -> io.NodeOutput:
        clip = load_clip(image)
        if not clip.is_video:
            clip = clip.with_frames(clip.frames, frame_rate=frame_rate(scalar(fps)))
            if clip.frames.shape[0] == 1:
                clip = clip.with_frames(clip.frames.expand(scalar(frame_length, int), -1, -1, -1))
        mode, channels = scalar(blend_mode, str), 1 if scalar(monochrome, bool) else 3

        def process(source, frames):
            height, width = source.shape[1:3]
            rgb = source[..., :3]
            grain = torch.stack([grain_field(height, width, scalar(seed, int, i), channels, i if scalar(animated, bool) else 0, scalar(size, index=i), source.device) for i in frames])
            y = luma(rgb).clamp(0.0, 1.0)
            strength = param_tensor(amount, frames, source) * torch.lerp(torch.ones_like(y), 4.0 * y * (1.0 - y), scalar(luma_response))
            if mode == "add":
                rgb = rgb + grain * strength
            else:
                rgb = rgb + (blend_rgb(rgb, 0.5 + grain.expand_as(rgb), mode) - rgb) * strength
            return torch.cat([rgb, source[..., 3:]], dim=-1)

        return run_filter(clip, mask, invert_mask, bypass, process, working_set=8.0)
