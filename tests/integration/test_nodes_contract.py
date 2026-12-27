"""What every node promises: neutral settings, bypass, channels, masks, output types."""
from fractions import Fraction

import pytest
import torch
from comfy_api.latest import VideoComponents, VideoFromComponents, Input

NODE_IDS = [
    "Append", "Bloom", "Blur", "CameraShake", "Channel", "ChromaticAberration", "Clamp", "ColorAjust", "Comp", "Constant", "CornerPin", "Crop", "CropStitch",
    "Defocus", "Distort", "Draw", "FrameRange", "Grain", "Invert", "Keyer", "MaskConvert", "Merge", "Noise", "PadOut", "Preview", "Ramp", "Roto", "Spherize",
    "Text", "Transform", "Vignette",
]
PICTURES = {"image", "image_1", "A", "B", "original", "crop", "displacement", "depth"}
GENERATORS = {"Constant", "Noise", "Ramp"}
FILTERS = ["Bloom", "Blur", "ChromaticAberration", "Clamp", "ColorAjust", "Defocus", "Grain", "Invert", "Keyer", "Text", "Vignette"]
OUTPUT_TYPES = {"INT": int, "FLOAT": float, "IMAGE": torch.Tensor, "MASK": torch.Tensor}


def connect(node, media):
    inputs = {item.id: media for item in node.define_schema().inputs if item.id in PICTURES}
    return inputs or ({"clips": {"image_1": media}} if node.define_schema().node_id == "ImageOpsAppend" else inputs)


@pytest.fixture(params=["rgb", "rgba", "video"])
def media(request):
    torch.manual_seed(0)
    if request.param == "video":
        audio = {"waveform": torch.rand(1, 2, 6000), "sample_rate": 48000}
        return VideoFromComponents(VideoComponents(images=torch.rand(3, 24, 32, 3), frame_rate=Fraction(24), audio=audio))
    return torch.rand(2, 24, 32, 3 if request.param == "rgb" else 4)


def test_list_covers_the_pack(nodes):
    assert {f"ImageOps{name}" for name in NODE_IDS} == set(nodes)


@pytest.mark.parametrize("name", NODE_IDS)
def test_outputs_match_the_schema(nodes, run, media, name):
    node = nodes[f"ImageOps{name}"]
    inputs = connect(node, media)
    if name == "MaskConvert":
        inputs["mask"] = torch.rand(2, 24, 32)
    outputs = node.define_schema().outputs
    result = run(name, **inputs).args
    assert len(result) == len(outputs)
    for value, output in zip(result, outputs):
        kind = output.get_io_type()
        if kind in OUTPUT_TYPES:
            assert type(value) is OUTPUT_TYPES[kind], output.id
        if kind == "IMAGE":
            assert value.ndim == 4 and value.shape[-1] in (3, 4) and torch.isfinite(value).all()
        if kind == "MASK":
            assert value.ndim == 3 and 0.0 <= float(value.min()) and float(value.max()) <= 1.0
        if kind == "VIDEO":
            assert isinstance(value, Input.Video)


@pytest.mark.parametrize("name", [n for n in NODE_IDS if n not in {*GENERATORS, "Comp", "Preview", "MaskConvert"}])
def test_bypass_is_the_source(nodes, run, name):
    image = torch.rand(2, 24, 32, 4) * 3.0
    result = run(name, **connect(nodes[f"ImageOps{name}"], image), bypass=True)
    assert torch.equal(result.args[0], image)


@pytest.mark.parametrize("name", FILTERS)
def test_effect_mask_zero_keeps_the_source(run, nodes, name):
    image, mask = torch.rand(1, 24, 32, 3), torch.zeros(1, 24, 32)
    mask[:, :, 16:] = 1.0
    values = {**connect(nodes[f"ImageOps{name}"], image), "mask": mask}
    out = run(name, **values).args[0]
    assert torch.allclose(out[:, :, :16, :3], image[:, :, :16], atol=1e-6)


@pytest.mark.parametrize("name, neutral", [
    ("Transform", {}), ("CornerPin", {}), ("ColorAjust", {}), ("Clamp", {}), ("FrameRange", {}), ("Blur", {"radius": 0}), ("Bloom", {"intensity": 0.0}),
    ("Vignette", {"amount": 0.0}), ("Grain", {"amount": 0.0}), ("Distort", {"strength_x": 0.0, "strength_y": 0.0}), ("Spherize", {"strength": 0.0}),
    ("PadOut", {"canvas_width": 32, "canvas_height": 24}),
])
def test_neutral_settings_change_nothing(run, name, neutral):
    image = torch.rand(2, 24, 32, 3)
    assert torch.allclose(run(name, image=image, **neutral).args[0], image, atol=1e-3)


@pytest.mark.parametrize("name", ["Blur", "Transform", "ColorAjust", "Grain", "CornerPin", "ChromaticAberration"])
def test_chunks_do_not_change_the_result(run, imageops_extension, monkeypatch, name):
    import sys

    memory = sys.modules[f"{imageops_extension.__name__}.nodes.core.memory"]
    image, values = torch.rand(7, 24, 32, 3), {"rotate_deg": [0.0, 5.0, 10.0]} if name == "Transform" else {}
    expected = run(name, image=image, **values).args[0]
    monkeypatch.setattr(memory, "CPU_CHUNK_FRAMES", 2)
    monkeypatch.setattr(memory, "MAX_CHUNK_FRAMES", 2)
    assert torch.allclose(run(name, image=image, **values).args[0], expected, atol=1e-5)


def test_video_keeps_rate_and_audio(run):
    audio = {"waveform": torch.rand(1, 2, 6000), "sample_rate": 48000}
    video = VideoFromComponents(VideoComponents(images=torch.rand(3, 16, 16, 3), frame_rate=Fraction(30000, 1001), audio=audio))
    components = run("Invert", image=video).args[2].get_components()
    assert components.frame_rate == Fraction(30000, 1001)
    assert torch.equal(components.audio["waveform"], audio["waveform"])
