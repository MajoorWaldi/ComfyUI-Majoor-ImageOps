"""Write the backend results the live preview is checked against (tests/golden/transform.json, spherize.json, nodes.json).

Run it with the Python of ComfyUI after an intended change of a node:
    python tests/scripts/generate_golden.py
"""
import base64
import importlib.util
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT.parents[1]))

import comfy.options  # noqa: E402

comfy.options.enable_args_parsing(False)

import torch  # noqa: E402

SIZE = (24, 16)
CASES = {
    "Transform": [
        {"translate_x": 2.5, "translate_y": -1.25, "rotate_deg": 12.0, "scale": 1.4, "filter": "bilinear"},
        {"rotate_deg": -20.0, "scale": 0.7, "filter": "bilinear", "fill_mode": "transparent"},
        {"scale": 0.8, "scale_x": 1.5, "skew_x": 10.0, "pivot_x": 0.25, "pivot_y": 0.75, "filter": "bilinear", "fill_mode": "expand"},
        {"flip": "both", "translate_x": 3.0, "filter": "bilinear", "fill_mode": "mirror"},
    ],
    "Spherize": [
        {"mode": "spherize", "strength": 0.6}, {"mode": "spherize", "strength": 0.6, "invert": True},
        {"mode": "fisheye", "strength": 0.8}, {"mode": "defisheye", "strength": 0.8},
        {"mode": "latlong", "strength": 1.0, "yaw": 30.0, "pitch": 10.0}, {"mode": "unlatlong", "strength": 1.0},
        {"mode": "lens", "k1": 0.15, "k2": 0.05}, {"mode": "lens", "k1": 0.15, "k2": 0.05, "invert": True},
    ],
}

MASK, ALPHA = {"mask"}, {"alpha"}
NODE_CASES = [
    ("ColorAjust", {"exposure": 0.4, "contrast": 20.0, "saturation": 30.0, "temperature": 15.0, "tint": -10.0}, set()),
    ("ColorAjust", {"exposure": -0.3, "tint": 20.0}, MASK),
    ("ColorAjust", {"hue": 40.0, "vibrance": 50.0, "gamma": 1.3, "shadows_hue": 220.0, "shadows_amount": 40.0, "highlights_brightness": -20.0}, ALPHA),
    ("ColorAjust", {"blackpoint": 0.02, "whitepoint": 0.9, "lift": 0.02, "gain": 1.2, "multiply": 0.9, "offset": 0.01, "midtones_gamma": 0.8, "input_space": "linear"}, set()),
    ("Blur", {"radius": 3}, MASK), ("Blur", {"radius": 3, "working_space": "srgb"}, ALPHA),
    ("Blur", {"radius": 2, "blur_type": "box"}, set()), ("Blur", {"radius": 3, "blur_type": "defocus"}, ALPHA), ("Blur", {"radius": 3, "blur_type": "surface"}, set()),
    ("Invert", {}, MASK), ("Invert", {"invert_alpha": True}, ALPHA), ("Clamp", {"min_v": 0.2, "max_v": 0.7}, MASK),
    ("Channel", {"mode": "extract", "channel": "Alpha"}, ALPHA), ("Channel", {"mode": "shuffle", "out_r": "B", "out_g": "Luma", "out_b": "R", "out_a": "Mask"}, MASK),
    ("Keyer", {"mode": "color", "key_color": "#2080c0", "tolerance": 0.2, "softness": 0.3}, set()),
    ("Keyer", {"mode": "chroma", "key_color": "#2080c0", "tolerance": 0.1, "softness": 0.2, "despill": 0.8, "grow": 1, "blur": 2}, MASK),
    ("Keyer", {"mode": "luma", "tolerance": 0.3, "softness": 0.3, "invert": True, "output": "matte"}, ALPHA),
    ("CropStitch", {"feather": 4, "edge_color_match": 0.6}, {"crop", "crop_mask"}), ("CropStitch", {"edge_grow": -2}, {"crop", "crop_mask"}),
    ("PadOut", {"canvas_mode": "legacy_padding", "pad_left": 4, "pad_top": 2, "pad_right": 6, "pad_bottom": 3, "fill_color": "#204060"}, set()),
    ("PadOut", {"canvas_width": 48, "canvas_height": 40, "image_scale": 0.8, "fill_mode": "reflect", "position_x": 0.2}, set()),
    ("Vignette", {"amount": 0.7, "color": "#203040"}, MASK), ("ChromaticAberration", {"amount": 3.0}, ALPHA),
    ("Bloom", {"threshold": 0.5, "intensity": 1.0, "radius": 3}, MASK), ("Defocus", {"max_blur_radius": 3, "num_layers": 4}, {"depth"}),
    ("Grain", {"amount": 0.4, "size": 2.0, "luma_response": 0.5}, MASK), ("Grain", {"amount": 0.4, "blend_mode": "overlay", "monochrome": False}, set()),
    ("Noise", {"width": 64, "height": 64, "scale": 24.0, "octaves": 3}, None), ("Noise", {"width": 64, "height": 64, "scale": 24.0, "fractal_mode": "ridged", "basis": "value", "seamless": True, "offset_z": 5.0}, None),
    ("Ramp", {"width": 24, "height": 16, "ramp_mode": "smoothstep", "end_y": 1.0}, None), ("Ramp", {"width": 24, "height": 16, "ramp_shape": "radial", "invert": True, "ramp_mode": "ease_in", "start_x": 0.5}, None),
    ("Constant", {"width": 40, "height": 24, "mode": "checkerboard", "tile_size": 5, "offset_x": -3, "aspect_ratio": "4:3"}, None), ("Constant", {"width": 40, "height": 24, "mode": "grid", "tile_size": 8, "alpha": 0.5}, None),
    ("Transform", {"rotate_deg": 15.0, "filter": "bilinear", "fill_mode": "transparent"}, MASK), ("CameraShake", {"translate_px": 3.0, "rotate_deg": 2.0, "filter": "bilinear"}, MASK),
    ("CornerPin", {"tl_x": 0.2, "tr_y": 0.15, "br_x": 0.9, "filter": "bilinear"}, MASK), ("Distort", {"strength_x": 3.0, "strength_y": 2.0}, {"displacement"}),
    ("Spherize", {"strength": 0.5}, MASK), ("Crop", {"width": 12, "height": 12, "aspect_ratio": "1:1"}, MASK),
    ("Merge", {"mode": "screen", "mix": 0.8}, {"B", "mask"}), ("Merge", {"mode": "over"}, {"B", "alpha"}),
    ("MaskConvert", {"reverse": True, "mask_source": "luma", "black_point": 0.2, "white_point": 0.8}, set()),
]


