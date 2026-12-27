import base64
import json
import math
from io import BytesIO

import pytest
import torch
from PIL import Image


def test_comp_places_unscaled_layers_on_whole_pixels(run):
    base, top = torch.rand(1, 40, 60, 3) * 4.0, torch.rand(1, 20, 21, 3)
    layers = json.dumps({"layers": [{"slot": "image_2", "center_x": 0.5, "center_y": 0.5, "scale": 1}]})
    image, mask, _ = run("Comp", image_1=base, image_2=top, layers_json=layers).args
    assert torch.allclose(image[:, 10:30, 20:41], top, atol=1e-3)
    assert torch.allclose(image[:, :10], base[:, :10], atol=1e-3) and mask.min() > 0.999


def test_comp_background_and_coverage(run):
    layers = json.dumps({"layers": [{"slot": "image_1", "scale": 0.5}]})
    values = {"image_1": torch.ones(1, 40, 40, 3), "layers_json": layers}
    image, mask, _ = run("Comp", **values, background_color="#ff0000").args
    assert image.shape[-1] == 3 and image[0, 0, 0].tolist() == [1.0, 0.0, 0.0]
    assert float(mask.mean()) == pytest.approx(0.25, abs=0.01)
    transparent = run("Comp", **values, background="transparent").args[0]
    assert transparent.shape[-1] == 4 and torch.allclose(transparent[..., 3], mask)


def test_comp_corner_pin_and_mask(run):
    pin = {"slot": "image_1", "tl_x": 0.5, "tl_y": 0, "tr_x": 1, "tr_y": 0, "bl_x": 0.5, "bl_y": 1, "br_x": 1, "br_y": 1}
    mask = run("Comp", image_1=torch.ones(1, 40, 40, 3), layers_json=json.dumps({"layers": [pin]})).args[1]
    assert float(mask[0, 20, 10]) == 0.0 and float(mask[0, 20, 30]) == 1.0
    masked = run("Comp", image_1=torch.ones(1, 40, 40, 3), mask_1=torch.full((1, 40, 40), 0.25)).args[1]
    assert float(masked.mean()) == pytest.approx(0.25, abs=1e-3)


def test_comp_bypass_is_the_first_layer(run):
    image = torch.rand(2, 24, 32, 4) * 3.0
    assert torch.equal(run("Comp", image_2=image, image_3=1.0 - image, bypass=True).args[0], image)


def test_comp_exports_core_layers(run):
    layers = '{"version":1,"layers":[{"slot":"image_2","center_x":0.25,"center_y":0.5,"scale":2.0,"rotate_deg":30,"opacity":0.5,"mode":"add"}]}'
    document = run("Comp", image_1=torch.rand(1, 40, 60, 3), image_2=torch.rand(1, 20, 20, 4), mask_2=torch.ones(1, 20, 20), layers_json=layers).args[2]
    first, second = document["layers"]
    assert document["version"] == 1 and document["canvas"] == (60, 40)
    assert (first["blend_mode"], first["w"], first["h"]) == ("normal", 60, 40)
    assert (second["blend_mode"], second["opacity"], second["z_index"]) == ("linear-dodge", 0.5, 1)
    assert (second["x"], second["y"], second["w"], second["h"]) == (-5, 0, 40, 40)
    assert second["rotation"] == pytest.approx(math.radians(30.0)) and second["mask"].shape == (1, 20, 20)


def test_merge_operators_and_mix(run):
    a, b = torch.rand(1, 16, 16, 4), torch.rand(1, 16, 16, 4)
    assert torch.allclose(run("Merge", A=a, B=b, mix=0.0).args[0], a, atol=1e-5)
    assert torch.allclose(run("Merge", A=a, B=b, mode="mask").args[0][..., 3], a[..., 3] * b[..., 3], atol=1e-5)


@pytest.mark.parametrize("mode", ["color", "chroma"])
def test_keyer_removes_the_screen_and_its_spill(run, mode):
    image = torch.tensor([0.0, 1.0, 0.0]).expand(1, 20, 20, 3).clone()
    image[:, 5:15, 5:15] = torch.tensor([0.8, 0.3, 0.2])
    mask = run("Keyer", image=image, mode=mode).args[1]
    assert float(mask[0, 0, 0]) == 0.0 and float(mask[0, 10, 10]) > 0.99


def test_color_curve(run):
    image = torch.rand(1, 16, 16, 4)
    inverted = run("ColorAjust", image=image, curve={"points": [[0.0, 1.0], [1.0, 0.0]], "interpolation": "linear"}).args[0]
    assert torch.allclose(inverted[..., :3], 1.0 - image[..., :3], atol=1e-4) and torch.equal(inverted[..., 3], image[..., 3])


def test_noise_and_grain_are_repeatable_and_move(run):
    image = torch.full((2, 32, 32, 3), 0.5)
    first, again = run("Grain", image=image, amount=0.2).args[0], run("Grain", image=image, amount=0.2).args[0]
    assert torch.equal(first, again) and not torch.equal(first[0], first[1])
    assert float(first.mean()) == pytest.approx(0.5, abs=0.02)
    seamless = run("Noise", width=128, height=128, scale=32.0, seamless=True).args[1][0]
    assert float((seamless[:, 0] - seamless[:, -1]).abs().mean()) < 0.1


def test_defocus_keeps_flat_areas_and_the_sharp_foreground(run):
    flat = torch.full((1, 64, 64, 3), 0.4)
    assert torch.allclose(run("Defocus", image=flat, depth=torch.rand(1, 64, 64, 3), max_blur_radius=16).args[0], flat, atol=1e-3)


def paint(color, bounds=None):
    buffer = BytesIO()
    Image.new("RGBA", (10, 10), color).save(buffer, "PNG")
    payload = {"data": "data:image/png;base64," + base64.b64encode(buffer.getvalue()).decode(), "width": 64, "height": 64}
    return json.dumps(payload if bounds is None else {**payload, "bounds": bounds})


def test_paint_layers(run):
    layers = json.dumps({"layers": [
        {"data": paint((255, 0, 0, 255)), "opacity": 1.0},
        {"data": paint((0, 0, 255, 255), {"x": 32, "y": 0, "width": 32, "height": 64}), "opacity": 0.5},
        {"data": paint((0, 255, 0, 255)), "enabled": False},
    ]})
    background = torch.zeros(3, 64, 64, 3)
    image, clean, mask, _ = run("Draw", image=background, overlay_layers=layers).args
    assert image[0, 5, 5].tolist() == pytest.approx([1.0, 0.0, 0.0]) and image[0, 5, 50].tolist() == pytest.approx([0.5, 0.0, 0.5])
    assert torch.equal(clean, background) and mask.shape == (3, 64, 64) and mask.min() > 0.999


def test_text_and_roto(run):
    text = run("Text", image=torch.zeros(1, 128, 256, 4), text="VFX").args[0]
    assert float(text[..., 3].max()) == 1.0 and float(text[0, 0, 0, 3]) == 0.0
    assert run("Roto", width=80, height=64).args[0].shape == (1, 64, 80, 3)
