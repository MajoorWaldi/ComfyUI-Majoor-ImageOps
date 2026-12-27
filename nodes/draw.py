import base64
import binascii
import json
from io import BytesIO

import numpy as np
import torch
from comfy_api.latest import io
from PIL import Image

from ._effect import CATEGORY, clip_output, process_chunks
from .core.alpha import alpha_mask
from .core.color import hex_to_rgb
from .core.compose import composite
from .core.masks import invert_frames
from .core.media import Clip, load_clip
from .core.params import all_true, scalar
from .core.sampling import resize_image

# Workflow files are untrusted: bound what gets decoded.
MAX_PAYLOAD_CHARS = 32_000_000
MAX_LAYERS_CHARS = 64_000_000
MAX_LAYERS = 256


def paint_layers(overlay_data: str, overlay_layers: str) -> list[tuple[dict, float]]:
    """(payload, opacity) of the visible paint layers, from the back. `overlay_data` is the single-layer format."""
    if overlay_layers and len(overlay_layers) <= MAX_LAYERS_CHARS:
        layers = json.loads(overlay_layers)
        layers = layers.get("layers", []) if isinstance(layers, dict) else layers
        return [(read_payload(layer.get("data", "")), float(layer.get("opacity", 1.0))) for layer in layers[:MAX_LAYERS] if layer.get("enabled", True) and layer.get("data")]
    return [(read_payload(overlay_data), 1.0)] if overlay_data else []


def read_payload(payload) -> dict:
    if isinstance(payload, dict):
        return payload
    return json.loads(payload) if payload.startswith("{") else {"data": payload}


def decode_layer(payload: dict, width: int, height: int) -> torch.Tensor | None:
    """[1,H,W,4] paint layer; `bounds` places a picture trimmed to its strokes."""
    data = str(payload.get("data", "")).rpartition(",")[2]
    if not data or len(data) > MAX_PAYLOAD_CHARS:
        return None
    try:
        with Image.open(BytesIO(base64.b64decode(data))) as picture:
            pixels = torch.from_numpy(np.asarray(picture.convert("RGBA"), dtype=np.float32) / 255.0)[None]
    except (binascii.Error, OSError) as error:
        raise ValueError("ImageOps Paint: the saved strokes are not a readable picture.") from error
    bounds = payload.get("bounds")
    if not bounds:
        return resize_image(pixels, width, height)
    scale_x, scale_y = width / payload.get("width", width), height / payload.get("height", height)
    left, top = round(bounds["x"] * scale_x), round(bounds["y"] * scale_y)
    pixels = resize_image(pixels, max(1, round(bounds["width"] * scale_x)), max(1, round(bounds["height"] * scale_y)))
    layer = torch.zeros((1, height, width, 4))
    x0, y0, x1, y1 = max(0, left), max(0, top), min(width, left + pixels.shape[2]), min(height, top + pixels.shape[1])
    if x1 > x0 and y1 > y0:
        layer[:, y0:y1, x0:x1] = pixels[:, y0 - top:y1 - top, x0 - left:x1 - left]
    return layer


class ImageOpsDraw(io.ComfyNode):

    @classmethod
    def define_schema(cls) -> io.Schema:
        return io.Schema(
            node_id="ImageOpsDraw",
            display_name="〽️ ImageOps Paint",
            category=CATEGORY,
            essentials_category="Image Tools",
            description="Paint on an image, a clip or a blank canvas, directly in the node.",
            search_aliases=["paint", "draw", "brush", "eraser", "sketch", "mask paint"],
            inputs=[
                io.Boolean.Input("bypass", default=False),
                io.Int.Input("width", default=1024, min=64, max=4096, step=64, tooltip="Canvas size when no image is connected."),
                io.Int.Input("height", default=1024, min=64, max=4096, step=64, tooltip="Canvas size when no image is connected."),
                io.Boolean.Input("sync_dimensions", default=True, label_on="Linked", label_off="Free"),
                io.Color.Input("bg_color", default="#000000", tooltip="Canvas color when no image is connected."),
                # The brush settings only drive the live canvas.
                io.Combo.Input("tool", options=["brush", "eraser"], default="brush"),
                io.Combo.Input("brush_edge", options=["hard", "soft"], default="hard"),
                io.Float.Input("brush_softness", default=0.5, min=0.0, max=1.0, step=0.01, display_mode=io.NumberDisplay.slider, tooltip="Falloff of the soft brush."),
                io.Color.Input("brush_color", default="#FFFFFF"),
                io.Float.Input("brush_opacity", default=1.0, min=0.0, max=1.0, step=0.01, display_mode=io.NumberDisplay.slider),
                io.Int.Input("brush_size", default=10, min=1, max=256, step=1, display_mode=io.NumberDisplay.slider),
                io.Boolean.Input("brush_pressure_size", default=True),
                io.Boolean.Input("brush_pressure_opacity", default=True),
                io.Boolean.Input("brush_tilt_size", default=False),
                io.Combo.Input("overlay_format", options=["png", "webp"], default="png", tooltip="Storage of the strokes in the workflow."),
                io.String.Input("overlay_data", default="", multiline=False),
                io.String.Input("overlay_layers", default="", multiline=False),
                io.Boolean.Input("invert_mask", default=False),
                io.MultiType.Input("image", types=[io.Image, io.Video], optional=True, display_name="Images/Video", tooltip="Background to paint on."),
            ],
            outputs=[
                io.Image.Output("image", display_name="image"),
                io.Image.Output("source_image", display_name="source_image", tooltip="The background without paint."),
                io.Mask.Output("mask", display_name="mask", tooltip="What the paint covers."),
                io.Video.Output("video", display_name="video", tooltip="Same frames as VIDEO, with the source audio and frame rate."),
            ],
        )

    @classmethod
    def execute(cls, bypass, width, height, sync_dimensions, bg_color, tool, brush_edge, brush_softness, brush_color, brush_opacity, brush_size,
                brush_pressure_size, brush_pressure_opacity, brush_tilt_size, overlay_format, overlay_data, overlay_layers, invert_mask, image=None) -> io.NodeOutput:
        if image is None:
            clip = Clip(torch.tensor(hex_to_rgb(scalar(bg_color, str))).expand(1, scalar(height, int), scalar(width, int), 3).contiguous())
        else:
            clip = load_clip(image)
        source = clip.frames
        count, target_h, target_w = source.shape[:3]
        paint = torch.zeros((1, target_h, target_w, 4))
        if not all_true(bypass):
            for payload, opacity in paint_layers(overlay_data, overlay_layers):
                layer = decode_layer(payload, target_w, target_h)
                if layer is not None:
                    paint = composite(paint, layer, "over", max(0.0, min(1.0, opacity)))
            if paint[..., 3].any():
                (frames,) = process_chunks(source, lambda frames, indices: composite(frames, paint.to(frames), "over"), 6.0)
                clip = clip.with_frames(frames)
        painted, mask, video = clip_output(clip, invert_frames(alpha_mask(paint).expand(count, -1, -1), invert_mask)).args
        return io.NodeOutput(painted, source, mask, video)