# The settings of a Crop, those of the Crop Stitch after it, and what goes from one to the other. The crop is inverted in between.
STITCH_CASES = [
    ({"width": 12, "height": 12, "aspect_ratio": "1:1", "crop_scale": 0.6, "crop_center_x": 0.7, "crop_center_y": 0.4}, {}, ["bbox"]),
    ({"width": 16, "height": 9, "aspect_ratio": "16:9", "crop_scale": 0.7, "crop_center_x": 0.35}, {"feather": 2, "edge_color_match": 0.5}, ["bbox"]),
    ({"width": 10, "height": 14, "aspect_ratio": "custom", "crop_center_x": 0.2}, {"edge_grow": -1}, ["bounding_box"]),
    ({"width": 12, "height": 12, "aspect_ratio": "1:1", "crop_scale": 0.8, "crop_center_x": 0.3}, {"feather": 1}, ["bbox", "mask"]),
    ({"width": 12, "height": 12, "aspect_ratio": "1:1", "crop_scale": 0.8, "crop_center_x": 0.3}, {"mask_space": "original"}, ["bbox", "original_mask"]),
]


def encode(pixels):
    pixels = (pixels.clamp(0, 1) * 255.0).round().byte()
    return {"size": [pixels.shape[1], pixels.shape[0]], "channels": pixels.shape[2], "data": base64.b64encode(pixels.numpy().tobytes()).decode()}


def node_golden(nodes, image):
    """Both outputs of a node on the same small picture, with what is connected to it."""
    height, width = image.shape[:2]
    ys, xs = torch.meshgrid(torch.linspace(0, 1, height), torch.linspace(0, 1, width), indexing="ij")
    mask = (1.3 - 2.0 * torch.hypot(xs - 0.5, ys - 0.5)).clamp(0, 1)
    sources = {
        "image": image[..., :3], "alpha": torch.cat([image[..., :3], (0.3 + xs).clamp(0, 1)[..., None]], dim=-1), "mask": mask[..., None],
        "other": torch.cat([image.flip(1)[..., [1, 2, 0]], (0.2 + ys).clamp(0, 1)[..., None]], dim=-1),
    }
    sources = {name: (pixels * 255.0).round() / 255.0 for name, pixels in sources.items()}
    results = []
    for name, params, connected in NODE_CASES:
        node = nodes[f"ImageOps{name}"]
        widgets = {**defaults_of(node), **params}
        values = dict(widgets)
        wires = {}
        if connected is not None:
            wires[{"Merge": "A", "CropStitch": "original"}.get(name, "image")] = "alpha" if "alpha" in connected else "image"
            wires.update({slot: "mask" if slot.endswith("mask") else "other" for slot in sorted(connected - {"alpha"})})
        values.update({slot: sources[source][None, ..., 0] if source == "mask" else sources[source][None] for slot, source in wires.items()})
        out = node.execute(**values).args
        results.append({"node": f"ImageOps{name}", "params": params, "widgets": widgets, "inputs": wires, "image": encode(out[0][0]), "mask": encode(out[1][0][..., None])})
    return {"sources": {name: encode(pixels) for name, pixels in sources.items()}, "cases": results, "stitch": stitch_golden(nodes, sources), "view": view_golden(sys.modules[nodes["ImageOpsPreview"].__module__], sources)}


