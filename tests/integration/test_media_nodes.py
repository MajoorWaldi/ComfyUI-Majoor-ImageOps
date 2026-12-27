import json
from fractions import Fraction

import pytest
import torch
from comfy_api.latest import VideoComponents, VideoFromComponents, VideoFromFile, VideoFromList


def video(frames, fps=24, audio=None):
    audio = None if audio is None else {"waveform": audio, "sample_rate": 48000}
    return VideoFromComponents(VideoComponents(images=frames, frame_rate=Fraction(fps), audio=audio))


def ramp(count):
    return (torch.arange(count, dtype=torch.float32) / count).view(-1, 1, 1, 1).expand(-1, 16, 16, 3)


@pytest.fixture
def video_file(tmp_path):
    from comfy_api.latest import Types

    path = tmp_path / "clip.mp4"
    video(torch.rand(12, 64, 64, 3), audio=torch.rand(1, 2, 24000)).save_to(str(path), format=Types.VideoContainer.MP4, codec=Types.VideoCodec.H264)
    return VideoFromFile(str(path))


def clips(*sources):
    return {f"image_{i}": source for i, source in enumerate(sources, 1)}


def edit(*entries):
    return json.dumps({"version": 2, "clips": [{"slot": f"image_{slot}", "in": first, "out": last, **rest} for slot, first, last, *more in entries for rest in [more[0] if more else {}]]})


def test_frame_range_trims_frames_and_audio(run):
    source, audio = ramp(10), torch.arange(20000.0).view(1, 1, -1)
    out = run("FrameRange", image=video(source, audio=audio), trim_start=2, trim_end=4)
    assert torch.equal(out.args[0], source[2:5]) and out.args[1] == 3
    assert torch.equal(out.args[2].get_components().audio["waveform"], audio[..., 4000:10000])
    assert out.args[4:] == (24.0, "2, 3, 4")
    assert out.ui == {"imageops_clips": [{"slot": 0, "count": 10, "fps": 24.0}]}


@pytest.mark.parametrize("values, expected", [
    ({"trim_start": -3}, [7, 8, 9]),
    ({"trim_end": 8, "step": 4}, [0, 4, 8]),
    ({"select": "single_frame", "single_frame": 7}, [7]),
    ({"select": "single_frame", "single_frame": 3, "length_mode": "custom", "length": 3}, [3, 3, 3]),
    ({"select": "frames", "frames": "5, 0-2, -1"}, [5, 0, 1, 2, 9]),
    ({"trim_start": 2, "trim_end": 4, "length_mode": "custom", "length": 5}, [2, 3, 4, 2, 3]),
    ({"trim_start": 2, "trim_end": 4, "length_mode": "custom", "length": 5, "fill": "hold"}, [2, 3, 4, 4, 4]),
    ({"trim_start": 2, "trim_end": 4, "direction": "reverse"}, [4, 3, 2]),
    ({"trim_start": 2, "trim_end": 4, "direction": "bounce", "length_mode": "custom", "length": 6}, [2, 3, 4, 3, 2, 3]),
    ({"trim_start": 2, "trim_end": 4, "length_mode": "source"}, [2, 3, 4, 2, 3, 4, 2, 3, 4, 2]),
    ({"trim_start": 2, "trim_end": 4, "hold_start": 2, "hold_end": 1}, [2, 2, 2, 3, 4, 4]),
    ({"speed": 2.0}, [0, 2, 4, 6, 8]),
    ({"trim_end": 1, "speed": 0.5}, [0, 0, 1, 1]),
    ({"trim_end": 3, "fps": 12.0}, [0, 2]),
    ({"bypass": True, "direction": "reverse"}, list(range(10))),
])
def test_frame_range_stages(run, values, expected):
    matte = torch.arange(10.0).view(-1, 1, 1).expand(-1, 16, 16) / 10
    out = run("FrameRange", image=ramp(10), mask=matte, **values).args
    assert torch.equal(out[0], ramp(10)[expected]) and torch.equal(out[3], matte[expected])
    assert out[5] == ", ".join(map(str, expected))


@pytest.mark.parametrize("values", [{}, {"direction": "reverse"}])
def test_frame_range_reads_only_the_useful_part_of_a_file(run, video_file, monkeypatch, values):
    monkeypatch.setattr(video_file, "get_components", lambda: pytest.fail("the whole file was decoded"))
    out = run("FrameRange", image=video_file, trim_start=3, trim_end=8, **values).args
    assert out[1] == 6 == out[0].shape[0]


def test_frame_range_keeps_audio_in_time(run):
    audio = torch.arange(20000.0).view(1, 1, -1)
    source = video(ramp(10), audio=audio)
    backwards = run("FrameRange", image=source, trim_start=2, trim_end=4, direction="reverse").args[2].get_components()
    assert torch.equal(backwards.audio["waveform"], audio[..., 4000:10000].flip(-1))
    held = run("FrameRange", image=source, trim_end=1, hold_start=1, hold_end=1).args[2].get_components().audio["waveform"]
    assert held.shape[-1] == 8000 and not held[..., :2000].any() and torch.equal(held[..., 2000:6000], audio[..., :4000]) and not held[..., 6000:].any()
    fast = run("FrameRange", image=source, speed=2.0, fps=12.0).args
    assert fast[4] == 12.0 and fast[2].get_components().audio["waveform"].shape[-1] == round(fast[1] * 48000 / 12)


