import torch
from comfy_api.latest import io

from ._effect import CATEGORY, FILL_MODES, image_input, matte_input, media_outputs, warp_clip
from .core.media import load_clip
from .core.params import scalar
from .core.sampling import FILTERS, homography, resize, sampling_padding, warp


class ImageOpsCornerPin(io.ComfyNode):

    @classmethod
    def define_schema(cls) -> io.Schema:
        corners = [
            io.Float.Input(f"{name}_{axis}", default=float(value), min=-2.0, max=2.0, step=0.001)
            for name, x, y in (("tl", 0, 0), ("tr", 1, 0), ("bl", 0, 1), ("br", 1, 1))
            for axis, value in (("x", x), ("y", y))
        ]
        return io.Schema(
            node_id="ImageOpsCornerPin",
            display_name="〽️ Image Ops Corner Pin",
            category=CATEGORY,
            essentials_category="Image Tools",
            description="Pin the four corners of the picture in perspective. Corners are fractions of the frame.",
            search_aliases=["corner pin", "cornerpin", "pin", "perspective", "quad", "screen replacement"],
            inputs=[
                io.Boolean.Input("bypass", default=False),
                *corners,
                io.Combo.Input("filter", options=list(FILTERS), default="bilinear"),
                io.Int.Input("supersample", default=1, min=1, max=4, step=1, tooltip="Renders larger, then reduces. Cleans strong perspective."),
                io.Combo.Input("fill_mode", options=FILL_MODES, default="transparent"),
                io.Color.Input("fill_color", default="#000000"),
                io.Boolean.Input("invert_mask", default=False, tooltip="Without a mask, inverts the mask output."),
                image_input(),
                matte_input(),
            ],
            outputs=media_outputs(),
        )

    @classmethod
    def execute(cls, bypass, tl_x, tl_y, tr_x, tr_y, bl_x, bl_y, br_x, br_y, filter, supersample, fill_mode, fill_color, invert_mask, image=None, mask=None) -> io.NodeOutput:
        clip = load_clip(image)
        count, height, width = clip.frames.shape[:3]
        size = torch.tensor([width, height], dtype=torch.float64)
        target = torch.tensor([
            [[scalar(x, index=i), scalar(y, index=i)] for x, y in ((tl_x, tl_y), (tr_x, tr_y), (bl_x, bl_y), (br_x, br_y))]
            for i in range(count)
        ], dtype=torch.float64) * size
        corners = torch.tensor([[0.0, 0.0], [1.0, 0.0], [0.0, 1.0], [1.0, 1.0]], dtype=torch.float64) * size
        # Solved from the output to the source, which is what sampling needs.
        inverse, valid = homography(target, corners.expand(count, 4, 2))
        fill, samples, mode = scalar(fill_mode, str), scalar(supersample, int), scalar(filter, str)
        shrink = torch.diag(torch.tensor([1.0 / samples, 1.0 / samples, 1.0], dtype=torch.float64))

        def process(layers, frames):
            frames = list(frames)
            out = warp(layers, (inverse[frames] @ shrink).to(layers), width * samples, height * samples, mode, sampling_padding(fill))
            return resize(out, width, height, "bilinear") * valid[frames].to(out).view(-1, 1, 1, 1)

        return warp_clip(clip, mask, invert_mask, bypass, process, fill_mode=fill, fill_color=scalar(fill_color, str), working_set=10.0 * samples * samples)
