import torch
from comfy_api.latest import io

from ._effect import CATEGORY, FILL_MODES, image_input, matte_input, media_outputs, warp_clip
from .core.media import load_clip
from .core.params import scalar
from .core.sampling import FILTERS, sampling_padding, warp
from .core.transform import build_2d_transform, mat_scale, mat_translate, transform_points


def layer_matrix(width: int, height: int, *, tx=0.0, ty=0.0, rotation=0.0, sx=1.0, sy=1.0, skew_x=0.0, skew_y=0.0, pivot_x=0.5, pivot_y=0.5, flip="none") -> torch.Tensor:
    """Source to output matrix in pixels. The flip mirrors the picture in place, before the transform."""
    options = {"device": torch.device("cpu"), "dtype": torch.float64}
    matrix = build_2d_transform(tx=tx, ty=ty, sx=sx, sy=sy, rotation=rotation, skew_x=skew_x, skew_y=skew_y, pivot_x=pivot_x * width, pivot_y=pivot_y * height, **options)
    flip_x, flip_y = flip in ("horizontal", "both"), flip in ("vertical", "both")
    if flip_x or flip_y:
        mirror = mat_translate(width if flip_x else 0.0, height if flip_y else 0.0, **options) @ mat_scale(-1.0 if flip_x else 1.0, -1.0 if flip_y else 1.0, **options)
        matrix = matrix @ mirror
    return matrix


def output_bounds(matrices: list[torch.Tensor], width: int, height: int) -> tuple[int, int, int, int]:
    """x, y, width, height of the frame holding the transformed picture over the whole clip."""
    corners = torch.tensor([[0.0, 0.0], [width, 0.0], [0.0, height], [width, height]], dtype=torch.float64)
    points = torch.cat([transform_points(matrix, corners) for matrix in matrices])
    low, high = (points.amin(dim=0) + 1e-6).floor(), (points.amax(dim=0) - 1e-6).ceil()
    return int(low[0]), int(low[1]), max(1, int(high[0] - low[0])), max(1, int(high[1] - low[1]))


def warp_by_matrices(matrices: list[torch.Tensor], width: int, height: int, filter_mode: str, fill_mode: str):
    """`process` callback resampling each frame by its own source to output matrix."""
    inverse = torch.linalg.inv(torch.stack(matrices))

    def process(layers, frames):
        return warp(layers, inverse[list(frames)].to(layers), width, height, filter_mode, sampling_padding(fill_mode))

    return process


class ImageOpsTransform(io.ComfyNode):

    @classmethod
    def define_schema(cls) -> io.Schema:
        return io.Schema(
            node_id="ImageOpsTransform",
            display_name="〽️ Image Ops Transform",
            category=CATEGORY,
            essentials_category="Image Tools",
            description="Move, rotate, scale, skew and flip around a pivot, in one resampling.",
            search_aliases=["transform", "translate", "rotate", "scale", "flip", "skew", "pivot"],
            inputs=[
                io.Boolean.Input("bypass", default=False),
                io.Int.Input("translate_x", default=0, min=-4096, max=4096, step=1),
                io.Int.Input("translate_y", default=0, min=-4096, max=4096, step=1),
                io.Float.Input("rotate_deg", default=0.0, min=-180.0, max=180.0, step=0.1, tooltip="Clockwise."),
                io.Float.Input("scale", default=1.0, min=0.01, max=8.0, step=0.01),
                io.Combo.Input("flip", options=["none", "horizontal", "vertical", "both"], default="none"),
                io.Combo.Input("filter", options=list(FILTERS), default="bicubic"),
                io.Boolean.Input("expand", default=False, tooltip="Resize the frame to hold the whole transformed picture."),
                io.Combo.Input("fill_mode", options=FILL_MODES, default="transparent", tooltip="Area outside the picture. transparent: empty. mirror: reflected. stretch: the untransformed picture. expand: edge pixels. color: fill_color."),
                io.Color.Input("fill_color", default="#000000"),
                io.Boolean.Input("invert_mask", default=False),
                image_input(),
                matte_input(),
                io.Float.Input("pivot_x", default=0.5, min=-2.0, max=3.0, step=0.001, optional=True, tooltip="Center of rotation and scale, as a fraction of the width."),
                io.Float.Input("pivot_y", default=0.5, min=-2.0, max=3.0, step=0.001, optional=True, tooltip="Center of rotation and scale, as a fraction of the height."),
                io.Float.Input("scale_x", default=1.0, min=0.01, max=8.0, step=0.01, optional=True, tooltip="Multiplies scale horizontally."),
                io.Float.Input("scale_y", default=1.0, min=0.01, max=8.0, step=0.01, optional=True, tooltip="Multiplies scale vertically."),
                io.Float.Input("skew_x", default=0.0, min=-80.0, max=80.0, step=0.1, optional=True, tooltip="Horizontal slant in degrees."),
                io.Float.Input("skew_y", default=0.0, min=-80.0, max=80.0, step=0.1, optional=True, tooltip="Vertical slant in degrees."),
            ],
            outputs=media_outputs(),
        )

    @classmethod
    def execute(cls, bypass, translate_x, translate_y, rotate_deg, scale, flip, filter, expand, fill_mode, fill_color, invert_mask, image=None, mask=None,
                pivot_x=0.5, pivot_y=0.5, scale_x=1.0, scale_y=1.0, skew_x=0.0, skew_y=0.0) -> io.NodeOutput:
        clip = load_clip(image)
        count, height, width = clip.frames.shape[:3]
        matrices = [
            layer_matrix(
                width, height, tx=scalar(translate_x, index=i), ty=scalar(translate_y, index=i), rotation=scalar(rotate_deg, index=i),
                sx=scalar(scale, index=i) * scalar(scale_x, index=i), sy=scalar(scale, index=i) * scalar(scale_y, index=i),
                skew_x=scalar(skew_x, index=i), skew_y=scalar(skew_y, index=i), pivot_x=scalar(pivot_x, index=i), pivot_y=scalar(pivot_y, index=i),
                flip=scalar(flip, str, i),
            )
            for i in range(count)
        ]
        if scalar(expand, bool):
            left, top, width, height = output_bounds(matrices, width, height)
            offset = mat_translate(-left, -top, device=torch.device("cpu"), dtype=torch.float64)
            matrices = [offset @ matrix for matrix in matrices]
        fill = scalar(fill_mode, str)
        process = warp_by_matrices(matrices, width, height, scalar(filter, str), fill)
        return warp_clip(clip, mask, invert_mask, bypass, process, fill_mode=fill, fill_color=scalar(fill_color, str))
