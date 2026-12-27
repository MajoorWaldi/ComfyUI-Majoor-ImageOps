from comfy_api.latest import io

from ._effect import CATEGORY
from .core.alpha import alpha_mask
from .core.media import frame_rate
from .core.memory import check_budget, to_intermediate
from .core.params import scalar
from .core.timeline import DIRECTIONS, FILL_MODES, LENGTH_MODES, SELECT_MODES, frame_plan, plan_audio
from .core.video_edit import trim_frame_range
from .core.video_io import clip_to_video, cut_file, is_file, load_range, read_timing

LABEL = "ImageOps Frame Range"
MAX_FRAMES = 10000000


class ImageOpsFrameRange(io.ComfyNode):

    @classmethod
    def define_schema(cls) -> io.Schema:
        return io.Schema(
            node_id="ImageOpsFrameRange",
            display_name="〽️ Image Ops Frame Range",
            category=CATEGORY,
            essentials_category="Video Tools",
            has_intermediate_output=True,
            description="Choose the frames of a clip, then their order, speed, holds and length. The audio follows the frames.",
            search_aliases=["frame range", "frames", "trim", "slice", "select frames", "every nth", "retime", "speed", "fps", "hold", "freeze", "loop", "reverse", "timeline"],
            inputs=[
                io.MultiType.Input("image", types=[io.Image, io.Video], display_name="Image/Video", optional=True, tooltip="IMAGE batch or VIDEO."),
                io.Mask.Input("mask", optional=True, tooltip="Matte of the clip. It goes through the same frames."),
                io.Boolean.Input("bypass", default=False),
                io.Combo.Input("select", options=SELECT_MODES, default="range", tooltip="range: from trim_start to trim_end. frames: a written list. single_frame: one frame, held by the length."),
                io.Int.Input("trim_start", default=0, min=-MAX_FRAMES, max=MAX_FRAMES, step=1, tooltip="First frame kept. -24 starts 24 frames before the end."),
                io.Int.Input("trim_end", default=-1, min=-MAX_FRAMES, max=MAX_FRAMES, step=1, tooltip="Last frame kept. -1 is the last frame of the clip."),
                io.Int.Input("step", default=1, min=1, max=10000, step=1, tooltip="Keep one frame out of this many."),
                io.String.Input("frames", default="0-23", tooltip="Frames and ranges in playing order: 0-10, 24, 30-90:5. -1 is the last frame, 20-10 plays backwards, ~8 spreads 8 frames evenly."),
                io.Int.Input("single_frame", default=0, min=-MAX_FRAMES, max=MAX_FRAMES, step=1, tooltip="Frame kept. -1 is the last frame of the clip."),
                io.Combo.Input("direction", options=DIRECTIONS, default="forward", tooltip="bounce plays forward then backwards, without doubling the ends so it loops."),
                io.Float.Input("speed", default=1.0, min=0.05, max=100.0, step=0.05, tooltip="2 plays twice as fast. Frames are dropped or repeated, never blended."),
                io.Float.Input("fps", default=0.0, min=0.0, max=1000.0, step=0.001, tooltip="Frame rate of the result, for the same duration. 0 keeps the rate of the clip."),
                io.Int.Input("hold_start", default=0, min=0, max=MAX_FRAMES, step=1, tooltip="Extra copies of the first frame, before the clip."),
                io.Int.Input("hold_end", default=0, min=0, max=MAX_FRAMES, step=1, tooltip="Extra copies of the last frame, after the clip."),
                io.Combo.Input("length_mode", options=LENGTH_MODES, default="selection", tooltip="selection: as many frames as chosen. source: the length of the input clip. custom: the length below."),
                io.Int.Input("length", default=24, min=1, max=MAX_FRAMES, step=1, tooltip="Frames of the result. A longer clip is cut."),
                io.Combo.Input("fill", options=FILL_MODES, default="loop", tooltip="A clip shorter than the length starts again, or holds its last frame."),
                io.Float.Input("image_fps", default=24.0, min=1.0, max=1000.0, step=0.001, optional=True, advanced=True, tooltip="Frame rate of an IMAGE batch."),
                io.Video.Input("video", optional=True, tooltip="Connect the VIDEO source here for the native Video Edit player."),
                io.Combo.Input("editor_mode", options=["interactive", "video_edit"], default="interactive", advanced=True, tooltip="video_edit sets the range with ComfyUI's own video player. Connect the source to video."),
                io.VideoEdit.Input("video_edit", features=["trim"], optional=True),
            ],
            outputs=[
                io.Image.Output("image", display_name="image"),
                io.Int.Output("frame_count", display_name="frame_count"),
                io.Video.Output("video", display_name="video", tooltip="Same frames as VIDEO, with the matching audio."),
                io.Mask.Output("mask", display_name="mask", tooltip="Same frames of the mask input, or the alpha of the picture."),
                io.Float.Output("fps", display_name="fps"),
                io.String.Output("frame_indices", display_name="frame_indices", tooltip="Source frame of each output frame. Fits the frames input of another Frame Range."),
            ],
        )

    @classmethod
    def execute(cls, bypass, select, trim_start, trim_end, step, frames, single_frame, direction, speed, fps, hold_start, hold_end, length_mode, length, fill,
                image=None, mask=None, image_fps=24.0, video=None, editor_mode="interactive", video_edit=None) -> io.NodeOutput:
        native_edit = scalar(editor_mode, str) == "video_edit"
        media = video if image is None or (native_edit and video is not None) else image
        count, source_fps = read_timing(media, fps=scalar(image_fps))
        start, end = scalar(trim_start, int), scalar(trim_end, int)
        if native_edit:
            start, end = trim_frame_range(video_edit, float(source_fps), count)
        speed, fill = scalar(speed), scalar(fill, str)
        rate = frame_rate(scalar(fps)) if scalar(fps) > 0 else source_fps
        settings = {} if scalar(bypass, bool) else {
            "select": scalar(select, str), "trim_start": start, "trim_end": end, "step": scalar(step, int), "frames": scalar(frames, str), "single_frame": scalar(single_frame, int),
            "direction": scalar(direction, str), "speed": speed, "hold_start": scalar(hold_start, int), "hold_end": scalar(hold_end, int),
            "length_mode": scalar(length_mode, str), "length": scalar(length, int), "fill": fill,
        }
        if not settings:
            rate, speed = source_fps, 1.0
        plan = frame_plan(count, source_fps, rate, label=LABEL, **settings)

        first, last = min(plan.pattern), max(plan.pattern)
        clip = load_range(media, first, last, fps=scalar(image_fps))
        kept = clip.frames.shape[0]
        if plan.indices == list(range(first, last + 1)) and rate == source_fps:
            result = clip.with_frames(to_intermediate(clip.frames))
            output = cut_file(media, first, last) if is_file(media) else None
        else:
            check_budget(len(plan.indices), *clip.frames.shape[1:], multiplier=1.0, label=LABEL, device=clip.frames.device)
            # The container of a file can announce more frames than it holds.
            positions = [min(index - first, kept - 1) for index in plan.indices]
            audio = plan_audio(clip.audio, plan.shifted(-first), source_fps, rate, speed, fill)
            result = clip.with_frames(to_intermediate(clip.frames[positions]), frame_rate=rate, audio=audio)
            output = None
        total = result.frames.shape[0]
        if mask is None:
            matte = alpha_mask(result.frames)
        else:
            mask = mask.reshape(-1, *mask.shape[-2:])
            matte = to_intermediate(mask[[min(index, mask.shape[0] - 1) for index in plan.indices[:total]]])
        indices = ", ".join(map(str, plan.indices[:total]))
        return io.NodeOutput(
            result.frames, total, output if output is not None else clip_to_video(result), matte, float(result.frame_rate), indices,
            ui={"imageops_clips": [{"slot": 0, "count": count, "fps": float(source_fps)}]},
        )
