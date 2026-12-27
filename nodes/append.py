import json

import torch
import torch.nn.functional as F
from comfy_api.latest import VideoFromList, io

from ._effect import CATEGORY
from .core.alpha import ensure_rgba, premultiply, split_rgba, unpremultiply
from .core.color import hex_to_rgb
from .core.compose import fit_image
from .core.media import Clip, frame_rate, load_clip
from .core.memory import check_budget, check_interrupted, to_intermediate
from .core.params import scalar
from .core.timeline import conform_indices, fit_samples, follow_audio, join_overlaps, trim_range
from .core.video_io import clip_to_video, cut_file, is_file, load_range, read_timing, resample_audio

LABEL = "ImageOps Append"
SLOTS = [f"image_{slot}" for slot in range(1, 101)]


def read_edit(edit: str, connected: list[str]) -> list[dict]:
    """Clips in playing order. A source can play several times; without an edit each one plays once."""
    saved = json.loads(edit or "{}").get("clips", [])
    entries = [entry for entry in saved if entry.get("slot") in connected] if saved else [{"slot": slot} for slot in connected]
    if not entries:
        raise ValueError(f"{LABEL}: the timeline holds no connected clip. Press Reset to play every connected clip.")
    return entries


def dissolve(before: torch.Tensor, after: torch.Tensor, amount: torch.Tensor) -> torch.Tensor:
    if before.shape[-1] < 4:
        return torch.lerp(before, after, amount)
    alpha = torch.lerp(before[..., 3:4], after[..., 3:4], amount)
    rgb = torch.lerp(premultiply(*split_rgba(before)), premultiply(*split_rgba(after)), amount)
    return torch.cat([unpremultiply(rgb, alpha), alpha], dim=-1)


def ramp_up(count: int, reference: torch.Tensor) -> torch.Tensor:
    """Share of the incoming clip on each transition frame."""
    return ((torch.arange(count) + 1) / (count + 1)).view(-1, 1, 1, 1).to(reference)


def to_channels(waveform: torch.Tensor, channels: int) -> torch.Tensor:
    if waveform.shape[1] == 1:
        return waveform.expand(-1, channels, -1)
    return F.pad(waveform, (0, 0, 0, channels - waveform.shape[1]))


def join_audio(parts: list[dict], total: int, fps, transition: str, overlaps: list[int]) -> dict | None:
    """Audio of the clips at their place in the timeline, faded over the transitions."""
    sounds = [part for part in parts if part["audio"] is not None]
    if not sounds:
        return None
    rate = sounds[0]["audio"]["sample_rate"]
    channels = max(part["audio"]["waveform"].shape[1] for part in sounds)

    def sample(frame):
        return round(frame * rate / fps)

    out = torch.zeros(1, channels, sample(total))
    for i, part in enumerate(parts):
        if part["audio"] is None:
            continue
        begin, end = sample(part["start"]), sample(part["start"] + part["length"])
        waveform = fit_samples(resample_audio(part["audio"], rate)[:1], end - begin).to(out) * part["gain"]
        for overlap, side in ((overlaps[i - 1] if i else 0, "in"), (overlaps[i] if i < len(overlaps) else 0, "out")):
            faded = sample(overlap)
            if not faded:
                continue
            ramp = torch.linspace(0.0, 1.0, faded)
            # Two different sounds keep their loudness across a crossfade at equal power.
            ramp = torch.sin(ramp * torch.pi / 2) if transition == "crossfade" else ramp
            if side == "in":
                waveform[..., :faded] *= ramp
            else:
                waveform[..., -faded:] *= ramp.flip(0)
        out[..., begin:end] += to_channels(waveform, channels)
    return {"waveform": out, "sample_rate": rate}


def add_soundtrack(joined: dict | None, soundtrack: dict | None, mode: str, gain: float, total: int, fps) -> dict | None:
    if soundtrack is None:
        return joined
    rate = joined["sample_rate"] if joined is not None and mode == "mix" else soundtrack["sample_rate"]
    waveform = fit_samples(resample_audio(soundtrack, rate)[:1], round(total * rate / fps)) * gain
    if joined is not None and mode == "mix":
        channels = max(waveform.shape[1], joined["waveform"].shape[1])
        waveform = to_channels(waveform, channels) + to_channels(joined["waveform"], channels).to(waveform)
    return {"waveform": waveform, "sample_rate": rate}


