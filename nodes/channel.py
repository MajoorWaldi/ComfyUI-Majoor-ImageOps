import torch
from comfy_api.latest import io

from ._effect import CATEGORY, clip_output, image_input, mask_input, media_outputs, process_chunks
from .core.alpha import alpha_mask
from .core.color import luma
from .core.masks import prepare_mask
from .core.media import load_clip
from .core.params import all_true, scalar

SHUFFLE_SOURCES = ["R", "G", "B", "A", "Luma", "Zero", "One", "Mask"]
CHANNELS = {"Red": "R", "Green": "G", "Blue": "B", "Alpha": "A"}


def shuffle_source(image: torch.Tensor, name: str, mask: torch.Tensor | None) -> torch.Tensor:
    if name in ("R", "G", "B"):
        return image[..., "RGB".index(name)]
    if name == "A":
        return alpha_mask(image)
    if name == "Luma":
        return luma(image)[..., 0]
    if name == "Zero":
        return torch.zeros_like(image[..., 0])
    if name == "One":
        return torch.ones_like(image[..., 0])
    if mask is None:
        raise ValueError("ImageOps Channel: 'Mask' is selected as a source but no mask is connected.")
    return mask


class ImageOpsChannel(io.ComfyNode):

    @classmethod
    def define_schema(cls) -> io.Schema:
        return io.Schema(
            node_id="ImageOpsChannel",
            display_name="〽️ Image Ops Channel",
            category=CATEGORY,
            essentials_category="Image Tools",
            description="Read one channel as image and mask, or rebuild an RGBA image from any channels.",
            search_aliases=["channel", "channels", "rgb", "alpha", "red", "green", "blue", "shuffle"],
            inputs=[
                io.Boolean.Input("bypass", default=False),
                io.Combo.Input("mode", options=["extract", "shuffle"], default="extract", tooltip="extract reads one channel. shuffle routes a source to each output channel."),
                io.Combo.Input("channel", options=list(CHANNELS), default="Red", tooltip="Used in extract mode."),
                io.Combo.Input("out_r", options=SHUFFLE_SOURCES, default="R", tooltip="Used in shuffle mode."),
                io.Combo.Input("out_g", options=SHUFFLE_SOURCES, default="G", tooltip="Used in shuffle mode."),
                io.Combo.Input("out_b", options=SHUFFLE_SOURCES, default="B", tooltip="Used in shuffle mode."),
                io.Combo.Input("out_a", options=SHUFFLE_SOURCES, default="A", tooltip="Used in shuffle mode."),
                image_input(),
                mask_input("The 'Mask' source of shuffle mode."),
            ],
            outputs=media_outputs(),
        )

    @classmethod
    def execute(cls, bypass, mode, channel, out_r, out_g, out_b, out_a, image=None, mask=None) -> io.NodeOutput:
        clip = load_clip(image)
        if all_true(bypass):
            return clip_output(clip, alpha_mask(clip.frames))

        def extract(source, frames, matte):
            value = shuffle_source(source, CHANNELS[scalar(channel, str)], None)
            return value.unsqueeze(-1).expand(-1, -1, -1, 3), value.clamp(0.0, 1.0)

        def shuffle(source, frames, matte):
            out = torch.stack([shuffle_source(source, scalar(name, str), matte) for name in (out_r, out_g, out_b, out_a)], dim=-1)
            out[..., 3].clamp_(0.0, 1.0)
            return out, out[..., 3]

        process = shuffle if scalar(mode, str) == "shuffle" else extract
        out, out_mask = process_chunks(clip.frames, process, 4.0, prepare_mask(mask, *clip.frames.shape[:3]))
        return clip_output(clip.with_frames(out), out_mask)
