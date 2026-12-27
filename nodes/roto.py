import torch
from comfy_api.latest import io

from ._effect import CATEGORY, clip_output, image_input, process_chunks
from .core.alpha import alpha_mask, replace_alpha
from .core.media import Clip, load_clip
from .core.params import all_true, scalar
from .core.roto import is_animated, parse_shapes, render_matte


class ImageOpsRoto(io.ComfyNode):

    @classmethod
    def define_schema(cls) -> io.Schema:
        return io.Schema(
            node_id="ImageOpsRoto",
            display_name="〽️ ImageOps Roto",
            category=CATEGORY,
            essentials_category="Image Tools",
            description="Draw and animate bezier shapes to cut a matte.",
            search_aliases=["roto", "rotoscope", "bezier", "spline", "shape", "mask", "matte", "nuke"],
            inputs=[
                io.Boolean.Input("bypass", default=False),
                io.Float.Input("feather", default=0.0, min=0.0, max=512.0, step=0.5, round=0.01, tooltip="Softens the final matte, in pixels."),
                io.Float.Input("expand", default=0.0, min=-512.0, max=512.0, step=0.5, round=0.01, tooltip="Grows or shrinks every shape, in pixels."),
                io.Float.Input("opacity", default=1.0, min=0.0, max=1.0, step=0.01, display_mode=io.NumberDisplay.slider, round=0.001),
                io.Boolean.Input("invert", default=False),
                io.Int.Input("frame_offset", default=0, min=-1000000, max=1000000, step=1, tooltip="Keyframe read by the first frame of the clip."),
                io.Combo.Input("view", options=["overlay", "matte", "result"], default="overlay", tooltip="Live preview only: the matte over the source, the matte, or the source cut by the matte."),
                io.Int.Input("width", default=1024, min=64, max=8192, step=1, tooltip="Matte size when no image is connected."),
                io.Int.Input("height", default=1024, min=64, max=8192, step=1, tooltip="Matte size when no image is connected."),
                io.String.Input("shapes", default="", multiline=False),
                image_input(),
            ],
            outputs=[
                io.Image.Output("image", display_name="image", tooltip="The image with the matte as alpha, or the matte when no image is connected."),
                io.Mask.Output("mask", display_name="mask"),
                io.Video.Output("video", display_name="video", tooltip="Same frames as VIDEO, with the source audio and frame rate."),
            ],
        )

    @classmethod
    def execute(cls, bypass, feather, expand, opacity, invert, frame_offset, view, width, height, shapes, image=None) -> io.NodeOutput:
        clip = Clip(torch.zeros((1, scalar(height, int), scalar(width, int), 3))) if image is None else load_clip(image)
        count, target_h, target_w = clip.frames.shape[:3]
        if all_true(bypass):
            return clip_output(clip, torch.zeros((count, target_h, target_w)))

        parsed = parse_shapes(shapes)
        mattes = torch.stack([
            render_matte(parsed, i + scalar(frame_offset, int), target_w, target_h, expand=scalar(expand), feather=scalar(feather), opacity=scalar(opacity), invert=scalar(invert, bool))
            for i in range(count if is_animated(parsed) else 1)
        ])
        mattes = mattes.expand(count, -1, -1)
        if image is None:
            return clip_output(clip.with_frames(mattes.unsqueeze(-1).expand(-1, -1, -1, 3).contiguous()), mattes)
        (frames,) = process_chunks(clip.frames, lambda source, indices, matte: replace_alpha(source, (alpha_mask(source) * matte).unsqueeze(-1)), 3.0, mattes)
        return clip_output(clip.with_frames(frames), mattes)