class ImageOpsAppend(io.ComfyNode):

    @classmethod
    def define_schema(cls) -> io.Schema:
        return io.Schema(
            node_id="ImageOpsAppend",
            display_name="〽️ Image Ops Append",
            category=CATEGORY,
            essentials_category="Video Tools",
            has_intermediate_output=True,
            description="Edit clips on a timeline: trim, slip, split, reorder and repeat them, with transitions and their audio. Sizes, frame rates and sample rates are matched.",
            search_aliases=["append", "join", "concat", "concatenate", "clips", "sequence", "montage", "edit", "timeline", "crossfade", "transition"],
            inputs=[
                io.Autogrow.Input("clips", template=io.Autogrow.TemplateNames(
                    io.MultiType.Input("clip", types=[io.Image, io.Video], tooltip="IMAGE batch or VIDEO."), names=SLOTS, min=1)),
                io.Audio.Input("audio", optional=True, tooltip="Soundtrack for the whole edit."),
                io.Boolean.Input("bypass", default=False, tooltip="Return the first connected clip, whole."),
                io.String.Input("edit", default='{"version":2,"clips":[]}', multiline=False, tooltip="Written by the timeline. Without clips, each connected one plays once."),
                io.Combo.Input("size", options=["first", "largest"], default="first", tooltip="Frame size: that of the first clip of the timeline, or the largest width and height."),
                io.Combo.Input("fit", options=["contain", "cover", "stretch", "center"], default="contain", tooltip="Clips of another size: whole with margins, cropped to fill, stretched, or centered at their own size."),
                io.Combo.Input("margins", options=["color", "transparent"], default="color", tooltip="transparent returns RGBA."),
                io.Color.Input("margin_color", default="#000000"),
                io.Float.Input("fps", default=0.0, min=0.0, max=1000.0, step=0.001, tooltip="Frame rate of the edit; other clips are converted to it. 0 is the rate of the first VIDEO, or image_fps."),
                io.Combo.Input("transition", options=["cut", "crossfade", "fade_black"], default="cut", tooltip="At each cut. A crossfade overlaps the clips, so the edit gets shorter."),
                io.Int.Input("transition_frames", default=12, min=1, max=10000, step=1, tooltip="At most half of each clip."),
                io.Combo.Input("audio_mode", options=["replace", "mix"], default="replace", tooltip="The soundtrack replaces the audio of the clips, or plays over it."),
                io.Float.Input("audio_gain", default=1.0, min=0.0, max=4.0, step=0.05, tooltip="Volume of the soundtrack."),
                io.Float.Input("image_fps", default=24.0, min=1.0, max=1000.0, step=0.001, optional=True, tooltip="Frame rate of the IMAGE clips."),
                io.Int.Input("still_frames", default=1, min=1, max=100000, step=1, optional=True, tooltip="Length of a single IMAGE, in frames at image_fps."),
            ],
            outputs=[
                io.Image.Output("image", display_name="image"),
                io.Int.Output("frame_count", display_name="frame_count"),
                io.Int.Output("width", display_name="width"),
                io.Int.Output("height", display_name="height"),
                io.Video.Output("video", display_name="video", tooltip="Same frames as VIDEO, with the audio."),
                io.Float.Output("fps", display_name="fps"),
            ],
        )

    @classmethod
    def execute(cls, clips, bypass, edit, size, fit, margins, margin_color, fps, transition, transition_frames, audio_mode, audio_gain, image_fps=24.0, still_frames=1, audio=None) -> io.NodeOutput:
        sources = {slot: clips[slot] for slot in SLOTS if clips.get(slot) is not None}
        if not sources:
            raise ValueError(f"{LABEL} needs at least one connected image or video.")
        image_fps = scalar(image_fps)
        timings, stills = {slot: read_timing(media, slot, image_fps) for slot, media in sources.items()}, set()
        ui = {"imageops_clips": [{"slot": slot, "count": count, "fps": float(rate)} for slot, (count, rate) in timings.items()]}
        for slot, media in sources.items():
            count, rate = timings[slot]
            if torch.is_tensor(media) and count == 1:
                stills.add(slot)
                timings[slot] = (scalar(still_frames, int), rate)

        if scalar(bypass, bool):
            slot, media = next(iter(sources.items()))
            clip = load_clip(media, slot, image_fps)
            frames = to_intermediate(clip.frames)
            video = media if is_file(media) else clip_to_video(clip.with_frames(frames))
            return io.NodeOutput(frames, frames.shape[0], frames.shape[2], frames.shape[1], video, clip.fps, ui=ui)

        entries = read_edit(edit, list(sources))
        ranges = [trim_range(timings[entry["slot"]][0], int(entry.get("in", 0)), int(entry.get("out", -1)), label=f"{LABEL} ({entry['slot']})") for entry in entries]
        if scalar(fps) > 0:
            rate = frame_rate(scalar(fps))
        else:
            videos = [entry["slot"] for entry in entries if not torch.is_tensor(sources[entry["slot"]])]
            rate = timings[(videos or [entries[0]["slot"]])[0]][1]
        transition = scalar(transition, str)
        lengths = [len(conform_indices(last - first + 1, timings[entry["slot"]][1], rate)) for entry, (first, last) in zip(entries, ranges)]
        overlaps = join_overlaps(lengths, 0 if transition == "cut" else scalar(transition_frames, int))

        # Each source is read once, from its first to its last useful frame.
        loaded: dict[str, tuple[int, Clip]] = {}
        for slot in dict.fromkeys(entry["slot"] for entry in entries):
            used = [span for entry, span in zip(entries, ranges) if entry["slot"] == slot]
            first, last = min(span[0] for span in used), max(span[1] for span in used)
            if slot in stills:
                first = last = 0
            loaded[slot] = (first, load_range(sources[slot], first, last, slot, image_fps))
            check_interrupted()

        sizes = {slot: clip.frames.shape[1:3] for slot, (_, clip) in loaded.items()}
        height, width = sizes[entries[0]["slot"]]
        if scalar(size, str) == "largest":
            height, width = max(item[0] for item in sizes.values()), max(item[1] for item in sizes.values())
        fit, transparent = scalar(fit, str), scalar(margins, str) == "transparent"
        bars = fit in ("contain", "center") and any(item != (height, width) for item in sizes.values())
        channels = 4 if (bars and transparent) or any(clip.frames.shape[-1] == 4 for _, clip in loaded.values()) else 3
        total = sum(lengths) - (sum(overlaps) if transition == "crossfade" else 0)
        check_budget(total, height, width, channels, multiplier=1.0, label=LABEL, device=torch.device("cpu"))

        out = to_intermediate(torch.empty(0)).new_empty(total, height, width, channels)
        parts, position = [], 0
        for i, (entry, (first, last), length) in enumerate(zip(entries, ranges, lengths)):
            offset, clip = loaded[entry["slot"]]
            source_rate = timings[entry["slot"]][1]
            kept = clip.frames.shape[0]
            frames = clip.frames[[min(first - offset + index, kept - 1) for index in conform_indices(last - first + 1, source_rate, rate)]].to(out)
            if frames.shape[1:3] != (height, width):
                frames = fit_image(frames, width, height, fit)
                if fit in ("contain", "center") and not transparent:
                    inside = fit_image(torch.ones_like(clip.frames[:1, ..., :1]).expand(-1, -1, -1, 3), width, height, fit)[..., 3:4].to(out)
                    color = torch.tensor([*hex_to_rgb(scalar(margin_color, str)), 1.0]).to(out)
                    frames = torch.lerp(color.expand_as(frames), frames, (inside > 0.5).to(out))
            frames = ensure_rgba(frames) if channels == 4 else frames[..., :3]

            before = overlaps[i - 1] if i else 0
            after = overlaps[i] if i < len(overlaps) else 0
            if transition == "crossfade":
                position -= before
                frames[:before] = dissolve(out[position:position + before], frames[:before], ramp_up(before, out))
            elif transition == "fade_black":
                frames[:before, ..., :3] *= ramp_up(before, out)
                frames[length - after:, ..., :3] *= ramp_up(after, out).flip(0)
            out[position:position + length] = frames
            sound = None
            if clip.audio is not None:
                sound = follow_audio(clip.audio, list(range(first - offset, last - offset + 1)), source_rate)
            parts.append({"start": position, "length": length, "audio": sound, "gain": float(entry.get("gain", 1.0))})
            position += length
            check_interrupted()

        joined = join_audio(parts, total, rate, transition, overlaps)
        joined = add_soundtrack(joined, audio, scalar(audio_mode, str), scalar(audio_gain), total, rate)
        metadata = loaded[entries[0]["slot"]][1].metadata

        # Files of the same size and rate are joined without encoding the frames again.
        lossless = transition == "cut" and all(is_file(sources[entry["slot"]]) and timings[entry["slot"]][1] == rate and sizes[entry["slot"]] == (height, width) for entry in entries)
        files = [cut_file(sources[entry["slot"]], first, last) for entry, (first, last) in zip(entries, ranges)] if lossless else [None]
        video = VideoFromList(files, complete_audio=joined) if None not in files else clip_to_video(Clip(out, rate, joined, metadata, True))
        return io.NodeOutput(out, total, width, height, video, float(rate), ui=ui)
