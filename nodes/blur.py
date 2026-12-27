from comfy_api.latest import io

from ._effect import CATEGORY, image_input, mask_input, media_outputs, run_filter, working_space_input
from .core.alpha import on_premultiplied
from .core.filters import blur
from .core.params import scalar
from .core.sampling import in_linear_light


class ImageOpsBlur(io.ComfyNode):

    @classmethod
    def define_schema(cls) -> io.Schema:
        return io.Schema(
            node_id="ImageOpsBlur",
            display_name="〽️ Image Ops Blur",
            category=CATEGORY,
            essentials_category="Image Tools",
            description="Gaussian, box, lens or edge-preserving blur. Transparent images blur premultiplied, without dark edges.",
            search_aliases=["blur", "defocus"],
            inputs=[
                io.Boolean.Input("bypass", default=False),
                io.Combo.Input("blur_type", options=["gaussian", "box", "defocus", "surface"], default="gaussian"),
                io.Int.Input("radius", default=3, min=0, max=128, step=1, display_mode=io.NumberDisplay.slider, tooltip="Reach of the blur in pixels. surface stops at 16."),
                io.Float.Input("sigma", default=0.0, min=0.0, max=64.0, step=0.01, display_mode=io.NumberDisplay.slider, round=0.001, tooltip="gaussian: standard deviation in pixels, 0 = radius / 3. surface: color difference that still blurs, 0 = 0.15. Unused by box and defocus."),
                io.Boolean.Input("invert_mask", default=False),
                image_input(),
                mask_input(),
                working_space_input(),
            ],
            outputs=media_outputs(),
        )

    @classmethod
    def execute(cls, bypass, blur_type, radius, sigma, invert_mask, working_space="linear", image=None, mask=None) -> io.NodeOutput:
        # The surface threshold is a perceptual difference, so that filter stays on encoded values.
        linear = scalar(working_space, str) == "linear" and scalar(blur_type, str) != "surface"

        def process(source, frames):
            return in_linear_light(source, lambda x: on_premultiplied(x, lambda y: blur(y, radius, sigma, scalar(blur_type, str), frames)), linear)

        return run_filter(image, mask, invert_mask, bypass, process, working_set=10.0)
