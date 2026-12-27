import pytest
import torch

from nodes.core.compose import MERGE_MODES, OPERATORS, composite, fit_image


def pixel(*values):
    return torch.tensor(values).view(1, 1, 1, -1)


def test_over_keeps_hdr_and_opaque_background_stays_rgb():
    out = composite(pixel(0.0, 0.0, 0.0), pixel(2.5, 2.5, 2.5), "over")
    assert torch.allclose(out, pixel(2.5, 2.5, 2.5))


def test_over_straight_alpha():
    out = composite(pixel(0.0, 0.0, 1.0, 0.5), pixel(1.0, 0.0, 0.0, 0.5), "over")
    assert out.flatten().tolist() == pytest.approx([2 / 3, 0.0, 1 / 3, 0.75])


def test_blend_mode_shows_the_foreground_where_the_background_is_empty():
    out = composite(pixel(1.0, 1.0, 1.0, 0.0), pixel(0.2, 0.4, 0.6, 1.0), "multiply")
    assert out.flatten().tolist() == pytest.approx([0.2, 0.4, 0.6, 1.0])


def test_add_keeps_negative_values():
    assert torch.allclose(composite(pixel(-0.5, -0.5, -0.5), pixel(1.0, 1.0, 1.0), "add"), pixel(0.5, 0.5, 0.5))


@pytest.mark.parametrize("mode, alpha", [("in", 0.15), ("out", 0.15), ("atop", 0.5), ("xor", 0.5), ("mask", 0.15), ("stencil", 0.35), ("under", 0.65)])
def test_operator_coverage(mode, alpha):
    out = composite(pixel(0.0, 0.0, 0.0, 0.5), pixel(1.0, 1.0, 1.0, 0.3), mode)
    assert float(out[..., 3]) == pytest.approx(alpha)


@pytest.mark.parametrize("mode", MERGE_MODES)
def test_zero_opacity_is_the_background(mode):
    background = torch.rand(1, 4, 4, 4)
    out = composite(background, torch.rand(1, 4, 4, 4), mode, 0.0)
    assert torch.allclose(out, background, atol=1e-4)
    assert set(OPERATORS) < set(MERGE_MODES)


def test_contain_adds_transparent_bars():
    out = fit_image(torch.ones(1, 4, 8, 3), 8, 8, "contain")
    assert out[0, :, 0, 3].tolist() == [0, 0, 1, 1, 1, 1, 0, 0]
