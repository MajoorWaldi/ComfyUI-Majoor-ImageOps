import torch
from comfy_api.latest import io

from ._effect import CATEGORY, image_input, mask_input, media_outputs, run_filter
from .core.alpha import split_rgba
from .core.params import param_tensor


class ImageOpsClamp(io.ComfyNode):

    @classmethod
    def define_schema(cls) -> io.Schema:
        return io.Schema(
            node_id="ImageOpsClamp",
            display_name="〽️ Image Ops Clamp",
            category=CATEGORY,
            essentials_category="Image Tools",
            description="Limit RGB values to a range. Alpha is kept.",
            search_aliases=["clamp", "clip", "limit", "range"],
            inputs=[
                io.Boolean.Input("bypass", default=False),
                io.Float.Input("min_v", default=0.0, min=-10.0, max=10.0, step=0.01, round=0.001, tooltip="Values below are raised to this."),
                io.Float.Input("max_v", default=1.0, min=-10.0, max=10.0, step=0.01, round=0.001, tooltip="Values above are lowered to this."),
                io.Boolean.Input("invert_mask", default=False),
                image_input(),
                mask_input(),
            ],
            outputs=media_outputs(),
        )

    @classmethod
    def execute(cls, bypass, min_v, max_v, invert_mask, image=None, mask=None) -> io.NodeOutput:
        def process(source, frames):
            rgb, alpha = split_rgba(source)
            low, high = param_tensor(min_v, frames, source), param_tensor(max_v, frames, source)
            rgb = torch.maximum(torch.minimum(rgb, torch.maximum(low, high)), torch.minimum(low, high))
            return rgb if alpha is None else torch.cat([rgb, alpha], dim=-1)

        return run_filter(image, mask, invert_mask, bypass, process, working_set=4.0)
