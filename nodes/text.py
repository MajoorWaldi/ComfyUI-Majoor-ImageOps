import os
from pathlib import Path

import numpy as np
import torch
from comfy_api.latest import io
from PIL import Image, ImageDraw, ImageFont

from ._effect import CATEGORY, image_input, mask_input, media_outputs, run_filter
from .core.compose import composite
from .core.params import scalar
from .core.sampling import resize_image

FONTS_DIR = Path(__file__).resolve().parent.parent / "fonts"


def load_font(font_path: str, size: int):
    """A font of the pack's fonts folder by bare file name, else a system font."""
    name = os.path.basename(font_path)
    candidates = [str(FONTS_DIR / name)] if name and name == font_path else []
    for candidate in [*candidates, "arial.ttf", "DejaVuSans.ttf"]:
        try:
            return ImageFont.truetype(candidate, size)
        except OSError:
            continue
    return ImageFont.load_default(size)


def render_text(width: int, height: int, text: str, x: float, y: float, font_path: str, font_size: int, color: str, align: str,
                line_spacing: int, stroke_width: int, stroke_color: str, supersample: int) -> torch.Tensor:
    """[1,H,W,4] text layer; x, y is the top of the block at its left, center or right."""
    layer = Image.new("RGBA", (width * supersample, height * supersample), (0, 0, 0, 0))
    draw = ImageDraw.Draw(layer)
    options = {"font": load_font(font_path, font_size * supersample), "spacing": line_spacing * supersample, "stroke_width": stroke_width * supersample}
    left, _, right, _ = draw.multiline_textbbox((0, 0), text, **options)
    shift = {"left": 0.0, "center": 0.5, "right": 1.0}[align] * (right - left)
    draw.multiline_text((x * layer.width - shift, y * layer.height), text, fill=color, stroke_fill=stroke_color, align=align, **options)
    pixels = torch.from_numpy(np.asarray(layer, dtype=np.float32) / 255.0)[None]
    return resize_image(pixels, width, height)


class ImageOpsText(io.ComfyNode):

    @classmethod
    def define_schema(cls) -> io.Schema:
        return io.Schema(
            node_id="ImageOpsText",
            display_name="〽️ ImageOps Text",
            category=CATEGORY,
            essentials_category="Image Tools",
            description="Draw text over an image or a clip.",
            search_aliases=["text", "title", "caption", "label", "type", "font"],
            inputs=[
                io.Boolean.Input("bypass", default=False),
                io.String.Input("text", default="ImageOps Text", multiline=True),
                io.Float.Input("x", default=0.5, min=-2.0, max=3.0, step=0.001, tooltip="Fraction of the width."),
                io.Float.Input("y", default=0.5, min=-2.0, max=3.0, step=0.001, tooltip="Fraction of the height, at the top of the text."),
                io.Int.Input("font_size", default=64, min=1, max=512, step=1),
                io.Int.Input("supersample", default=1, min=1, max=4, step=1, tooltip="Renders larger, then reduces, for smoother edges."),
                io.Color.Input("color", default="#ffffff"),
                io.Float.Input("opacity", default=1.0, min=0.0, max=1.0, step=0.01, display_mode=io.NumberDisplay.slider),
                io.Combo.Input("align", options=["left", "center", "right"], default="center"),
                io.Int.Input("line_spacing", default=4, min=0, max=256, step=1),
                io.Int.Input("stroke_width", default=0, min=0, max=64, step=1),
                io.Color.Input("stroke_color", default="#000000"),
                io.Boolean.Input("invert_mask", default=False),
                image_input(),
                mask_input(),
                io.String.Input("font_path", default="", optional=True, tooltip="File name of a font placed in the fonts folder of this pack."),
            ],
            outputs=media_outputs(),
        )

    @classmethod
    def execute(cls, bypass, text, x, y, font_size, supersample, color, opacity, align, line_spacing, stroke_width, stroke_color, invert_mask, image=None, mask=None, font_path="") -> io.NodeOutput:
        rendered = {}

        def process(source, frames):
            if not rendered:
                height, width = source.shape[1:3]
                rendered["text"] = render_text(
                    width, height, text, scalar(x), scalar(y), font_path, scalar(font_size, int), scalar(color, str), align,
                    scalar(line_spacing, int), scalar(stroke_width, int), scalar(stroke_color, str), scalar(supersample, int),
                ).to(source)
            return composite(source, rendered["text"], "over", scalar(opacity))

        return run_filter(image, mask, invert_mask, bypass or not text.strip(), process)
