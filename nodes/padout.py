import torch
from comfy_api.latest import io

from ._effect import CATEGORY, clip_output, image_input, process_chunks
from .core.color import hex_to_rgb
from .core.filters import gaussian_blur
from .core.media import load_clip
from .core.memory import check_budget
from .core.params import scalar
from .core.sampling import resize_image

FORMATS = {"custom": None, "1:1": (1, 1), "3:4": (3, 4), "4:3": (4, 3), "16:9": (16, 9), "9:16": (9, 16)}


def pad_to_ratio(width: int, height: int, left: int, top: int, right: int, bottom: int, ratio: tuple[int, int]) -> tuple[int, int, int, int]:
    """Extend the padding on the short side, evenly, until the frame has this ratio."""
    out_w, out_h = width + left + right, height + top + bottom
    ratio_w, ratio_h = ratio
    extra_w = max(0, -(-out_h * ratio_w // ratio_h) - out_w)
    extra_h = max(0, -(-out_w * ratio_h // ratio_w) - out_h)
    return left + extra_w // 2, top + extra_h // 2, right + extra_w - extra_w // 2, bottom + extra_h - extra_h // 2


def edge_index(before: int, size: int, after: int, mirror: bool, device) -> torch.Tensor:
    """Source index of each padded position, repeating the edge or mirroring as often as needed."""
    index = torch.arange(-before, size + after, device=device)
    if mirror and size > 1:
        index = index.remainder(2 * size - 2)
        return torch.minimum(index, 2 * size - 2 - index)
    return index.clamp(0, size - 1)


class ImageOpsPadOut(io.ComfyNode):

    @classmethod
    def define_schema(cls) -> io.Schema:
        return io.Schema(
            node_id="ImageOpsPadOut",
            display_name="〽️ Image Ops Pad Out",
            category=CATEGORY,
            essentials_category="Image Tools",
            has_intermediate_output=True,
            description="Fit an image or video inside a target frame, like Resize And Pad Image. Move the image and drag its corners in the live preview.",
            search_aliases=["pad", "pad out", "padding", "border", "expand canvas", "outpaint"],
            # Advanced inputs keep the explicit-padding workflow without cluttering the editor.
            inputs=[
                io.Boolean.Input("bypass", default=False, advanced=True),
                io.Int.Input("pad_left", display_name="Left", default=128, min=0, max=4096, step=1, advanced=True),
                io.Int.Input("pad_top", display_name="Top", default=128, min=0, max=4096, step=1, advanced=True),
                io.Int.Input("pad_right", display_name="Right", default=128, min=0, max=4096, step=1, advanced=True),
                io.Int.Input("pad_bottom", display_name="Bottom", default=128, min=0, max=4096, step=1, advanced=True),
                io.Combo.Input("target_format", display_name="Format", options=list(FORMATS), default="custom", tooltip="Custom uses width and height. A ratio derives the height from the width."),
                io.Combo.Input("fill_mode", display_name="Padding", options=["constant", "edge_extend", "reflect", "blurry"], default="constant", advanced=True),
                io.Color.Input("fill_color", display_name="Padding color", default="#000000", advanced=True),
                io.Int.Input("blur_radius", display_name="Padding blur", default=32, min=0, max=512, step=1, display_mode=io.NumberDisplay.slider, advanced=True),
                io.Boolean.Input("invert_mask", display_name="Invert mask", default=False, advanced=True, tooltip="The mask normally marks the padded area as white."),
                io.Combo.Input("canvas_mode", display_name="Sizing", options=["fixed", "legacy_padding"], default="fixed", advanced=True, tooltip="Fixed uses the target dimensions. Legacy padding uses explicit margins, for older workflows."),
                io.Int.Input("canvas_width", display_name="Width", default=1024, min=1, max=16384),
                io.Int.Input("canvas_height", display_name="Height", default=1024, min=1, max=16384),
                io.Float.Input("image_scale", display_name="Image scale", default=1.0, min=0.001, max=1.0, step=0.01, display_mode=io.NumberDisplay.slider, tooltip="1 fits the image inside the frame; 0.5 is half that size. You can also drag the corners in the live preview."),
                io.Float.Input("position_x", display_name="Horizontal position", default=0.5, min=0.0, max=1.0, step=0.01, display_mode=io.NumberDisplay.slider, advanced=True, tooltip="Drag the image in the live preview. 0 = left, 0.5 = center, 1 = right."),
                io.Float.Input("position_y", display_name="Vertical position", default=0.5, min=0.0, max=1.0, step=0.01, display_mode=io.NumberDisplay.slider, advanced=True, tooltip="Drag the image in the live preview. 0 = top, 0.5 = center, 1 = bottom."),
                image_input(),
            ],
            outputs=[io.Image.Output("image"), io.Mask.Output("mask"), io.Int.Output("width"), io.Int.Output("height"), io.Video.Output("video")],
        )

    @classmethod
    def execute(cls, bypass, pad_left, pad_top, pad_right, pad_bottom, target_format, fill_mode, fill_color, blur_radius, invert_mask,
                canvas_mode, canvas_width, canvas_height, image_scale, position_x, position_y, image=None) -> io.NodeOutput:
        clip = load_clip(image)
        count, source_h, source_w, channels = clip.frames.shape
        ratio = FORMATS[scalar(target_format, str)]
        width, height = source_w, source_h
        if scalar(bypass, bool):
            left = top = right = bottom = 0
        elif scalar(canvas_mode, str) == "fixed":
            out_w, out_h = scalar(canvas_width, int), scalar(canvas_height, int)
            if ratio:
                out_h = max(1, int(out_w * ratio[1] / ratio[0] + 0.5))
            scale = min(out_w / source_w, out_h / source_h) * scalar(image_scale)
            width, height = max(1, min(out_w, int(source_w * scale + 0.5))), max(1, min(out_h, int(source_h * scale + 0.5)))
            left, top = int((out_w - width) * scalar(position_x) + 0.5), int((out_h - height) * scalar(position_y) + 0.5)
            right, bottom = out_w - width - left, out_h - height - top
        else:
            left, top, right, bottom = (scalar(value, int) for value in (pad_left, pad_top, pad_right, pad_bottom))
            if ratio:
                left, top, right, bottom = pad_to_ratio(width, height, left, top, right, bottom, ratio)
        out_w, out_h = width + left + right, height + top + bottom
        mode, radius = scalar(fill_mode, str), scalar(blur_radius, int)

        def pad(source, indices):
            picture = resize_image(source, width, height)
            if mode in ("edge_extend", "reflect"):
                rows = edge_index(top, height, bottom, mode == "reflect", source.device)
                columns = edge_index(left, width, right, mode == "reflect", source.device)
                return picture[:, rows][:, :, columns]
            if mode == "blurry":
                out = gaussian_blur(resize_image(source, out_w, out_h), radius)
                out[..., 3:] = 1.0
            else:
                out = torch.tensor([*hex_to_rgb(scalar(fill_color, str)), 1.0], device=source.device)[:channels].repeat(len(source), out_h, out_w, 1)
            out[:, top:top + height, left:left + width] = picture
            return out

        if (out_w, out_h) != (source_w, source_h):
            check_budget(count, out_h, out_w, channels + 1, multiplier=1.0, label="ImageOps PadOut", device=torch.device("cpu"))
            (frames,) = process_chunks(clip.frames, pad, 3.0 + 5.0 * out_w * out_h / (source_w * source_h))
            clip = clip.with_frames(frames)
        inverted = scalar(invert_mask, bool)
        mask = torch.full((count, out_h, out_w), 0.0 if inverted else 1.0)
        mask[:, top:top + height, left:left + width] = 1.0 if inverted else 0.0
        image, mask, video = clip_output(clip, mask).args
        ui = {"imageops_padout_source": [{"source_w": source_w, "source_h": source_h, "pad_left": left, "pad_top": top}]}
        return io.NodeOutput(image, mask, out_w, out_h, video, ui=ui)
