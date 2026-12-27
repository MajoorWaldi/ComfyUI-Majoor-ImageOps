"""Blend formulas against the golden vectors shared with the live preview."""
import json
from pathlib import Path

import pytest
import torch

from nodes.core.blend import blend_rgb

GOLDEN = json.loads((Path(__file__).resolve().parent.parent / "golden" / "blend_modes.json").read_text(encoding="utf-8"))
CASES = [(mode, case["base"], case["top"], case["expected"]) for mode, spec in GOLDEN["modes"].items() for case in spec["cases"]]


@pytest.mark.parametrize("mode, base, top, expected", CASES)
def test_blend_matches_golden(mode, base, top, expected):
    result = blend_rgb(torch.full((1, 1, 1, 3), base), torch.full((1, 1, 1, 3), top), mode)
    assert result.flatten().tolist() == pytest.approx([expected] * 3, abs=1e-4)


@pytest.mark.parametrize("mode", GOLDEN["modes"])
def test_blend_is_finite_on_boundaries(mode):
    values = torch.tensor(GOLDEN["boundary_values"])
    base, top = torch.meshgrid(values, values, indexing="ij")
    assert torch.isfinite(blend_rgb(base[..., None].expand(-1, -1, 3), top[..., None].expand(-1, -1, 3), mode)).all()
