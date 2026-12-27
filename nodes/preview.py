import math
import os

import folder_paths
import torch
from comfy_api.latest import io, ui

from ._effect import CATEGORY, image_input
from .core.alpha import alpha_mask
from .core.batch import cycle_to_length
from .core.color import linear_to_srgb, luma, srgb_to_linear
from .core.masks import prepare_mask
from .core.media import Clip, load_clip
from .core.memory import to_intermediate
from .core.params import scalar
from .core.run_pictures import save_pictures
from .core.sampling import resize, resize_image
from .core.video_io import clip_to_video

VIEWS = ["a", "b", "wipe", "side_by_side", "difference"]
CHANNELS = ["rgb", "red", "green", "blue", "luma", "mask", "mask_overlay"]
FORMATS = ["images", "contact_sheet", "animated_webp", "animated_gif"]
MAX_STILLS = 16
MAX_ANIMATED_FRAMES = 240
SHEET_FRAMES = 16
SHEET_HEIGHT = 256
SHEET_GAP = 8
STILL_SIZE = 2048
CLIP_SIZE = 768


def mask_picture(mask: torch.Tensor) -> torch.Tensor:
    return mask.unsqueeze(-1).expand(-1, -1, -1, 3)


def pick_channels(frames: torch.Tensor, mask: torch.Tensor, channels: str) -> torch.Tensor:
    if channels == "rgb":
        return frames
    if channels == "mask":
        return mask_picture(mask)
    if channels == "mask_overlay":
        cover = mask.unsqueeze(-1) * 0.5
        return frames[..., :3] * (1.0 - cover) + cover * frames.new_tensor([1.0, 0.0, 0.0])
    if channels == "luma":
        return luma(frames).expand(-1, -1, -1, 3)
    return frames[..., CHANNELS.index(channels) - 1, None].expand(-1, -1, -1, 3)


def compare(a: torch.Tensor, b: torch.Tensor, view: str, wipe_position: float) -> torch.Tensor:
    if view == "difference":
        return (a - b).abs()
    if view == "side_by_side":
        return torch.cat([a, b], dim=2)
    split = round(wipe_position * a.shape[2])
    return torch.cat([a[:, :, :split], b[:, :, split:]], dim=2)


def grade_view(image: torch.Tensor, exposure: float, gamma: float) -> torch.Tensor:
    rgb = image[..., :3]
    if exposure != 0.0:
        rgb = linear_to_srgb(srgb_to_linear(rgb) * 2.0 ** exposure)
    if gamma != 1.0:
        rgb = rgb.clamp(min=0.0).pow(1.0 / gamma)
    return torch.cat([rgb, image[..., 3:]], dim=-1)


def render_view(a: torch.Tensor, mask: torch.Tensor, b: torch.Tensor | None, view: str, channels: str, wipe_position: float, exposure: float, gamma: float) -> torch.Tensor:
    """What the viewer shows. Same steps as src/preview/ops/viewer.ts."""
    shown = pick_channels(a, mask, channels)
    if b is not None and view != "a":
        height, width = a.shape[1:3]
        if view == "side_by_side":
            width = max(1, round(b.shape[2] * height / b.shape[1]))
        if view != "b":
            b = resize_image(b, width, height)
        other = pick_channels(b, alpha_mask(b), channels)
        shown = other if view == "b" else compare(shown[..., :3], other[..., :3], view, wipe_position)
    return grade_view(shown, exposure, gamma)


def contact_sheet(frames: torch.Tensor) -> torch.Tensor:
    width = max(1, round(frames.shape[2] * SHEET_HEIGHT / frames.shape[1]))
    cells = resize(frames[..., :3], width, SHEET_HEIGHT, "bilinear")
    count = cells.shape[0]
    columns = math.ceil(math.sqrt(count))
    rows = math.ceil(count / columns)
    sheet = cells.new_zeros(1, rows * (SHEET_HEIGHT + SHEET_GAP) - SHEET_GAP, columns * (width + SHEET_GAP) - SHEET_GAP, 3)
    for i, cell in enumerate(cells):
        y, x = i // columns * (SHEET_HEIGHT + SHEET_GAP), i % columns * (width + SHEET_GAP)
        sheet[0, y:y + SHEET_HEIGHT, x:x + width] = cell
    return sheet


