import math

import torch
from comfy_api.latest import io

from ._effect import CATEGORY, image_input, mask_input, media_outputs, run_filter
from .core.alpha import ensure_rgba, premultiply, unpremultiply
from .core.params import param_tensor
from .core.sampling import pixel_grid, sample_at


class ImageOpsChromaticAberration(io.ComfyNode):

    @classmethod
    def define_schema(cls) -> io.Schema:
        return io.Schema(
            node_id="ImageOpsChromaticAberration",
            display_name="〽️ Image Ops Chromatic Aberration",
            category=CATEGORY,
            essentials_category="Image Tools",
            description="Lateral chromatic aberration: scales red and blue in opposite directions around a center.",
            search_aliases=["chromatic aberration", "fringe", "fringing", "lens", "color fringe", "ca"],
            inputs=[
                io.Boolean.Input("bypass", default=False),
                io.Float.Input("amount", default=2.0, min=-30.0, max=30.0, step=0.1, display_mode=io.NumberDisplay.slider, round=0.01, tooltip="Shift in pixels at the frame corner. Positive moves red outward and blue inward."),
                io.Float.Input("center_x", default=0.5, min=-1.0, max=2.0, step=0.01, display_mode=io.NumberDisplay.slider, round=0.001),
                io.Float.Input("center_y", default=0.5, min=-1.0, max=2.0, step=0.01, display_mode=io.NumberDisplay.slider, round=0.001),
                io.Boolean.Input("invert_mask", default=False),
                image_input(),
                mask_input(),
            ],
            outputs=media_outputs(),
        )

    @classmethod
    def execute(cls, bypass, amount, center_x, center_y, invert_mask, image=None, mask=None) -> io.NodeOutput:
        def process(source, frames):
            height, width = source.shape[1:3]
            x, y = pixel_grid(height, width, source)
            cx = param_tensor(center_x, frames, source)[..., 0] * width
            cy = param_tensor(center_y, frames, source)[..., 0] * height
            shift = param_tensor(amount, frames, source)[..., 0] / (math.hypot(width, height) / 2.0)
            rgba = ensure_rgba(source)
            rgba = torch.cat([premultiply(rgba[..., :3], rgba[..., 3:]), rgba[..., 3:]], dim=-1)

            def channel(index, scale):
                shifted = sample_at(rgba, (x - cx) * scale + cx, (y - cy) * scale + cy, padding="border")
                return unpremultiply(shifted[..., index:index + 1], shifted[..., 3:4])

            # Reading closer to the center magnifies the channel, moving it outward.
            return torch.cat([channel(0, 1.0 - shift), source[..., 1:2], channel(2, 1.0 + shift), source[..., 3:]], dim=-1)

        return run_filter(image, mask, invert_mask, bypass, process, working_set=8.0)