def test_frame_range_native_editor_uses_seconds(run):
    out = run("FrameRange", video=video(ramp(30), 10), editor_mode="video_edit", video_edit={"trim": {"start_time": 0.5, "duration": 1}}).args
    assert torch.equal(out[0], ramp(30)[5:15])
    assert out[2].get_components().frame_rate == Fraction(10)


@pytest.mark.parametrize("values, message", [
    ({"trim_start": 5, "trim_end": 2}, "precedes"), ({"select": "frames", "frames": "1-a"}, "cannot read"), ({"select": "frames", "frames": "50"}, "selects no frame"),
])
def test_frame_range_errors(run, values, message):
    with pytest.raises(ValueError, match=message):
        run("FrameRange", image=ramp(10), **values)


def test_append_joins_frames_and_audio(run):
    first, silent = video(torch.ones(2, 16, 16, 3), audio=torch.ones(1, 1, 4000)), video(torch.zeros(3, 16, 16, 3))
    out = run("Append", clips=clips(first, silent))
    assert out.args[1:4] == (5, 16, 16) and out.args[5] == 24.0
    joined = out.args[4].get_components().audio["waveform"]
    assert joined.shape[-1] == 10000 and float(joined[..., 4000:].abs().max()) == 0.0
    assert out.ui["imageops_clips"][1] == {"slot": "image_2", "count": 3, "fps": 24.0}


def test_append_joins_files_without_encoding_frames(run, video_file):
    out = run("Append", clips=clips(video_file, video_file), edit=edit((1, 0, -1), (2, 2, 5))).args
    assert out[1] == 16 and isinstance(out[4], VideoFromList) and out[4].get_components().images.shape[0] == 16


def test_append_saves_a_joined_file(run, video_file, tmp_path):
    path = tmp_path / "joined.mp4"
    run("Append", clips=clips(video_file, video_file), edit=edit((1, 0, 5), (2, 2, 5), (1, 6, -1))).args[4].save_to(str(path))
    assert VideoFromFile(str(path)).get_frame_count() == 16


def test_append_plays_the_edit_in_its_order(run):
    source = ramp(10)
    out = run("Append", clips=clips(source, ramp(4) + 2.0), edit=edit((1, 6, 7), (2, 1, 1), (1, 0, 1), (9, 0, 3))).args[0]
    assert torch.equal(out[:, 0, 0, 0], torch.cat([source[6:8], ramp(4)[1:2] + 2.0, source[:2]])[:, 0, 0, 0])


def test_append_matches_frame_rates_and_sample_rates(run):
    slow = video(ramp(10), 10, audio=torch.ones(1, 1, 48000))
    fast = VideoFromComponents(VideoComponents(images=ramp(20), frame_rate=Fraction(20), audio={"waveform": torch.ones(1, 2, 24000), "sample_rate": 24000}))
    out = run("Append", clips=clips(slow, fast)).args
    assert out[1] == 20 and torch.equal(out[0][10:], ramp(20)[::2])
    audio = out[4].get_components().audio
    assert audio["sample_rate"] == 48000 and audio["waveform"].shape == (1, 2, 96000)
    assert audio["waveform"][..., 60000:90000].mean() == pytest.approx(1.0, abs=0.01)
    assert run("Append", clips=clips(slow, fast), fps=20.0).args[1] == 40


def test_append_crossfade(run):
    source = clips(video(torch.zeros(10, 8, 8, 3), audio=torch.ones(1, 1, 20000)), video(torch.ones(10, 8, 8, 3), audio=torch.ones(1, 1, 20000)))
    out = run("Append", clips=source, transition="crossfade", transition_frames=3).args
    assert out[0][:, 0, 0, 0].tolist() == pytest.approx([0.0] * 7 + [0.25, 0.5, 0.75] + [1.0] * 7)
    assert out[4].get_components().audio["waveform"].shape[-1] == 34000
    black = run("Append", clips=clips(torch.ones(4, 8, 8, 3), torch.ones(4, 8, 8, 3)), transition="fade_black", transition_frames=1).args[0]
    assert black[:, 0, 0, 0].tolist() == [1, 1, 1, 0.5, 0.5, 1, 1, 1]


def test_append_crossfade_of_transparent_clips(run):
    opaque, empty = torch.ones(2, 8, 8, 4), torch.zeros(2, 8, 8, 4)
    out = run("Append", clips=clips(opaque, empty), transition="crossfade", transition_frames=1).args[0]
    assert out[1, 0, 0].tolist() == pytest.approx([1.0, 1.0, 1.0, 0.5])


