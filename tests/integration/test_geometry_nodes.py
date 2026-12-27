import json
from pathlib import Path

import pytest
import torch

GOLDEN = Path(__file__).resolve().parents[1] / "golden"


@pytest.mark.parametrize("name", ["transform", "spherize"])
def test_golden_shared_with_the_preview(run, name):
    golden = json.loads((GOLDEN / f"{name}.json").read_text(encoding="utf-8"))
    for case in golden["cases"]:
        image = torch.tensor(golden["input"], dtype=torch.float32)[None] / 255.0
        out = run(name.capitalize(), image=image, **case["params"]).args[0]
        difference = (out[0] * 255.0 - torch.tensor(case["expected"], dtype=torch.float32)).abs().max()
        assert difference <= 1.5, case["params"]


def test_transform_moves_flips_and_rotates_exactly(run):
    image = torch.rand(1, 40, 40, 3)
    assert torch.allclose(run("Transform", image=image, translate_x=5.0).args[0][:, :, 5:], image[:, :, :-5], atol=1e-3)
    assert torch.allclose(run("Transform", image=image, flip="both").args[0], image.flip(1, 2), atol=1e-3)
    assert torch.allclose(run("Transform", image=image, rotate_deg=90.0).args[0], torch.rot90(image, -1, (1, 2)), atol=2e-3)


def test_transform_expand_fits_the_rotated_picture(run):
    assert run("Transform", image=torch.ones(1, 200, 100, 3), rotate_deg=90.0, expand=True).args[0].shape[1:3] == (100, 200)


@pytest.mark.parametrize("fill_mode", ["mirror", "expand"])
def test_masked_transform_keeps_color_bounded_at_edges(run, fill_mode):
    out = run("Transform", image=torch.rand(1, 96, 128, 4), mask=torch.rand(1, 96, 128), translate_x=7.0, rotate_deg=3.0, scale=1.05, fill_mode=fill_mode, filter="bilinear")
    assert float(out.args[0][..., :3].max()) <= 1.0 + 1e-3


def test_crop_moves_the_matte_and_reports_its_box(run):
    image, mask = torch.zeros(1, 100, 100, 3), torch.zeros(1, 100, 100)
    image[:, :50, :50] = 1.0
    mask[:, :50, :50] = 1.0
    out = run("Crop", image=image, mask=mask, width=50, height=50, crop_center_x=0.25, crop_center_y=0.25, crop_scale=0.5).args
    assert (out[0] > 0.99).all() and (out[1] > 0.99).all()
    assert out[3] == {"x": 0, "y": 0, "width": 50, "height": 50} == {key: out[2]["bbox"][key] for key in out[3]}


def test_crop_then_stitch_is_lossless(run):
    image = torch.rand(2, 60, 80, 3)
    crop = run("Crop", image=image, width=30, height=30, crop_scale=0.5).args
    for place in ({"crop_bbox": crop[2]}, {"bounding_box": crop[3]}):
        assert torch.allclose(run("CropStitch", original=image, crop=crop[0], **place).args[0], image, atol=1e-4)


def test_stitch_takes_the_mask_of_the_crop(run):
    image, mask = torch.zeros(1, 60, 60, 3), torch.zeros(1, 60, 60)
    mask[:, 24:36, 24:36] = 1.0
    crop = run("Crop", image=image, mask=mask, width=60, height=60, crop_scale=0.5).args
    out = run("CropStitch", original=image, crop=torch.ones(1, 60, 60, 3), crop_mask=crop[1], crop_bbox=crop[2]).args
    assert torch.allclose(out[1], mask, atol=0.51) and out[1][0, 30, 30] > 0.9999 and out[1][0, 18, 18] == 0.0
    whole = run("CropStitch", original=image, crop=torch.ones(1, 60, 60, 3), crop_mask=mask, crop_bbox=crop[2], mask_space="original").args
    assert torch.allclose(whole[1], mask)


def test_stitch_follows_the_original_to_another_size(run):
    small = run("Crop", image=torch.zeros(1, 50, 100, 3), width=25, height=25, crop_scale=0.5, crop_center_x=0.25).args
    out = run("CropStitch", original=torch.zeros(1, 100, 200, 3), crop=torch.ones(1, 25, 25, 3), crop_bbox=small[2])
    assert out.ui["imageops_stitch"][0]["boxes"] == [[24, 24, 50, 50]]
    assert out.args[1].sum() == 2500


def test_stitch_sends_its_inputs_to_the_preview(run):
    seen = run("CropStitch", original=torch.zeros(300, 20, 20, 3), crop=torch.ones(300, 700, 350, 3), crop_mask=torch.ones(1, 20, 20)).ui["imageops_stitch"][0]
    assert (seen["crop"]["count"], len(seen["crop"]["files"]), len(seen["boxes"])) == (300, 240, 300)
    assert seen["mask"]["files"][0]["type"] == "temp"


def test_stitch_feather_fades_inside_the_crop(run):
    out = run("CropStitch", original=torch.zeros(1, 60, 60, 3), crop=torch.ones(1, 20, 20, 3), bounding_box={"x": 20, "y": 20, "width": 20, "height": 20}, feather=4).args
    row = out[1][0, 30]
    assert float(row[:20].max()) == 0.0 and float(row[20]) < 0.3 and float(row[30]) > 0.9999


def test_corner_pin_half(run):
    assert float(run("CornerPin", image=torch.ones(1, 40, 60, 3), tl_x=0.5, bl_x=0.5).args[1].mean()) == pytest.approx(0.5, abs=0.02)


def test_padout_places_the_picture_and_masks_the_rest(run):
    for position, left in [(0.0, 0), (0.5, 3), (1.0, 6)]:
        out = run("PadOut", image=torch.ones(2, 4, 8, 3), canvas_width=8, target_format="1:1", image_scale=0.25, position_x=position, position_y=0.0).args
        assert out[2:4] == (8, 8)
        assert torch.all(out[0][:, :1, left:left + 2] == 1)
        assert out[1].sum() == 124


@pytest.mark.parametrize("fill_mode", ["constant", "edge_extend", "reflect", "blurry"])
def test_padout_margins_larger_than_the_picture(run, fill_mode):
    out = run("PadOut", image=torch.rand(1, 4, 6, 4), canvas_mode="legacy_padding", pad_left=20, pad_top=9, pad_right=1, pad_bottom=0, fill_mode=fill_mode, blur_radius=2).args
    assert out[0].shape == (1, 13, 27, 4) and (out[2], out[3]) == (27, 13)


def test_padout_refuses_an_output_over_the_budget(run, imageops_extension, monkeypatch):
    import sys

    memory = sys.modules[f"{imageops_extension.__name__}.nodes.core.memory"]
    monkeypatch.setattr(memory, "MAX_ALLOC_MB", 1)
    with pytest.raises(memory.MemoryBudgetError):
        run("PadOut", image=torch.ones(364, 4, 8, 3), canvas_width=32, canvas_height=32)


def test_padout_primary_controls_follow_core_resize_and_pad(nodes):
    inputs = nodes["ImageOpsPadOut"].GET_NODE_INFO_V1()["input"]["required"]
    assert [name for name, spec in inputs.items() if not spec[1].get("advanced")] == ["target_format", "canvas_width", "canvas_height", "image_scale"]