def stitch_golden(nodes, sources):
    image, mask = sources["image"][None], sources["mask"][None, ..., 0]
    results = []
    for crop_params, params, wires in STITCH_CASES:
        crop_widgets, widgets = {**defaults_of(nodes["ImageOpsCrop"]), **crop_params}, {**defaults_of(nodes["ImageOpsCropStitch"]), **params}
        crop = nodes["ImageOpsCrop"].execute(**crop_widgets, image=image, mask=mask).args
        places = {"bbox": ("crop_bbox", crop[2]), "bounding_box": ("bounding_box", crop[3]), "mask": ("crop_mask", crop[1]), "original_mask": ("crop_mask", mask)}
        out = nodes["ImageOpsCropStitch"].execute(**widgets, original=image, crop=1.0 - crop[0], **dict(places[wire] for wire in wires)).args
        results.append({"crop_widgets": crop_widgets, "params": params, "widgets": widgets, "wires": wires, "image": encode(out[0][0]), "mask": encode(out[1][0][..., None])})
    return results


VIEW_CASES = [
    {}, {"view": "b"}, {"view": "wipe", "wipe_position": 0.3}, {"view": "side_by_side", "channels": "luma"}, {"view": "difference", "exposure": 2.0},
    {"channels": "red"}, {"channels": "blue", "gamma": 1.8}, {"channels": "mask"}, {"channels": "mask_overlay", "exposure": -1.5}, {"view": "wipe", "channels": "mask"},
]


def view_golden(preview, sources):
    """What the viewer shows, compared with src/preview/ops/viewer.ts."""
    a, b, mask = sources["image"][None], sources["other"][None], sources["mask"][None, ..., 0]
    results = []
    for params in VIEW_CASES:
        values = {"view": "a", "channels": "rgb", "wipe_position": 0.5, "exposure": 0.0, "gamma": 1.0, **params}
        results.append({"params": values, "image": encode(preview.render_view(a, mask, b, **values)[0])})
    return results


def defaults_of(node):
    return {item.id: item.default if item.default is not None else item.options[0] for item in node.define_schema().inputs if not getattr(item, "force_input", None) and (getattr(item, "default", None) is not None or getattr(item, "options", None))}


PLANS = [
    {}, {"trim_start": -30, "trim_end": -5}, {"trim_start": 3, "step": 7}, {"select": "frames", "frames": "0-10, 24, 90-30:5, -1; ~8\n140-5"},
    {"select": "single_frame", "single_frame": -2, "length_mode": "custom", "length": 9}, {"direction": "reverse", "speed": 1.7}, {"direction": "bounce", "trim_end": 9, "length_mode": "source"},
    {"trim_end": 20, "speed": 0.35, "hold_start": 4, "hold_end": 6, "length_mode": "custom", "length": 90, "fill": "hold"}, {"fps": 24}, {"fps": 60, "speed": 0.5, "trim_end": 40},
]


def timeline_golden(timeline):
    """Source frames of the same settings, compared with src/preview/core/timeline.ts."""
    count, rate = 100, 30000 / 1001
    plans = [{"settings": settings, "indices": timeline.frame_plan(count, rate, settings.get("fps", rate), **{key: value for key, value in settings.items() if key != "fps"}).indices} for settings in PLANS]
    overlaps = [{"lengths": lengths, "frames": frames, "overlaps": timeline.join_overlaps(lengths, frames)} for lengths, frames in (([24, 5, 1, 48], 12), ([30, 30], 0))]
    return {"count": count, "fps": rate, "plans": plans, "overlaps": overlaps}


def main():
    spec = importlib.util.spec_from_file_location("imageops_golden", ROOT / "__init__.py", submodule_search_locations=[str(ROOT)])
    module = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = module
    spec.loader.exec_module(module)
    width, height = SIZE
    ys, xs = torch.meshgrid(torch.linspace(0, 1, height), torch.linspace(0, 1, width), indexing="ij")
    image = torch.stack([xs, ys, 0.5 + 0.5 * torch.sin(xs * 9.0) * torch.cos(ys * 7.0), torch.ones_like(xs)], dim=-1)
    pixels = (image * 255.0).round()
    nodes = {item.define_schema().node_id: item for item in module.NODES}
    (ROOT / "tests" / "golden" / "nodes.json").write_text(json.dumps(node_golden(nodes, pixels / 255.0)), encoding="utf-8")
    timeline = sys.modules[f"{spec.name}.nodes.core.timeline"]
    (ROOT / "tests" / "golden" / "timeline.json").write_text(json.dumps(timeline_golden(timeline)), encoding="utf-8")
    for name, cases in CASES.items():
        node = nodes[f"ImageOps{name}"]
        results = []
        for params in cases:
            values = {**defaults_of(node), **params}
            out = node.execute(image=pixels[None] / 255.0, **values).args[0][0]
            results.append({"params": params, "expected": (out * 255.0).round().clamp(0, 255).int().tolist()})
        path = ROOT / "tests" / "golden" / f"{name.lower()}.json"
        path.write_text(json.dumps({"width": width, "height": height, "input": pixels.int().tolist(), "cases": results}), encoding="utf-8")


if __name__ == "__main__":
    main()
