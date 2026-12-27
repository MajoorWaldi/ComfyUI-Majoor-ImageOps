import torch
from comfy_api.latest import io

from ._effect import CATEGORY
from .core.color import hex_to_rgb
from .core.geometry import ASPECT_RATIOS
from .core.memory import check_budget, to_intermediate
from .core.params import scalar


def generator_outputs() -> list:
    return [
        io.Image.Output("image", display_name="image"),
        io.Mask.Output("mask", display_name="mask"),
        io.Int.Output("width", display_name="width"),
        io.Int.Output("height", display_name="height"),
        io.Int.Output("frame_count", display_name="frame_count"),
    ]


def generator_output(rgb: torch.Tensor, alpha: float, count: int, label: str) -> io.NodeOutput:
    """Repeat one [H,W,3] picture over the clip, with a constant alpha."""
    height, width = rgb.shape[:2]
    check_budget(count, height, width, 4, multiplier=1.0, label=label, device=torch.device("cpu"))
    frame = to_intermediate(torch.cat([rgb, torch.full((height, width, 1), alpha)], dim=-1))
    image = frame.expand(count, -1, -1, -1).contiguous()
    return io.NodeOutput(image, image[..., 3].clone(), width, height, count)


class ImageOpsConstant(io.ComfyNode):

    @classmethod
    def define_schema(cls) -> io.Schema:
        return io.Schema(
            node_id="ImageOpsConstant",
            display_name="〽️ Image Ops Constant",
            category=CATEGORY,
            essentials_category="Image Tools",
            description="Flat color, checkerboard or grid.",
            search_aliases=["constant", "color", "source", "checker"],
            inputs=[
                io.Combo.Input("mode", options=["constant", "checkerboard", "grid"], default="constant"),
                io.Int.Input("width", default=1024, min=1, max=8192, step=1),
                io.Int.Input("height", default=1024, min=1, max=8192, step=1),
                io.Combo.Input("aspect_ratio", options=list(ASPECT_RATIOS), default="custom", tooltip="Shrinks the width or the height to this ratio."),
                io.Int.Input("frame_count", default=1, min=1, max=4096, step=1),
                io.Color.Input("color", default="#ffffff"),
                io.Color.Input("color_b", default="#000000", tooltip="Second color of the checkerboard, background of the grid."),
                io.Float.Input("alpha", default=1.0, min=0.0, max=1.0, step=0.01, display_mode=io.NumberDisplay.slider),
                io.Int.Input("tile_size", default=64, min=1, max=2048, step=1, tooltip="Size of a tile, or spacing of the grid."),
                io.Int.Input("offset_x", default=0, min=-8192, max=8192, step=1),
                io.Int.Input("offset_y", default=0, min=-8192, max=8192, step=1),
            ],
            outputs=generator_outputs(),
        )

    @classmethod
    def execute(cls, mode, width, height, aspect_ratio, frame_count, color, color_b, alpha, tile_size, offset_x, offset_y) -> io.NodeOutput:
        width, height, tile = scalar(width, int), scalar(height, int), scalar(tile_size, int)
        ratio = ASPECT_RATIOS[scalar(aspect_ratio, str)]
        if ratio is not None:
            width, height = max(1, min(width, round(height * ratio))), max(1, min(height, round(width / ratio)))
        x = torch.arange(width).view(1, -1) + scalar(offset_x, int)
        y = torch.arange(height).view(-1, 1) + scalar(offset_y, int)
        if mode == "checkerboard":
            first = (x // tile + y // tile) % 2 == 0
        elif mode == "grid":
            line = max(1, tile // 32)
            first = (x % tile < line) | (y % tile < line)
        else:
            first = torch.ones((height, width), dtype=torch.bool)
        rgb = torch.where(first.unsqueeze(-1), torch.tensor(hex_to_rgb(scalar(color, str))), torch.tensor(hex_to_rgb(scalar(color_b, str))))
        return generator_output(rgb, scalar(alpha), scalar(frame_count, int), "ImageOps Constant")
