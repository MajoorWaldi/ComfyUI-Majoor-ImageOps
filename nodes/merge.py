from comfy_api.latest import io

from ._effect import CATEGORY, clip_output, media_outputs, process_chunks
from .core.batch import cycle_to_length
from .core.compose import MERGE_MODES, composite, fit_image
from .core.masks import output_mask, prepare_mask
from .core.media import load_clip
from .core.params import all_close, all_true, param_tensor, scalar, true_frames


class ImageOpsMerge(io.ComfyNode):

    @classmethod
    def define_schema(cls) -> io.Schema:
        return io.Schema(
            node_id="ImageOpsMerge",
            display_name="〽️ Image Ops Merge",
            category=CATEGORY,
            essentials_category="Image Tools",
            description="Composite a foreground on a background with a blend mode or an alpha operator (under, in, out, atop, xor, mask, stencil).",
            search_aliases=["merge", "blend", "mix", "combine", "over", "composite", "porter duff", "stencil", "atop"],
            inputs=[
                io.MultiType.Input("A", types=[io.Image, io.Video], display_name="Background", tooltip="Sets the size, length, audio and frame rate."),
                io.MultiType.Input("B", types=[io.Image, io.Video], display_name="Foreground", tooltip="Loops when shorter than the background."),
                io.Boolean.Input("bypass", default=False),
                io.Combo.Input("mode", options=MERGE_MODES, default="over", tooltip="mask keeps the background inside the foreground alpha, stencil keeps it outside."),
                io.Float.Input("mix", default=1.0, min=0.0, max=1.0, step=0.01, display_mode=io.NumberDisplay.slider, round=0.001),
                io.Combo.Input("foreground_fit", options=["stretch", "contain", "fit", "letterbox", "pad", "none", "center", "original"], default="stretch", tooltip="contain, fit, letterbox and pad keep the aspect ratio. none, center and original keep the pixel size."),
                io.Combo.Input("blend_space", options=["linear", "srgb"], default="linear", tooltip="linear mixes light. srgb matches design tools for modes such as overlay or soft light."),
                io.Boolean.Input("invert_mask", default=False),
                io.Mask.Input("mask", optional=True, display_name="Mask", tooltip="Limits the merge: 0 keeps the background."),
            ],
            outputs=media_outputs(),
        )

    @classmethod
    def execute(cls, A, B, bypass, mode, mix, foreground_fit, blend_space, invert_mask, mask=None) -> io.NodeOutput:
        clip = load_clip(A, "A")
        frames = clip.frames
        effect_mask = prepare_mask(mask, *frames.shape[:3], invert=invert_mask)
        out_mask = output_mask(effect_mask, frames, invert_mask)
        if all_true(bypass) or all_close(mix, 0.0):
            return clip_output(clip, out_mask)
        foreground = cycle_to_length(load_clip(B, "B").frames, frames.shape[0])
        height, width = frames.shape[1:3]
        fit, linear = scalar(foreground_fit, str), scalar(blend_space, str) == "linear"

        def process(background, indices, front, matte):
            opacity = param_tensor(mix, indices, background)
            opacity[true_frames(bypass, indices)] = 0.0
            if matte is not None:
                opacity = opacity * matte.unsqueeze(-1)
            return composite(background, fit_image(front, width, height, fit), scalar(mode, str), opacity, linear)

        (out,) = process_chunks(frames, process, 8.0, foreground, effect_mask)
        return clip_output(clip.with_frames(out), out_mask if effect_mask is not None else output_mask(None, out, invert_mask))
