import json
import math
import re

import torch
from comfy_api.latest import io

from ._effect import CATEGORY, process_chunks
from .core.alpha import alpha_mask, ensure_rgba, premultiply
from .core.batch import cycle_to_length
from .core.blend import normalize_blend_mode
from .core.color import hex_to_rgb
from .core.compose import COMP_MODES, composite
from .core.masks import invert_frames, output_mask, prepare_mask
from .core.media import load_clip
from .core.memory import check_budget, to_intermediate
from .core.params import scalar
from .core.sampling import finish_premultiplied, homography, warp

CORNERS = ("tl_x", "tl_y", "tr_x", "tr_y", "bl_x", "bl_y", "br_x", "br_y")
LAYER_BLEND_NAMES = {"over": "normal", "add": "linear-dodge"}


def read_layer(entry: dict, slot: str, index: int) -> dict:
    """Layer settings written by the Comp editor, completed with the defaults of a new layer."""
    offset = min(index, 4) * 0.04

    def number(key, default):
        value = entry.get(key)
        return default if value in (None, "") else float(value)

    corners = [number(key, None) for key in CORNERS]
    mode = normalize_blend_mode(entry.get("mode"))
    return {
        "slot": slot,
        "center_x": number("center_x", 0.5 + offset),
        "center_y": number("center_y", 0.5 + offset),
        "scale": max(0.05, min(8.0, number("scale", 1.0 if index == 0 else 0.5))),
        "rotate_deg": number("rotate_deg", 0.0),
        "opacity": max(0.0, min(1.0, number("opacity", 1.0))),
        "mode": mode if mode in COMP_MODES else "over",
        "enabled": bool(entry.get("enabled", True)),
        "corners": None if None in corners else corners,
    }


def layer_rect(layer: dict, source_w: int, source_h: int, out_w: int, out_h: int) -> tuple[int, int, int, int]:
    """x, y, width, height of a layer before rotation, in whole pixels so that unscaled layers stay sharp."""
    w, h = max(1, round(source_w * layer["scale"])), max(1, round(source_h * layer["scale"]))
    return round(layer["center_x"] * out_w - w / 2.0), round(layer["center_y"] * out_h - h / 2.0), w, h


def layer_quad(layer: dict, source_w: int, source_h: int, out_w: int, out_h: int) -> torch.Tensor:
    """[4,2] canvas positions of the layer corners: top left, top right, bottom left, bottom right."""
    if layer["corners"]:
        return torch.tensor(layer["corners"], dtype=torch.float64).view(4, 2) * torch.tensor([out_w, out_h], dtype=torch.float64)
    x, y, w, h = layer_rect(layer, source_w, source_h, out_w, out_h)
    angle = math.radians(layer["rotate_deg"])
    rotation = torch.tensor([[math.cos(angle), math.sin(angle)], [-math.sin(angle), math.cos(angle)]], dtype=torch.float64)
    corners = torch.tensor([[-w, -h], [w, -h], [-w, h], [w, h]], dtype=torch.float64) / 2.0
    return corners @ rotation + torch.tensor([x + w / 2.0, y + h / 2.0], dtype=torch.float64)


def layers_document(layers: list[tuple], out_w: int, out_h: int) -> dict:
    """The comp as a core LAYERS document, from the first frame of each layer."""
    items = []
    for z_index, (layer, frames, mask) in enumerate(layers):
        source_h, source_w = frames.shape[1:3]
        x, y, w, h = layer_rect(layer, source_w, source_h, out_w, out_h)
        item = {
            "type": "raster", "image": frames[:1], "x": x, "y": y, "w": w, "h": h, "rotation": math.radians(layer["rotate_deg"]),
            "z_index": z_index, "name": layer["slot"], "opacity": layer["opacity"],
            "blend_mode": LAYER_BLEND_NAMES.get(layer["mode"], layer["mode"].replace("_", "-")), "visible": layer["enabled"],
        }
        if mask is not None:
            item["mask"] = prepare_mask(mask, 1, source_h, source_w)
        items.append(item)
    return {"version": 1, "canvas": (out_w, out_h), "layers": items}


