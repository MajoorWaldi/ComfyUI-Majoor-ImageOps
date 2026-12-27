import torch
from comfy_api.latest import io

from ._effect import CATEGORY, clip_output, image_input, mask_input, media_outputs, process_chunks
from .core.alpha import alpha_mask
from .core.color import luma, rgb_to_hsv
from .core.filters import gaussian_blur
from .core.matte import levels
from .core.media import Clip, load_clip
from .core.params import frame_groups, scalar


def read_channel(image: torch.Tensor, source: str) -> torch.Tensor:
    if source == "alpha":
        return alpha_mask(image)
    if source in ("red", "green", "blue"):
        return image[..., ("red", "green", "blue").index(source)]
    if source == "max_rgb":
        return image[..., :3].amax(dim=-1)
    if source == "saturation":
        return rgb_to_hsv(image[..., :3].clamp(min=0.0))[..., 1]
    return luma(image)[..., 0]


class ImageOpsMaskConvert(io.ComfyNode):

    @classmethod
    def define_schema(cls) -> io.Schema:
        return io.Schema(
            node_id="ImageOpsMaskConvert",
            display_name="〽️ ImageOps Mask Convert",
            category=CATEGORY,
            essentials_category="Image Tools",
            description="Turn a mask into an image, or build a mask from a channel of an image.",
            search_aliases=["mask convert", "mask", "matte", "alpha", "luma matte", "image to mask", "mask to image"],
            inputs=[
                io.Boolean.Input("reverse", default=False, label_on="image -> mask", label_off="mask -> image"),
                io.Combo.Input("mask_source", options=["auto", "luma", "max_rgb", "saturation", "red", "green", "blue", "alpha"], default="auto", tooltip="auto reads the alpha of a transparent image, else luma."),
                io.Float.Input("black_point", default=0.0, min=0.0, max=1.0, step=0.01, display_mode=io.NumberDisplay.slider, tooltip="This level and below become 0."),
                io.Float.Input("white_point", default=1.0, min=0.0, max=1.0, step=0.01, display_mode=io.NumberDisplay.slider, tooltip="This level and above become 1."),
                io.Float.Input("antialias_radius", default=0.0, min=0.0, max=4.0, step=0.1, display_mode=io.NumberDisplay.slider, tooltip="Softens the edge before the levels, in pixels."),
                image_input("Used for image -> mask."),
                mask_input("Used for mask -> image."),
            ],
            outputs=media_outputs(),
        )

    @classmethod
    def execute(cls, reverse, mask_source, black_point, white_point, antialias_radius, image=None, mask=None) -> io.NodeOutput:
        if not scalar(reverse, bool):
            if mask is None:
                raise ValueError("ImageOps Mask Convert: connect a mask, or switch to image -> mask.")
            matte = (mask if mask.ndim == 3 else mask.unsqueeze(0)).float().clamp(0.0, 1.0)
            return clip_output(Clip(white_with_alpha(matte)), matte)

        clip = load_clip(image)
        has_transparency = clip.frames.shape[-1] == 4 and bool((clip.frames[..., 3] < 1.0).any())

        def process(source, frames):
            out = torch.empty_like(source[..., 0])
            for positions, (name, black, white, radius) in frame_groups(frames, (mask_source, str), (black_point, float), (white_point, float), (antialias_radius, float)):
                name = ("alpha" if has_transparency else "luma") if name == "auto" else name
                matte = read_channel(source[positions], name)
                if radius > 0.0:
                    matte = gaussian_blur(matte.unsqueeze(-1), max(1, round(radius)), max(0.2, radius / 2.0))[..., 0]
                out[positions] = levels(matte, black, white)
            return out

        (matte,) = process_chunks(clip.frames, process, 6.0)
        return clip_output(clip.with_frames(white_with_alpha(matte)), matte)


def white_with_alpha(matte: torch.Tensor) -> torch.Tensor:
    alpha = matte.unsqueeze(-1)
    return torch.cat([torch.ones_like(alpha).expand(-1, -1, -1, 3), alpha], dim=-1)
