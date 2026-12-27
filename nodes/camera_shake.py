import math

from comfy_api.latest import io

from ._effect import CATEGORY, FILL_MODES, image_input, matte_input, media_outputs, warp_clip
from .core.batch import cycle_to_length
from .core.media import frame_rate, load_clip
from .core.noise import frame_random
from .core.params import all_true, scalar
from .core.sampling import FILTERS
from .transform import layer_matrix, warp_by_matrices


def shake_series(count: int, amount: float, seed: int, salt: int, smoothing: float, frequency: float) -> list[float]:
    """Smoothed random motion per frame, read `frequency` times faster than the clip."""
    samples = [frame_random(seed, 0, salt) * amount]
    for index in range(math.ceil((count - 1) * frequency) + 1):
        samples.append(samples[-1] * smoothing + frame_random(seed, index, salt) * amount * (1.0 - smoothing))
    samples = samples[1:]
    series = []
    for frame in range(count):
        position = frame * frequency
        low = int(position)
        high = min(low + 1, len(samples) - 1)
        series.append(samples[low] + (samples[high] - samples[low]) * (position - low))
    return series


class ImageOpsCameraShake(io.ComfyNode):

    @classmethod
    def define_schema(cls) -> io.Schema:
        return io.Schema(
            node_id="ImageOpsCameraShake",
            display_name="〽️ Image Ops Camera Shake",
            category=CATEGORY,
            essentials_category="Image Tools",
            description="Handheld camera motion on a clip, or on a still turned into a clip.",
            search_aliases=["camera shake", "shake", "jitter", "handheld", "camera"],
            inputs=[
                io.Boolean.Input("bypass", default=False),
                io.Float.Input("translate_px", default=12.0, min=0.0, max=512.0, step=0.1, tooltip="Largest shift in pixels."),
                io.Float.Input("rotate_deg", default=1.5, min=0.0, max=45.0, step=0.01, tooltip="Largest rotation in degrees."),
                io.Float.Input("zoom", default=0.03, min=0.0, max=1.0, step=0.001, display_mode=io.NumberDisplay.slider, tooltip="Largest scale change."),
                io.Float.Input("smoothing", default=0.65, min=0.0, max=0.98, step=0.01, display_mode=io.NumberDisplay.slider, tooltip="Inertia of the motion."),
                io.Float.Input("shake_frequency", default=1.0, min=0.05, max=8.0, step=0.05, display_mode=io.NumberDisplay.slider, tooltip="Speed of the motion."),
                io.Int.Input("frame_length", default=24, min=1, max=4096, step=1, tooltip="Frames to produce from a single image."),
                io.Float.Input("fps", default=12.0, min=1.0, max=120.0, step=0.1, tooltip="Frame rate of the output when the input is not a VIDEO."),
                io.Int.Input("seed", default=12345, min=0, max=0xFFFFFFFFFFFFFFFF),
                io.Combo.Input("filter", options=list(FILTERS), default="bilinear"),
                io.Combo.Input("fill_mode", options=FILL_MODES, default="mirror"),
                io.Color.Input("fill_color", default="#000000"),
                io.Boolean.Input("invert_mask", default=False),
                image_input(),
                matte_input(),
            ],
            outputs=media_outputs(),
        )

    @classmethod
    def execute(cls, bypass, translate_px, rotate_deg, zoom, smoothing, shake_frequency, frame_length, fps, seed, filter, fill_mode, fill_color, invert_mask, image=None, mask=None) -> io.NodeOutput:
        clip = load_clip(image)
        if not clip.is_video and not all_true(bypass):
            frames = clip.frames
            if frames.shape[0] < scalar(frame_length, int):
                frames = cycle_to_length(frames, scalar(frame_length, int))
            clip = clip.with_frames(frames, frame_rate=frame_rate(scalar(fps)))
        count, height, width = clip.frames.shape[:3]
        seed = scalar(seed, int)

        def series(amount, offset, salt):
            return shake_series(count, scalar(amount), seed + offset, salt, scalar(smoothing), scalar(shake_frequency))

        matrices = [
            layer_matrix(width, height, tx=tx, ty=ty, rotation=rotation, sx=max(0.01, 1.0 + change), sy=max(0.01, 1.0 + change))
            for tx, ty, rotation, change in zip(series(translate_px, 11, 1), series(translate_px, 23, 2), series(rotate_deg, 37, 3), series(zoom, 53, 4))
        ]
        fill = scalar(fill_mode, str)
        process = warp_by_matrices(matrices, width, height, scalar(filter, str), fill)
        return warp_clip(clip, mask, invert_mask, bypass, process, fill_mode=fill, fill_color=scalar(fill_color, str))
