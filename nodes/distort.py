import torch
from comfy_api.latest import io

from ._effect import CATEGORY, image_input, mask_input, media_outputs, warp_clip
from .core.alpha import alpha_mask
from .core.batch import cycle_to_length
from .core.color import luma
from .core.filters import gaussian_blur
from .core.masks import prepare_mask
from .core.media import load_clip
from .core.params import param_tensor, scalar
from .core.sampling import FILTERS, pixel_grid, resize, sample_at

CHANNELS = ["Red", "Green", "Blue", "Alpha", "Luma"]


def map_channel(image: torch.Tensor, channel: str) -> torch.Tensor:
    if channel == "Alpha":
        return alpha_mask(image)
    if channel == "Luma":
        return luma(image)[..., 0]
    return image[..., CHANNELS.index(channel)]


class ImageOpsDistort(io.ComfyNode):

    @classmethod
    def define_schema(cls) -> io.Schema:
        return io.Schema(
            node_id="ImageOpsDistort",
            display_name="〽️ Image Ops Distort",
            category=CATEGORY,
            essentials_category="Image Tools",
            description="Displace pixels by a map, or read them at the positions of an STMap.",
            search_aliases=["distort", "displace", "displacement", "warp", "deform", "noise warp", "stmap", "st map", "uv map"],
            inputs=[
                io.Boolean.Input("bypass", default=False),
                io.Combo.Input("map_source", options=["source_channel", "displacement_channel", "stmap", "mask"], default="source_channel", tooltip="source_channel: the image itself. displacement_channel: the displacement input. stmap: the displacement input holds positions from 0 to 1. mask: the mask."),
                io.Combo.Input("x_channel", options=CHANNELS, default="Red"),
                io.Combo.Input("y_channel", options=CHANNELS, default="Green"),
                io.Float.Input("strength_x", default=40.0, min=-2048.0, max=2048.0, step=0.1, tooltip="Shift in pixels for a full map value. Unused by stmap."),
                io.Float.Input("strength_y", default=40.0, min=-2048.0, max=2048.0, step=0.1, tooltip="Shift in pixels for a full map value. Unused by stmap."),
                io.Float.Input("blur_map", default=0.0, min=0.0, max=200.0, step=0.1, tooltip="Smooths the map, in pixels."),
                io.Boolean.Input("centered_map", default=True, tooltip="Mid grey does not move, darker and brighter push in opposite directions."),
                io.Boolean.Input("invert_map", default=False),
                io.Combo.Input("filter", options=list(FILTERS), default="bilinear"),
                io.Combo.Input("edge_mode", options=["border", "reflection", "zeros"], default="border", tooltip="What is read outside the picture: edge pixels, a mirror, or nothing."),
                io.Boolean.Input("invert_mask", default=False),
                image_input(),
                io.MultiType.Input("displacement", types=[io.Image, io.Video], optional=True, tooltip="Displacement map or STMap. Without it, those map sources leave the image unchanged.", extra_dict={"forceInput": True}),
                mask_input("Displacement map in mask mode, else a matte that moves with the image."),
                io.Boolean.Input("flip_v", default=False, optional=True, tooltip="For STMaps with V rising from the bottom, as Nuke and most 3D software write them."),
            ],
            outputs=media_outputs(),
        )

    @classmethod
    def execute(cls, bypass, map_source, x_channel, y_channel, strength_x, strength_y, blur_map, centered_map, invert_map, filter, edge_mode, invert_mask, image=None, displacement=None, mask=None, flip_v=False) -> io.NodeOutput:
        clip = load_clip(image)
        count, height, width = clip.frames.shape[:3]
        source_name, absolute = scalar(map_source, str), scalar(map_source, str) == "stmap"
        if source_name == "mask":
            matte = prepare_mask(mask, count, height, width, invert_mask)
            driver = None if matte is None else matte.unsqueeze(-1).expand(-1, -1, -1, 4)
            mask, invert_mask = None, False
        elif source_name == "source_channel":
            driver = clip.frames
        else:
            driver = None if displacement is None else cycle_to_length(load_clip(displacement, "displacement").frames, count)
        if driver is None:
            bypass = True

        def process(layers, frames):
            guide = driver[frames.start:frames.stop].to(layers)
            maps = torch.stack([map_channel(guide, scalar(x_channel, str)), map_channel(guide, scalar(y_channel, str))], dim=-1)
            maps = gaussian_blur(resize(maps, width, height, "bilinear"), round(scalar(blur_map)))
            if scalar(invert_map, bool):
                maps = 1.0 - maps
            if absolute:
                x = maps[..., 0] * width
                y = (1.0 - maps[..., 1] if scalar(flip_v, bool) else maps[..., 1]) * height
            else:
                if scalar(centered_map, bool):
                    maps = maps * 2.0 - 1.0
                grid_x, grid_y = pixel_grid(height, width, layers)
                x = grid_x - maps[..., 0] * param_tensor(strength_x, frames, layers)[..., 0]
                y = grid_y - maps[..., 1] * param_tensor(strength_y, frames, layers)[..., 0]
            return sample_at(layers, x, y, scalar(filter, str), scalar(edge_mode, str))

        return warp_clip(clip, mask, invert_mask, bypass, process)
