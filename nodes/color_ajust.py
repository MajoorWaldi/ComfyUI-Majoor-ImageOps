import torch
from comfy_api.input import CurveInput
from comfy_api.latest import io

from ._effect import CATEGORY, image_input, mask_input, media_outputs, run_filter
from .core.color import ZONES, grade, linear_to_srgb, srgb_to_linear
from .core.curve import CURVE_LUT_SIZE, apply_curve_lut, is_identity_lut
from .core.params import scalar

ZONE_SLIDERS = ("temperature", "tint", "contrast", "saturation", "vibrance", "gamma", "brightness")

# Ends of the colour ramp drawn behind a slider.
RAMPS = {
    "temperature": ([64, 128, 255], [200, 200, 200], [255, 160, 48]),
    "tint": ([64, 200, 96], [200, 200, 200], [224, 80, 208]),
    "hue": ([0, 255, 255], [0, 0, 255], [255, 0, 255], [255, 0, 0], [255, 255, 0], [0, 255, 0], [0, 255, 255]),
    "saturation": ([128, 128, 128], [160, 112, 112], [255, 32, 32]),
    "vibrance": ([128, 128, 128], [160, 112, 112], [255, 32, 32]),
}


def _slider(name: str, limit: float = 100.0, low: float | None = None) -> io.Float.Input:
    ramp = RAMPS.get(name.rsplit("_", 1)[-1])
    options = {"default": 0.0, "min": -limit if low is None else low, "max": limit, "step": 1.0, "round": 0.001}
    if ramp is None:
        return io.Float.Input(name, display_mode=io.NumberDisplay.slider, **options)
    stops = [{"offset": index / (len(ramp) - 1), "color": color} for index, color in enumerate(ramp)]
    return io.Float.Input(name, display_mode=io.NumberDisplay.gradient_slider, gradient_stops=stops, **options)


def _gamma(name: str) -> io.Float.Input:
    return io.Float.Input(name, default=1.0, min=0.2, max=2.2, step=0.01, display_mode=io.NumberDisplay.slider, round=0.001)


def _grade_slider(name: str, default: float, low: float, high: float, tooltip: str) -> io.Float.Input:
    return io.Float.Input(name, default=default, min=low, max=high, step=0.01, display_mode=io.NumberDisplay.slider, round=0.0001, optional=True, tooltip=tooltip)


class ImageOpsColorAjust(io.ComfyNode):

    @classmethod
    def define_schema(cls) -> io.Schema:
        zones = []
        for zone in ZONES:
            zones += [_slider(f"{zone}_hue", 180.0), _slider(f"{zone}_amount", low=0.0)]
            zones += [_gamma(f"{zone}_{name}") if name == "gamma" else _slider(f"{zone}_{name}") for name in ZONE_SLIDERS]
        return io.Schema(
            node_id="ImageOpsColorAjust",
            display_name="〽️ Image Ops Color Correct",
            category=CATEGORY,
            essentials_category="Image Tools",
            description="Grade and color correction in linear light, global or by shadows, midtones and highlights, with a master curve.",
            search_aliases=["color correct", "color", "grade", "grading", "exposure", "lift gamma gain", "hue", "saturation", "brightness", "contrast", "gamma", "temperature"],
            inputs=[
                io.Boolean.Input("bypass", default=False),
                _slider("temperature"),
                _slider("tint"),
                _slider("hue", 180.0),
                _slider("brightness"),
                _slider("contrast"),
                _slider("saturation"),
                _slider("vibrance"),
                _gamma("gamma"),
                io.Combo.Input("input_space", options=["srgb", "linear"], default="srgb", tooltip="Encoding of the image. Use linear for scene-linear or HDR sources."),
                *zones,
                io.Boolean.Input("invert_mask", default=False),
                image_input(),
                mask_input(),
                io.Curve.Input("curve", optional=True, tooltip="Master curve, applied last. HDR values outside 0-1 keep their overshoot."),
                _grade_slider("exposure", 0.0, -10.0, 10.0, "Exposure in stops."),
                _grade_slider("blackpoint", 0.0, -1.0, 1.0, "Linear value sent to 0."),
                _grade_slider("whitepoint", 1.0, 0.01, 10.0, "Linear value sent to 1."),
                _grade_slider("lift", 0.0, -1.0, 1.0, "Raises black, keeps white."),
                _grade_slider("gain", 1.0, 0.0, 10.0, "Scales white, keeps black."),
                _grade_slider("multiply", 1.0, 0.0, 10.0, "Multiplies linear values."),
                _grade_slider("offset", 0.0, -1.0, 1.0, "Added to linear values."),
            ],
            outputs=media_outputs(),
        )

    @classmethod
    def execute(cls, bypass, input_space, invert_mask, image=None, mask=None, curve=None, **params) -> io.NodeOutput:
        encoded = scalar(input_space, str) != "linear"
        lut = None
        if curve is not None:
            lut = torch.from_numpy(CurveInput.from_raw(curve).to_lut(CURVE_LUT_SIZE)).float()
            if is_identity_lut(lut):
                lut = None

        def process(source, frames):
            rgb = source[..., :3]
            linear = srgb_to_linear(rgb) if encoded else rgb
            graded = grade(linear, params, frames)
            if graded is not linear:
                rgb = linear_to_srgb(graded) if encoded else graded
            result = torch.cat([rgb, source[..., 3:]], dim=-1)
            return result if lut is None else apply_curve_lut(result, lut)

        return run_filter(image, mask, invert_mask, bypass, process, working_set=8.0)
