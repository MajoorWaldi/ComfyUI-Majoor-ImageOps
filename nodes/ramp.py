import torch
from comfy_api.latest import io

from ._effect import CATEGORY
from .constant import generator_output, generator_outputs
from .core.color import hex_to_rgb
from .core.params import scalar

EASING = {
    "linear": lambda t: t,
    "ease_in": lambda t: t * t,
    "ease_out": lambda t: 1.0 - (1.0 - t) * (1.0 - t),
    "smoothstep": lambda t: t * t * (3.0 - 2.0 * t),
}


class ImageOpsRamp(io.ComfyNode):

    @classmethod
    def define_schema(cls) -> io.Schema:
        return io.Schema(
            node_id="ImageOpsRamp",
            display_name="〽️ Image Ops Ramp",
            category=CATEGORY,
            essentials_category="Image Tools",
            description="Linear or radial gradient between two colors.",
            search_aliases=["ramp", "gradient", "linear gradient", "radial gradient"],
            inputs=[
                io.Int.Input("width", default=1024, min=1, max=8192, step=1),
                io.Int.Input("height", default=1024, min=1, max=8192, step=1),
                io.Int.Input("frame_count", default=1, min=1, max=4096, step=1),
                io.Color.Input("color_a", default="#ffffff", tooltip="Color at the start point."),
                io.Color.Input("color_b", default="#000000", tooltip="Color at the end point."),
                io.Float.Input("alpha", default=1.0, min=0.0, max=1.0, step=0.01, display_mode=io.NumberDisplay.slider),
                io.Float.Input("start_x", default=0.0, min=-2.0, max=3.0, step=0.001, tooltip="Fraction of the width."),
                io.Float.Input("start_y", default=0.5, min=-2.0, max=3.0, step=0.001, tooltip="Fraction of the height."),
                io.Float.Input("end_x", default=1.0, min=-2.0, max=3.0, step=0.001, tooltip="Fraction of the width."),
                io.Float.Input("end_y", default=0.5, min=-2.0, max=3.0, step=0.001, tooltip="Fraction of the height."),
                io.Combo.Input("ramp_shape", options=["linear", "radial"], default="linear", tooltip="radial is a circle centered on the start point."),
                io.Combo.Input("ramp_mode", options=list(EASING), default="linear"),
                io.Boolean.Input("invert", default=False),
            ],
            outputs=generator_outputs(),
        )

    @classmethod
    def execute(cls, width, height, frame_count, color_a, color_b, alpha, start_x, start_y, end_x, end_y, ramp_shape, ramp_mode, invert) -> io.NodeOutput:
        width, height = scalar(width, int), scalar(height, int)
        # Pixel space: radial ramps stay round and linear ramps perpendicular on any aspect ratio.
        x = torch.arange(width).view(1, -1) + 0.5 - scalar(start_x) * width
        y = torch.arange(height).view(-1, 1) + 0.5 - scalar(start_y) * height
        dx, dy = (scalar(end_x) - scalar(start_x)) * width, (scalar(end_y) - scalar(start_y)) * height
        length = max(dx * dx + dy * dy, 1e-6)
        t = torch.hypot(x, y) / length ** 0.5 if ramp_shape == "radial" else (x * dx + y * dy) / length
        t = t.clamp(0.0, 1.0)
        t = EASING[scalar(ramp_mode, str)](1.0 - t if scalar(invert, bool) else t).unsqueeze(-1)
        first, last = torch.tensor(hex_to_rgb(scalar(color_a, str))), torch.tensor(hex_to_rgb(scalar(color_b, str)))
        return generator_output(first + (last - first) * t, scalar(alpha), scalar(frame_count, int), "ImageOps Ramp")
