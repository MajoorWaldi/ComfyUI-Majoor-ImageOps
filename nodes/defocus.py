import torch
from comfy_api.latest import io

from ._effect import CATEGORY, image_input, mask_input, media_outputs, run_filter, working_space_input
from .core.alpha import alpha_mask
from .core.batch import cycle_to_length
from .core.color import luma, srgb_to_linear
from .core.filters import aperture_kernel, convolve, shape_kernel
from .core.media import load_clip
from .core.params import param_tensor, scalar
from .core.sampling import in_linear_light, resize

APERTURE_SIDES = {"circle": 0, "hexagon": 6, "octagon": 8}


def defocus(image: torch.Tensor, blur_field: torch.Tensor, radius: int, slices: int, kernel_for, highlights: torch.Tensor) -> torch.Tensor:
    """Depth of field by depth slices composited from far to near.

    `blur_field` is the signed circle of confusion in [-1,1]: positive behind the
    focus, negative in front. Each slice blurs with its own coverage, so sharp
    objects do not bleed into a blurred background and near objects blur over it.
    """
    position = blur_field * (slices - 1)
    color = torch.zeros_like(image)
    coverage = torch.zeros_like(blur_field)
    for index in range(slices - 1, -slices, -1):
        weight = (1.0 - (position - index).abs()).clamp(min=0.0)
        if not weight.any():
            continue
        fraction = abs(index) / (slices - 1)
        slice_radius = round(fraction * radius)
        layer = torch.cat([image[..., :3] + highlights * fraction, image[..., 3:], torch.ones_like(weight)], dim=-1) * weight
        if slice_radius > 0:
            layer = convolve(layer, kernel_for(slice_radius))
        alpha = layer[..., 4:5].clamp(0.0, 1.0)
        color = layer[..., :4] + color * (1.0 - alpha)
        coverage = alpha + coverage * (1.0 - alpha)
    return color / coverage.clamp(min=1e-4)


class ImageOpsDefocus(io.ComfyNode):

    @classmethod
    def define_schema(cls) -> io.Schema:
        return io.Schema(
            node_id="ImageOpsDefocus",
            display_name="〽️ Image Ops Defocus",
            category=CATEGORY,
            essentials_category="Image Tools",
            description="Depth of field from a depth map, with shaped bokeh and near blur spreading over the focus.",
            search_aliases=["defocus", "bokeh", "depth of field", "dof", "depth blur", "lens blur"],
            inputs=[
                io.Boolean.Input("bypass", default=False),
                io.Float.Input("focus_distance", default=0.5, min=0.0, max=1.0, step=0.01, display_mode=io.NumberDisplay.slider, round=0.001, tooltip="Depth that stays sharp. 0 is near and 1 is far."),
                io.Float.Input("focus_range", default=0.05, min=0.0, max=0.99, step=0.01, display_mode=io.NumberDisplay.slider, round=0.001, tooltip="Depth around the focus that stays sharp."),
                io.Int.Input("max_blur_radius", default=24, min=0, max=128, step=1, display_mode=io.NumberDisplay.slider, tooltip="Radius of the bokeh in pixels at the depth farthest from the focus."),
                io.Int.Input("num_layers", default=8, min=2, max=32, step=1, tooltip="Blur levels on each side of the focus. More is smoother and slower."),
                io.Combo.Input("bokeh_shape", options=["circle", "hexagon", "octagon", "custom"], default="circle", tooltip="custom uses shape_texture, or a circle without it."),
                io.Float.Input("highlight_threshold", default=0.9, min=0.0, max=2.0, step=0.01, display_mode=io.NumberDisplay.slider, round=0.001, tooltip="Image value above which blurred pixels gain light."),
                io.Float.Input("highlight_boost", default=1.5, min=0.0, max=8.0, step=0.1, display_mode=io.NumberDisplay.slider, round=0.001, tooltip="Light added to the highlights."),
                io.Boolean.Input("invert_depth", default=False, tooltip="For depth maps where white is near."),
                io.Boolean.Input("invert_mask", default=False),
                image_input(),
                io.MultiType.Input("depth", types=[io.Image, io.Video], optional=True, tooltip="Depth map, read as luma.", extra_dict={"forceInput": True}),
                io.MultiType.Input("shape_texture", types=[io.Image, io.Video], optional=True, display_name="Shape Texture", tooltip="Picture of the bokeh for the custom shape.", extra_dict={"forceInput": True}),
                mask_input(),
                working_space_input(),
            ],
            outputs=media_outputs(),
        )

    @classmethod
    def execute(cls, bypass, focus_distance, focus_range, max_blur_radius, num_layers, bokeh_shape, highlight_threshold, highlight_boost, invert_depth, invert_mask,
                image=None, depth=None, shape_texture=None, mask=None, working_space="linear") -> io.NodeOutput:
        clip = load_clip(image)
        radius, slices = scalar(max_blur_radius, int), scalar(num_layers, int)
        if depth is None or radius == 0:
            return run_filter(clip, mask, invert_mask, True, None)
        depth_frames = cycle_to_length(load_clip(depth, "depth").frames, clip.frames.shape[0])
        shape = scalar(bokeh_shape, str)
        texture = None
        if shape == "custom" and shape_texture is not None:
            texture = luma(load_clip(shape_texture, "shape_texture").frames[:1])[0, ..., 0]
        linear = scalar(working_space, str) == "linear"
        height, width = clip.frames.shape[1:3]

        def kernel_for(size):
            return aperture_kernel(size, APERTURE_SIDES.get(shape, 0)) if texture is None else shape_kernel(size, texture)

        def process(source, frames):
            z = resize(luma(depth_frames[frames.start:frames.stop].to(source)), width, height, "bilinear").clamp(0.0, 1.0)
            if scalar(invert_depth, bool):
                z = 1.0 - z
            distance = z - param_tensor(focus_distance, frames, source)
            sharp = param_tensor(focus_range, frames, source)
            field = distance.sign() * ((distance.abs() - sharp) / (1.0 - sharp)).clamp(0.0, 1.0)
            threshold = param_tensor(highlight_threshold, frames, source)
            threshold = srgb_to_linear(threshold) if linear else threshold

            def render(image):
                rgb = image[..., :3]
                alpha = alpha_mask(image).unsqueeze(-1)
                highlights = (rgb - threshold).clamp(min=0.0) * alpha * param_tensor(highlight_boost, frames, source)
                premultiplied = torch.cat([rgb * alpha, alpha], dim=-1)
                out = defocus(premultiplied, field, radius, slices, kernel_for, highlights)
                out_alpha = out[..., 3:4].clamp(0.0, 1.0)
                straight = out[..., :3] / out_alpha.clamp(min=1e-6)
                return torch.cat([straight, out_alpha], dim=-1)[..., :image.shape[-1]]

            return in_linear_light(source, render, linear)

        return run_filter(clip, mask, invert_mask, bypass, process, working_set=20.0)
