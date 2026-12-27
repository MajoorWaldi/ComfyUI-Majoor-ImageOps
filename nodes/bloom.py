import torch
from comfy_api.latest import io

from ._effect import CATEGORY, image_input, mask_input, media_outputs, run_filter, working_space_input
from .core.alpha import alpha_mask
from .core.color import srgb_to_linear
from .core.filters import blur
from .core.params import param_tensor, scalar
from .core.sampling import in_linear_light


class ImageOpsBloom(io.ComfyNode):

    @classmethod
    def define_schema(cls) -> io.Schema:
        return io.Schema(
            node_id="ImageOpsBloom",
            display_name="〽️ Image Ops Bloom",
            category=CATEGORY,
            essentials_category="Image Tools",
            description="Glow that spreads from the highlights and adds to the image.",
            search_aliases=["bloom", "glow", "highlight glow", "lens"],
            inputs=[
                io.Boolean.Input("bypass", default=False),
                io.Float.Input("threshold", default=0.8, min=0.0, max=4.0, step=0.01, display_mode=io.NumberDisplay.slider, round=0.001, tooltip="Image value above which pixels start to glow."),
                io.Float.Input("intensity", default=0.5, min=0.0, max=4.0, step=0.01, display_mode=io.NumberDisplay.slider, round=0.001, tooltip="Strength of the added glow."),
                io.Int.Input("radius", default=12, min=0, max=128, step=1, display_mode=io.NumberDisplay.slider, tooltip="Reach of the glow in pixels."),
                io.Boolean.Input("invert_mask", default=False),
                image_input(),
                mask_input(),
                working_space_input(),
            ],
            outputs=media_outputs(),
        )

    @classmethod
    def execute(cls, bypass, threshold, intensity, radius, invert_mask, working_space="linear", image=None, mask=None) -> io.NodeOutput:
        linear = scalar(working_space, str) == "linear"

        def process(source, frames):
            level = param_tensor(threshold, frames, source)
            level = srgb_to_linear(level) if linear else level
            strength = param_tensor(intensity, frames, source)

            def glow(image):
                rgb = image[..., :3] * alpha_mask(image).unsqueeze(-1)
                peak = rgb.amax(dim=-1, keepdim=True)
                highlights = rgb * ((peak - level) / peak.clamp(min=1e-6)).clamp(min=0.0)
                return torch.cat([image[..., :3] + blur(highlights, radius, 0.0, "gaussian", frames) * strength, image[..., 3:]], dim=-1)

            return in_linear_light(source, glow, linear)

        return run_filter(image, mask, invert_mask, bypass, process, working_set=10.0)