class ImageOpsComp(io.ComfyNode):

    @classmethod
    def define_schema(cls) -> io.Schema:
        return io.Schema(
            node_id="ImageOpsComp",
            display_name="〽️ ImageOps Comp",
            category=CATEGORY,
            essentials_category="Image Tools",
            description="Layer compositor. The first layer is at the back.",
            search_aliases=["comp", "composite", "compositor", "image comp", "image composite"],
            accept_all_inputs=True,
            inputs=[
                io.Boolean.Input("bypass", default=False),
                io.Boolean.Input("use_first_layer_size", default=True, label_on="From First Layer", label_off="Custom Format", tooltip="Format of the comp: the first connected layer, or width and height."),
                io.Boolean.Input("auto_layering", default=False, label_on="Largest Layer", label_off="First/Custom", tooltip="Use the size of the largest layer instead."),
                io.Int.Input("width", default=1024, min=1, max=8192, step=1),
                io.Int.Input("height", default=1024, min=1, max=8192, step=1),
                io.Color.Input("background_color", default="#000000"),
                io.String.Input("layers_json", default='{"version":1,"layers":[]}', socketless=True),
                io.Boolean.Input("invert_mask", default=False),
                io.Combo.Input("background", options=["color", "transparent"], default="color", optional=True, tooltip="color: opaque picture over background_color. transparent: RGBA picture, to composite again."),
            ],
            outputs=[
                io.Image.Output("image", display_name="image"),
                io.Mask.Output("mask", display_name="mask", tooltip="What the layers cover."),
                io.Layers.Output("layers", display_name="layers", tooltip="First frame of each layer for the core layer editor, without corner pin and background."),
            ],
        )

    @classmethod
    def execute(cls, bypass, use_first_layer_size, auto_layering, width, height, background_color, layers_json, invert_mask, background="color", **inputs) -> io.NodeOutput:
        saved = json.loads(layers_json or "{}")
        saved = saved.get("layers", []) if isinstance(saved, dict) else saved
        settings = {entry.get("slot"): entry for entry in saved}
        # A layer keeps its rank when a lower slot is only connected to a mask.
        numbers = sorted({int(match[1]) for match in (re.fullmatch(r"(?:image|mask)_(\d+)", name) for name in inputs) if match})
        layers = []
        for index, number in enumerate(numbers):
            slot = f"image_{number}"
            if inputs.get(slot) is not None:
                layers.append((read_layer(settings.get(slot, {}), slot, index), load_clip(inputs[slot], slot).frames, inputs.get(f"mask_{number}")))

        out_w, out_h = scalar(width, int), scalar(height, int)
        if layers and scalar(auto_layering, bool):
            out_w, out_h = max(frames.shape[2] for _, frames, _ in layers), max(frames.shape[1] for _, frames, _ in layers)
        elif layers and scalar(use_first_layer_size, bool):
            out_h, out_w = layers[0][1].shape[1:3]
        count = max((frames.shape[0] for _, frames, _ in layers), default=1)
        document = layers_document(layers, out_w, out_h)

        if layers and scalar(bypass, bool):
            _, frames, mask = layers[0]
            frames = cycle_to_length(frames, count)
            matte = output_mask(prepare_mask(mask, *frames.shape[:3], invert=invert_mask), frames, invert_mask)
            return io.NodeOutput(to_intermediate(frames), to_intermediate(matte), document)

        check_budget(count, out_h, out_w, 5, multiplier=1.0, label="ImageOps Comp", device=torch.device("cpu"))
        transparent = scalar(background, str) == "transparent"
        base = torch.tensor([0.0] * 4 if transparent else hex_to_rgb(scalar(background_color, str)))
        active = []
        for layer, frames, mask in layers:
            if layer["enabled"]:
                source_h, source_w = frames.shape[1:3]
                corners = torch.tensor([[0, 0], [source_w, 0], [0, source_h], [source_w, source_h]], dtype=torch.float64)
                inverse, valid = homography(layer_quad(layer, source_w, source_h, out_w, out_h)[None], corners[None])
                if valid:
                    active.append((layer, frames, prepare_mask(mask, frames.shape[0] if mask is None or mask.ndim == 2 else max(frames.shape[0], mask.shape[0]), source_h, source_w), inverse))

        def render(canvas, indices):
            coverage = torch.zeros_like(canvas[..., 0])
            for layer, frames, mask, inverse in active:
                source = ensure_rgba(frames[[i % frames.shape[0] for i in indices]].to(canvas))
                alpha = source[..., 3:4].clamp(0.0, 1.0)
                if mask is not None:
                    alpha = alpha * mask[[i % mask.shape[0] for i in indices]].to(canvas).unsqueeze(-1)
                source = torch.cat([premultiply(source[..., :3], alpha), alpha], dim=-1)
                source = finish_premultiplied(warp(source, inverse.to(canvas).expand(len(indices), 3, 3), out_w, out_h, "bicubic"))
                canvas = composite(canvas, source, layer["mode"], layer["opacity"])
                alpha = alpha_mask(source) * layer["opacity"]
                coverage = alpha + coverage * (1.0 - alpha)
            return canvas, coverage

        image, matte = process_chunks(base.expand(count, out_h, out_w, -1), render, 12.0)
        return io.NodeOutput(image, invert_frames(matte, invert_mask), document)
