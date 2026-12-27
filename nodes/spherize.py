import torch
from comfy_api.latest import io

from ._effect import CATEGORY, image_input, matte_input, media_outputs, run_warp
from .core.lens import project_lens
from .core.params import scalar
from .core.sampling import FILTERS, pixel_grid, resize, sample_at


class ImageOpsSpherize(io.ComfyNode):

    @classmethod
    def define_schema(cls) -> io.Schema:
        return io.Schema(
            node_id="ImageOpsSpherize",
            display_name="〽️ Image Ops Spherize",
            category=CATEGORY,
            essentials_category="Image Tools",
            description="Sphere, fisheye, lens distortion and 360 panorama projections.",
            search_aliases=["spherize", "sphere", "fisheye", "defisheye", "latlong", "equirectangular", "360", "lens", "lens distortion"],
            inputs=[
                io.Boolean.Input("bypass", default=False),
                io.Combo.Input("mode", options=["spherize", "fisheye", "defisheye", "latlong", "unlatlong", "lens"], default="spherize", tooltip="spherize: bulge in a circle. fisheye: flat to fisheye. defisheye: fisheye to flat. latlong: view inside a 360 panorama. unlatlong: place a view in a panorama. lens: k1 and k2 distortion."),
                io.Float.Input("strength", default=1.0, min=0.0, max=2.0, step=0.01, display_mode=io.NumberDisplay.slider, tooltip="Amount of the bulge. For fisheye and panorama modes, field of view: 1 = 90 degrees."),
                io.Boolean.Input("invert", default=False, tooltip="Apply the opposite projection."),
                io.Combo.Input("filter", options=["bilinear", "bicubic", "nearest"], default="bilinear"),
                io.Combo.Input("edge_mode", options=["border", "reflection", "zeros"], default="border", tooltip="What is read outside the picture: edge pixels, a mirror, or nothing."),
                io.Combo.Input("size_mode", options=["from_input", "custom"], default="from_input"),
                io.Int.Input("width", default=512, min=64, max=8192, step=8),
                io.Int.Input("height", default=512, min=64, max=8192, step=8),
                image_input(),
                matte_input(),
                io.Float.Input("k1", default=0.0, min=-1.0, max=1.0, step=0.001, round=0.0001, optional=True, tooltip="lens mode: main radial distortion. Positive is barrel."),
                io.Float.Input("k2", default=0.0, min=-1.0, max=1.0, step=0.001, round=0.0001, optional=True, tooltip="lens mode: radial distortion toward the corners."),
                io.Float.Input("yaw", default=0.0, min=-180.0, max=180.0, step=0.1, optional=True, tooltip="Panorama modes: look right."),
                io.Float.Input("pitch", default=0.0, min=-90.0, max=90.0, step=0.1, optional=True, tooltip="Panorama modes: look up."),
            ],
            outputs=media_outputs(),
        )

    @classmethod
    def execute(cls, bypass, mode, strength, invert, filter, edge_mode, size_mode, width, height, image=None, mask=None, k1=0.0, k2=0.0, yaw=0.0, pitch=0.0) -> io.NodeOutput:
        custom = scalar(size_mode, str) == "custom"
        target_w, target_h = scalar(width, int), scalar(height, int)

        def process(layers, frames):
            panorama = scalar(mode, str) in ("latlong", "unlatlong")
            if custom and not panorama:
                layers = resize(layers, target_w, target_h, "bilinear")
            source_h, source_w = layers.shape[1:3]
            out_w, out_h = (target_w, target_h) if custom else (source_w, source_h)
            x, y = pixel_grid(out_h, out_w, layers)
            positions = [
                project_lens(
                    x * 2.0 / out_w - 1.0, y * 2.0 / out_h - 1.0, out_w / out_h, scalar(mode, str, i), scalar(strength, index=i), scalar(invert, bool, i),
                    scalar(k1, index=i), scalar(k2, index=i), scalar(yaw, index=i), scalar(pitch, index=i),
                )
                for i in frames
            ]
            source_x, source_y, visible = (torch.stack(items) for items in zip(*positions))
            out = sample_at(layers, (source_x + 1.0) * source_w / 2.0, (source_y + 1.0) * source_h / 2.0, scalar(filter, str), scalar(edge_mode, str))
            return out * visible.unsqueeze(-1)

        return run_warp(image, mask, False, bypass, process)