def test_append_gain_and_soundtrack(run):
    source = video(ramp(4), audio=torch.ones(1, 1, 8000))
    music = {"waveform": torch.ones(1, 2, 100000), "sample_rate": 48000}
    quiet = edit((1, 0, -1, {"gain": 0.5}))

    def waveform(**values):
        return run("Append", clips=clips(source), edit=quiet, **values).args[4].get_components().audio["waveform"]

    assert float(waveform().max()) == 0.5
    replaced, mixed = waveform(audio=music, audio_gain=0.25), waveform(audio=music, audio_gain=0.25, audio_mode="mix")
    assert replaced.shape == (1, 2, 8000) and float(replaced.max()) == 0.25 and float(mixed.min()) == 0.75


def test_append_holds_a_still(run):
    out = run("Append", clips=clips(torch.ones(1, 8, 8, 3), torch.zeros(3, 8, 8, 3)), still_frames=5, edit=edit((1, 1, -1), (2, 0, -1))).args
    assert out[0][:, 0, 0, 0].tolist() == [1, 1, 1, 1, 0, 0, 0]


def test_append_bypass_is_the_first_clip(run):
    out = run("Append", clips=clips(ramp(4), ramp(3)), edit=edit((2, 0, 1)), bypass=True).args
    assert torch.equal(out[0], ramp(4))


@pytest.mark.parametrize("values, message", [
    ({"clips": clips(ramp(5)), "edit": edit((1, 3, 1))}, "precedes"), ({"clips": {}}, "at least one"), ({"clips": clips(ramp(5)), "edit": edit((2, 0, 1))}, "no connected clip"),
])
def test_append_errors(run, values, message):
    with pytest.raises(ValueError, match=message):
        run("Append", **values)


def test_append_sizes(run):
    small, wide = torch.ones(1, 4, 4, 3), torch.ones(1, 8, 16, 3)
    assert run("Append", clips=clips(small, wide)).args[2:4] == (4, 4)
    largest = run("Append", clips=clips(small, wide), size="largest", margin_color="#ff0000").args
    assert largest[2:4] == (16, 8) and largest[0][0, 0, 0].tolist() == [1, 0, 0] and largest[0][0, 4, 8].tolist() == pytest.approx([1, 1, 1])
    empty = run("Append", clips=clips(small, wide), size="largest", fit="center", margins="transparent").args[0]
    assert empty.shape == (2, 8, 16, 4) and float(empty[0, 0, 0, 3]) == 0.0 and float(empty[0, 4, 8, 3]) == 1.0
    for fit in ("cover", "stretch"):
        assert torch.allclose(run("Append", clips=clips(small, wide), size="largest", fit=fit).args[0], torch.ones(2, 8, 16, 3), atol=1e-4)


def test_image_fps_sets_the_video_rate(run):
    assert run("Append", clips=clips(ramp(4)), image_fps=60.0).args[4].get_components().frame_rate == Fraction(60)


@pytest.fixture
def temp(tmp_path, monkeypatch):
    import folder_paths

    monkeypatch.setattr(folder_paths, "get_temp_directory", lambda: str(tmp_path))
    return tmp_path


@pytest.mark.parametrize("format, count, suffix", [("images", 16, ".png"), ("contact_sheet", 1, ".png"), ("animated_webp", 1, ".webp"), ("animated_gif", 1, ".gif")])
@pytest.mark.parametrize("save_view", [False, True])
def test_preview_files(run, temp, format, count, suffix, save_view):
    image = torch.rand(20, 16, 16, 3) * 2.0
    out = run("Preview", image=image, image_b=1.0 - image[:3], view="wipe", exposure=1.0, format=format, save_view=save_view)
    files = out.ui["images"]
    assert len(files) == count and all(item["filename"].endswith(suffix) and (temp / item["filename"]).is_file() for item in files)
    assert torch.equal(out.args[0], image)
    seen = out.ui["imageops_view"][0]
    assert (seen["width"], seen["a"]["count"], len(seen["a"]["files"]), seen["b"]["count"], seen["mask"]) == (16, 20, 20, 3, None)


def test_preview_saves_the_view_only_when_asked(run, temp):
    from PIL import Image

    a, b = torch.full((1, 8, 8, 3), 0.2), torch.full((1, 4, 8, 3), 0.6)
    pixel = lambda out: Image.open(temp / out.ui["images"][0]["filename"]).getpixel((6, 4))[:3]
    settings = {"image": a, "image_b": b, "view": "difference"}
    assert pixel(run("Preview", **settings)) == (51, 51, 51)
    assert pixel(run("Preview", **settings, save_view=True)) == (102, 102, 102)
    assert pixel(run("Preview", image=a, mask=torch.ones(1, 8, 8), channels="mask", save_view=True)) == (255, 255, 255)


def test_preview_mask_alone_and_side_by_side_size(run, temp):
    from PIL import Image

    out = run("Preview", mask=torch.full((2, 6, 4), 0.5))
    assert out.args[0].shape == (2, 6, 4, 3) and out.ui["imageops_view"][0]["mask"]["count"] == 2
    out = run("Preview", image=torch.zeros(1, 8, 8, 3), image_b=torch.zeros(1, 4, 8, 4), view="side_by_side", save_view=True)
    assert Image.open(temp / out.ui["images"][0]["filename"]).size == (24, 8)