def frames_to_save(count: int, format: str) -> list[int]:
    if format == "contact_sheet":
        kept = min(count, SHEET_FRAMES)
        return [i * count // kept for i in range(kept)]
    return list(range(min(count, MAX_STILLS if format == "images" else MAX_ANIMATED_FRAMES)))


def save_gif(images: torch.Tensor, prefix: str, fps: float) -> ui.SavedResult:
    folder, name, counter, subfolder, _ = folder_paths.get_save_image_path(prefix, folder_paths.get_temp_directory())
    frames = [ui.ImageSaveHelper._convert_tensor_to_pil(image[..., :3]) for image in images]
    file = f"{name}_{counter:05}_.gif"
    frames[0].save(os.path.join(folder, file), save_all=True, append_images=frames[1:], duration=round(1000.0 / fps), loop=0)
    return ui.SavedResult(file, subfolder, io.FolderType.temp)


class ImageOpsPreview(io.ComfyNode):

    @classmethod
    def define_schema(cls) -> io.Schema:
        return io.Schema(
            node_id="ImageOpsPreview",
            display_name="〽️ Image Ops Preview",
            category=CATEGORY,
            essentials_category="Image Tools",
            is_output_node=True,
            description="Viewer with A/B compare, channels, exposure and scopes. The image, mask and video go through unchanged.",
            search_aliases=["preview", "viewer", "view", "monitor", "scope", "histogram", "waveform", "compare", "a/b", "wipe", "difference", "contact sheet"],
            inputs=[
                io.Combo.Input("view", options=VIEWS, default="a", tooltip="a: Images/Video. b: Images/Video B, or the last run when B is not connected. wipe: drag on the picture to move the split."),
                io.Float.Input("wipe_position", default=0.5, min=0.0, max=1.0, step=0.001, display_mode=io.NumberDisplay.slider),
                io.Combo.Input("channels", options=CHANNELS, default="rgb", tooltip="mask: the connected mask, else the alpha of the picture. mask_overlay: the same in red over the picture."),
                io.Float.Input("exposure", default=0.0, min=-10.0, max=10.0, step=0.1, display_mode=io.NumberDisplay.slider, tooltip="In stops, for the viewer only. Raise it to see a faint difference."),
                io.Float.Input("gamma", default=1.0, min=0.1, max=5.0, step=0.01, display_mode=io.NumberDisplay.slider, tooltip="For the viewer only."),
                io.Combo.Input("format", options=FORMATS, default="images", tooltip=f"What a run saves. images: first {MAX_STILLS} frames. contact_sheet: {SHEET_FRAMES} frames spread over the clip. animated: up to {MAX_ANIMATED_FRAMES} frames."),
                io.Boolean.Input("save_view", default=False, tooltip="Save what the viewer shows. Off, a run saves the plain picture, and changing the view does not run the next nodes again."),
                image_input(),
                io.MultiType.Input("image_b", types=[io.Image, io.Video], display_name="Images/Video B", optional=True, tooltip="Picture to compare with.", extra_dict={"forceInput": True}),
                io.Mask.Input("mask", optional=True),
            ],
            outputs=[
                io.Image.Output("image", display_name="image"),
                io.Mask.Output("mask", display_name="mask"),
                io.Video.Output("video", display_name="video"),
            ],
            hidden=[io.Hidden.prompt, io.Hidden.extra_pnginfo],
        )

    @classmethod
    def execute(cls, view, wipe_position, channels, exposure, gamma, format, save_view, image=None, image_b=None, mask=None) -> io.NodeOutput:
        if image is None and mask is None:
            blank = Clip(torch.zeros(1, 1, 1, 3))
            return io.NodeOutput(blank.frames, blank.frames[..., 0], clip_to_video(blank), ui={"images": []})
        if mask is not None:
            mask = mask.unsqueeze(0) if mask.ndim == 2 else mask
            mask = prepare_mask(mask, *mask.shape)
        clip = Clip(mask_picture(mask)) if image is None else load_clip(image)
        clip_b = None if image_b is None else load_clip(image_b, "image_b")
        out_mask = alpha_mask(clip.frames) if mask is None else mask
        count, height, width = clip.frames.shape[:3]

        def copies(frames):
            return save_pictures(frames, "view", STILL_SIZE if frames.shape[0] <= MAX_STILLS else CLIP_SIZE, cls)

        run = {"fps": clip.fps, "width": width, "height": height, "a": copies(clip.frames), "b": clip_b and copies(clip_b.frames), "mask": None if mask is None else copies(mask_picture(mask))}

        if format == "images" and not save_view and count <= MAX_STILLS and max(width, height) <= STILL_SIZE:
            saved = run["a"]["files"]
        else:
            kept = frames_to_save(count, format)
            shown = clip.frames[kept]
            if save_view:
                other = None if clip_b is None else cycle_to_length(clip_b.frames, count)[kept].to(shown)
                matte = prepare_mask(out_mask, count, height, width)[kept].to(shown)
                shown = render_view(shown, matte, other, view, channels, scalar(wipe_position), scalar(exposure), scalar(gamma))
            prefix = f"imageops_preview_{os.urandom(4).hex()}"
            if format == "animated_webp":
                saved = [ui.ImageSaveHelper.save_animated_webp(shown, prefix, io.FolderType.temp, cls, clip.fps, lossless=False, quality=80, method=4)]
            elif format == "animated_gif":
                saved = [save_gif(shown, prefix, clip.fps)]
            else:
                saved = ui.ImageSaveHelper.save_images(contact_sheet(shown) if format == "contact_sheet" else shown, prefix, io.FolderType.temp, cls, compress_level=1)
        frames = to_intermediate(clip.frames)
        return io.NodeOutput(frames, to_intermediate(out_mask), clip_to_video(clip.with_frames(frames)), ui={"images": saved, "imageops_view": [run]})
