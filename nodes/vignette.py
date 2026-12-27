import torch
from comfy_api.latest import io

from ._effect import CATEGORY, image_input, mask_input, media_outputs, run_filter
from .core.color import hex_to_rgb
from .core.matte import smoothstep
from .core.params import param_tensor, scalar
from .core.sampling import pixel_grid


class ImageOpsVignette(io.ComfyNode):

    @classmethod
    def define_schema(cls) -> io.Schema:
        return io.Schema(
            node_id="ImageOpsVignette",
            display_name="〽️ Image Ops Vignette",
            category=CATEGORY,
            essentials_category="Image Tools",
            description="Darken or tint the frame edges with a round falloff.",
            search_aliases=["vignette", "lens", "darken edges", "falloff"],
            inputs=[
                io.Boolean.Input("bypass", default=False),
                io.Float.Input("amount", default=0.5, min=0.0, max=1.0, step=0.01, display_mode=io.NumberDisplay.slider, round=0.001),
                io.Float.Input("size", default=1.0, min=0.0, max=2.0, step=0.01, display_mode=io.NumberDisplay.slider, round=0.001, tooltip="Distance from the center, in units of the short side, where the vignette is full."),
                io.Float.Input("softness", default=0.6, min=0.01, max=2.0, step=0.01, display_mode=io.NumberDisplay.slider, round=0.001, tooltip="Width of the falloff inside size."),
                io.Float.Input("center_x", default=0.5, min=-1.0, max=2.0, step=0.01, display_mode=io.NumberDisplay.slider, round=0.001),
                io.Float.Input("center_y", default=0.5, min=-1.0, max=2.0, step=0.01, display_mode=io.NumberDisplay.slider, round=0.001),
                io.Color.Input("color", default="#000000", tooltip="Color the edges fade to."),
                io.Boolean.Input("invert_mask", default=False),
                image_input(),
                mask_input(),
            ],
            outputs=media_outputs(),
        )

    @classmethod
    def execute(cls, bypass, amount, size, softness, center_x, center_y, color, invert_mask, image=None, mask=None) -> io.NodeOutput:
        def process(source, frames):
            height, width = source.shape[1:3]
            x, y = pixel_grid(height, width, source)
            dx = (x[..., None] - param_tensor(center_x, frames, source) * width) / min(width, height)
            dy = (y[..., None] - param_tensor(center_y, frames, source) * height) / min(width, height)
            outer = param_tensor(size, frames, source).clamp(min=1e-4)
            inner = (outer - param_tensor(softness, frames, source)).clamp(min=0.0)
            falloff = smoothstep(inner, torch.maximum(outer, inner + 1e-4), torch.hypot(dx, dy)) * param_tensor(amount, frames, source)
            tint = torch.tensor(hex_to_rgb(scalar(color, str)), device=source.device)
            return torch.cat([torch.lerp(source[..., :3], tint.expand_as(source[..., :3]), falloff), source[..., 3:]], dim=-1)

        return run_filter(image, mask, invert_mask, bypass, process)
