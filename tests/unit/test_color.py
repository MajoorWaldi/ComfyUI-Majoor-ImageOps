import pytest
import torch

from nodes.core.color import ZONE_PARAMS, ZONES, apply_vibrance, grade, hex_to_rgb, linear_to_srgb, srgb_to_linear


def params(**values):
    neutral = {name: 1.0 if name == "gamma" else 0.0 for name in ZONE_PARAMS}
    zones = {f"{zone}_{name}": 1.0 if name == "gamma" else 0.0 for zone in ZONES for name in ZONE_PARAMS}
    return {"hue": 0.0, **neutral, **zones, **values}


def test_srgb_round_trip_keeps_hdr():
    image = torch.tensor([-0.5, 0.0, 0.01, 0.5, 1.0, 6.0])
    assert torch.allclose(linear_to_srgb(srgb_to_linear(image)), image, atol=1e-5)


def test_neutral_grade_keeps_hdr():
    image = torch.tensor([[[[2.0, 5.0, 10.0]]]])
    assert torch.allclose(grade(image, params(), [0]), image, atol=1e-4)


def test_brightness_is_a_gain_in_linear_light():
    image = torch.tensor([[[[0.25, 0.5, 2.0]]]])
    assert torch.allclose(grade(image, params(brightness=20.0), [0]), image * 1.2, atol=1e-4)


def test_vibrance_keeps_highlights():
    image = torch.tensor([[[[3.0, 0.2, 0.2]]]])
    assert apply_vibrance(image, torch.full((1, 1, 1, 1), 0.5)).max() > 1.0
    assert torch.allclose(apply_vibrance(image, torch.zeros(1, 1, 1, 1)), image)


def test_hex():
    assert hex_to_rgb("#ff0080") == pytest.approx((1.0, 0.0, 128 / 255))
    assert hex_to_rgb("#fff") == pytest.approx((1.0, 1.0, 1.0))
