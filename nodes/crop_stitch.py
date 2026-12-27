import torch
from comfy_api.latest import io

from ._effect import CATEGORY, clip_output, media_outputs, process_chunks
from .core.alpha import alpha_mask
from .core.batch import match_batch
from .core.compose import composite
from .core.masks import prepare_mask
from .core.matte import feather as feather_matte, grow
from .core.media import load_clip
from .core.params import all_true, scalar
from .core.run_pictures import save_pictures
from .core.sampling import resize, resize_image

PREVIEW_SIZE = 512


def fit_box(box: dict, source_w: int, source_h: int) -> tuple[int, int, int, int]:
    """x, y, width, height rounded and kept inside the source. A box taken on another size of the picture is scaled."""
    sx, sy = source_w / box.get("source_width", source_w), source_h / box.get("source_height", source_h)
    w, h = max(1, min(source_w, round(box["width"] * sx))), max(1, min(source_h, round(box["height"] * sy)))
    return max(0, min(source_w - w, round(box["x"] * sx))), max(0, min(source_h - h, round(box["y"] * sy))), w, h


def mask_box(mask: torch.Tensor) -> tuple[int, int, int, int]:
    """Bounds of the visible part of an [H,W] mask, the whole frame when it is empty."""
    ys, xs = torch.where(mask > 0.001)
    if xs.numel() == 0:
        return 0, 0, mask.shape[1], mask.shape[0]
    x, y = int(xs.min()), int(ys.min())
    return x, y, int(xs.max()) + 1 - x, int(ys.max()) + 1 - y


def match_border(patch: torch.Tensor, original: torch.Tensor, strength: float) -> torch.Tensor:
    """Shift the RGB of a patch so its border averages to the color of what it covers."""
    height, width = patch.shape[1:3]
    border = max(1, min(height, width) // 8)
    ring = torch.ones((height, width, 1), device=patch.device, dtype=patch.dtype)
    ring[border:height - border, border:width - border] = 0.0
    shift = ((original[..., :3] - patch[..., :3]) * ring).sum(dim=(1, 2), keepdim=True) / ring.sum()
    return torch.cat([patch[..., :3] + shift * strength, patch[..., 3:]], dim=-1)


class ImageOpsCropStitch(io.ComfyNode):

    @classmethod
    def define_schema(cls) -> io.Schema:
        return io.Schema(
            node_id="ImageOpsCropStitch",
            display_name="〽️ Image Ops Crop Stitch",
            category=CATEGORY,
            essentials_category="Image Tools",
            description="Put an edited crop back in the original, at the place given by the bbox or the mask.",
            search_aliases=["crop stitch", "stitch", "restitch", "reassemble", "recoller", "paste crop"],
            inputs=[
                io.MultiType.Input("original", types=[io.Image, io.Video], display_name="Original", tooltip="Image or video before the crop."),
                io.MultiType.Input("crop", types=[io.Image, io.Video], display_name="Edited Crop", tooltip="Edited crop to put back."),
                io.Boolean.Input("bypass", default=False),
                io.Int.Input("feather", default=0, min=0, max=128, step=1, display_mode=io.NumberDisplay.slider, tooltip="Fades the patch toward the inside, in pixels. Edges on the image border stay full."),
                io.Int.Input("edge_grow", default=0, min=-64, max=64, step=1, display_mode=io.NumberDisplay.slider, tooltip="Grows or shrinks the patch before the feather, inside the crop."),
                io.Float.Input("edge_color_match", default=0.0, min=0.0, max=1.0, step=0.01, display_mode=io.NumberDisplay.slider, tooltip="Shifts the color of the patch so its border matches the original."),
                io.Mask.Input("crop_mask", optional=True, display_name="Crop Mask", tooltip="What the patch may cover. mask_space tells which picture it was made for."),
                io.Custom("IMAGEOPS_BBOX").Input("crop_bbox", optional=True, display_name="Crop Bbox", tooltip="bbox of ImageOps Crop. Without it, the bounds of Crop Mask are used."),
                io.BoundingBox.Input("bounding_box", optional=True, socketless=False, force_input=True, display_name="Bounding Box", tooltip="Core BOUNDING_BOX in original pixels, used when Crop Bbox is not connected."),
                io.Combo.Input("mask_space", options=["crop", "original"], default="crop", optional=True, tooltip="crop: Crop Mask covers the crop, like the mask output of Crop. original: it covers the whole original. Without a box, it always covers the original and its bounds place the patch."),
            ],
            outputs=media_outputs(),
        )

    @classmethod
    def execute(cls, original, crop, bypass, feather, edge_grow, edge_color_match, crop_mask=None, crop_bbox=None, bounding_box=None, mask_space="crop") -> io.NodeOutput:
        clip = load_clip(original, "original")
        if all_true(bypass):
            return clip_output(clip, alpha_mask(clip.frames))
        crops = load_clip(crop, "crop").frames
        frames, patches = match_batch(clip.frames, crops, policy="hold_last")
        count, height, width = frames.shape[:3]
        boxes = crop_bbox["frames"] if crop_bbox else [bounding_box] if bounding_box else None
        in_crop = bool(boxes) and scalar(mask_space, str) == "crop"
        area = prepare_mask(crop_mask, count, *(patches.shape[1:3] if in_crop else (height, width)))
        placed = []
        softness, growth, matching = scalar(feather, int), scalar(edge_grow, int), scalar(edge_color_match)

        def stitch(source, indices, area):
            out, mattes = [], []
            for position, i in enumerate(indices):
                frame = source[position:position + 1]
                region = None if area is None else area[position:position + 1]
                if boxes:
                    x, y, w, h = fit_box(boxes[min(i, len(boxes) - 1)], width, height)
                else:
                    x, y, w, h = (0, 0, width, height) if region is None else mask_box(region[0])
                placed.append([x, y, w, h])
                patch = resize_image(patches[i:i + 1].to(frame), w, h)
                covered = frame[:, y:y + h, x:x + w]
                if matching > 0.0:
                    patch = match_border(patch, covered, matching)
                inside = torch.zeros((1, height, width), device=frame.device, dtype=frame.dtype)
                inside[:, y:y + h, x:x + w] = 1.0
                if region is not None and in_crop:
                    fitted, region = resize(region[..., None], w, h, "bilinear")[..., 0], torch.zeros_like(inside)
                    region[:, y:y + h, x:x + w] = fitted
                matte = grow(inside if region is None else region * inside, growth)
                if softness > 0:
                    matte = feather_matte(grow(matte, -softness), softness)
                matte = matte * inside
                matte[:, y:y + h, x:x + w] *= alpha_mask(patch)
                layer = torch.cat([patch[..., :3], matte[:, y:y + h, x:x + w, None]], dim=-1)
                result = frame.clone()
                result[:, y:y + h, x:x + w] = composite(covered, layer, "over")
                out.append(result)
                mattes.append(matte)
            return torch.cat(out), torch.cat(mattes)

        out, matte = process_chunks(frames, stitch, 8.0, area)
        # The live preview cannot compute what a sampler or a segmentation gives: it stitches these pictures.
        seen = {"crop": save_pictures(crops, "stitch", PREVIEW_SIZE), "mask": None if area is None else save_pictures(area[..., None].expand(-1, -1, -1, 3), "stitch", PREVIEW_SIZE), "boxes": placed}
        return clip_output(clip.with_frames(out), matte, ui={"imageops_stitch": [seen]})
