import torch
from comfy_api.latest import io

from ._effect import CATEGORY
from ._progress import start_progress
from .core.color import hex_to_rgb
from .core.memory import check_budget, check_interrupted, compute_plan, to_intermediate
from .core.noise import fractal_noise
from .core.params import scalar


class ImageOpsNoise(io.ComfyNode):

    @classmethod
    def define_schema(cls) -> io.Schema:
        return io.Schema(
            node_id="ImageOpsNoise",
            display_name="〽️ Image Ops Noise",
            category=CATEGORY,
            essentials_category="Image Tools",
            description="Animated procedural noise between two colors. The mask is the noise itself.",
            search_aliases=["noise", "perlin", "value noise", "procedural", "texture"],
            inputs=[
                io.Int.Input("width", default=1024, min=64, max=8192, step=64),
                io.Int.Input("height", default=1024, min=64, max=8192, step=64),
                io.Int.Input("frame_length", default=1, min=1, max=256, step=1, tooltip="Number of frames to generate."),
                io.Float.Input("fps", default=12.0, min=1.0, max=120.0, step=0.1, round=0.001, tooltip="Playback rate of the preview."),
                io.Int.Input("seed", default=0, min=0, max=2147483647, step=1),
                io.Combo.Input("basis", options=["perlin", "value", "white"], default="perlin"),
                io.Combo.Input("fractal_mode", options=["none", "fbm", "turbulence", "ridged"], default="fbm"),
                io.Float.Input("scale", default=160.0, min=1.0, max=4096.0, step=1.0, round=0.01, tooltip="Size of the largest features in pixels."),
                io.Int.Input("octaves", default=5, min=1, max=12, step=1, display_mode=io.NumberDisplay.slider, tooltip="Layers of detail, each twice as fine."),
                io.Float.Input("gain", default=0.5, min=0.0, max=1.0, step=0.01, display_mode=io.NumberDisplay.slider, round=0.001, tooltip="Strength of each octave relative to the previous one."),
                io.Float.Input("offset_z", default=0.0, min=-65536.0, max=65536.0, step=1.0, round=0.01, tooltip="Position in the evolution of the noise."),
                io.Float.Input("animation_speed", default=1.0, min=0.0, max=512.0, step=0.1, round=0.01, tooltip="Evolution per frame."),
                io.Boolean.Input("seamless", default=False, tooltip="Tile without visible seams."),
                io.Float.Input("contrast", default=1.0, min=0.0, max=4.0, step=0.01, display_mode=io.NumberDisplay.slider, round=0.001),
                io.Boolean.Input("invert", default=False),
                io.Color.Input("low_color", default="#000000", tooltip="Color of the low values."),
                io.Color.Input("high_color", default="#ffffff", tooltip="Color of the high values."),
            ],
            outputs=[
                io.Image.Output("image", display_name="image"),
                io.Mask.Output("mask", display_name="mask"),
            ],
        )

    @classmethod
    def execute(cls, width, height, frame_length, fps, seed, basis, fractal_mode, scale, octaves, gain, offset_z, animation_speed, seamless, contrast, invert, low_color, high_color) -> io.NodeOutput:
        width, height, count = scalar(width, int), scalar(height, int), scalar(frame_length, int)
        check_budget(count, height, width, 4, multiplier=1.0, label="ImageOps Noise", device=torch.device("cpu"))
        device, _ = compute_plan(1, height * width * 4, 12.0)
        progress = start_progress(count)
        fields = []
        for frame in range(count):
            check_interrupted()
            z = scalar(offset_z, index=frame) + frame * scalar(animation_speed, index=frame)
            field = fractal_noise(
                scalar(basis, str, frame), scalar(fractal_mode, str, frame), width, height, scalar(scale, index=frame), scalar(octaves, int, frame),
                2.0, scalar(gain, index=frame), z, scalar(seed, int, frame), scalar(seamless, bool, frame), device,
            )
            field = ((field - 0.5) * scalar(contrast, index=frame) + 0.5).clamp(0.0, 1.0)
            fields.append(to_intermediate(1.0 - field if scalar(invert, bool, frame) else field))
            progress.update()
        mask = torch.stack(fields)
        low = torch.tensor([hex_to_rgb(scalar(low_color, str, i)) for i in range(count)]).to(mask).view(count, 1, 1, 3)
        high = torch.tensor([hex_to_rgb(scalar(high_color, str, i)) for i in range(count)]).to(mask).view(count, 1, 1, 3)
        return io.NodeOutput(low + (high - low) * mask.unsqueeze(-1), mask)
