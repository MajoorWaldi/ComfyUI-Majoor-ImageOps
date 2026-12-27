import torch
from comfy_api.latest import io

from ._effect import CATEGORY, image_input, mask_input, media_outputs, run_filter
from .core.alpha import split_rgba
from .core.params import true_frames


class ImageOpsInvert(io.ComfyNode):

    @classmethod
    def define_schema(cls) -> io.Schema:
        return io.Schema(
            node_id="ImageOpsInvert",
            display_name="〽️ Image Ops Invert",
            category=CATEGORY,
            essentials_category="Image Tools",
            description="Invert RGB, and optionally alpha.",
            search_aliases=["invert", "negative", "alpha invert", "reverse"],
            inputs=[
                io.Boolean.Input("bypass", default=False),
                io.Boolean.Input("invert_mask", default=False),
                io.Boolean.Input("invert_alpha", default=False, tooltip="Also invert the alpha channel of RGBA images."),
                image_input(),
                mask_input(),
            ],
            outputs=media_outputs(),
        )

    @classmethod
    def execute(cls, bypass, invert_mask, invert_alpha, image=None, mask=None) -> io.NodeOutput:
        def process(source, frames):
            rgb, alpha = split_rgba(source)
            if alpha is None:
                return 1.0 - rgb
            flipped = true_frames(invert_alpha, frames)
            if flipped:
                alpha = alpha.clone()
                alpha[flipped] = 1.0 - alpha[flipped]
            return torch.cat([1.0 - rgb, alpha], dim=-1)

        return run_filter(image, mask, invert_mask, bypass, process, working_set=4.0)
