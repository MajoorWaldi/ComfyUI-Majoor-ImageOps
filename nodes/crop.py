import torch
from comfy_api.latest import io

from ._effect import CATEGORY, clip_output, image_input, matte_input, process_chunks
from .core.geometry import ASPECT_RATIOS, crop_box
from .core.masks import output_mask, prepare_mask
from .core.media import load_clip
from .core.params import all_true, scalar
from .core.sampling import resize, resize_image


class ImageOpsCrop(io.ComfyNode):

    @classmethod
    def define_schema(cls) -> io.Schema:
        return io.Schema(
            node_id="ImageOpsCrop",
            display_name="〽️ Image Ops Crop",
            category=CATEGORY,
            essentials_category="Image Tools",
            description="Crop to a ratio and resize to a format. Crop Stitch puts the result back in place.",
            search_aliases=["crop", "resize", "reformat", "format", "recadrer", "taille"],
            inputs=[
                io.Boolean.Input("bypass", default=False),
                io.Combo.Input("aspect_ratio", options=list(ASPECT_RATIOS), default="1:1", tooltip="Shape of the crop. custom uses width and height."),
                io.Int.Input("width", default=1024, min=1, max=8192, step=1),
                io.Int.Input("height", default=1024, min=1, max=8192, step=1),
                io.Boolean.Input("sync_dimensions", default=True, label_on="Linked", label_off="Free", tooltip="Keeps width and height at the chosen ratio while editing."),
                io.Float.Input("crop_center_x", default=0.5, min=0.0, max=1.0, step=0.001, display_mode=io.NumberDisplay.slider, tooltip="Fraction of the source width."),
                io.Float.Input("crop_center_y", default=0.5, min=0.0, max=1.0, step=0.001, display_mode=io.NumberDisplay.slider, tooltip="Fraction of the source height."),
                io.Float.Input("crop_scale", default=1.0, min=0.05, max=1.0, step=0.001, display_mode=io.NumberDisplay.slider, tooltip="1 is the largest crop of this ratio."),
                image_input(),
                matte_input(),
            ],
            outputs=[
                io.Image.Output("image", display_name="image"),
                io.Mask.Output("mask", display_name="mask", tooltip="The connected mask, or the image alpha, cropped with the image."),
                io.Custom("IMAGEOPS_BBOX").Output("bbox", display_name="bbox", tooltip="Crop of every frame, for Crop Stitch."),
                io.BoundingBox.Output("bounding_box", display_name="bounding_box", tooltip="Crop of the first frame in source pixels, for core nodes."),
                io.Video.Output("video", display_name="video", tooltip="Same frames as VIDEO, with the source audio and frame rate."),
            ],
        )

    @classmethod
    def execute(cls, bypass, aspect_ratio, width, height, sync_dimensions, crop_center_x, crop_center_y, crop_scale, image=None, mask=None) -> io.NodeOutput:
        clip = load_clip(image)
        count, source_h, source_w = clip.frames.shape[:3]
        matte = output_mask(prepare_mask(mask, count, source_h, source_w), clip.frames)
        bypassed = all_true(bypass)
        out_w, out_h = (source_w, source_h) if bypassed else (scalar(width, int), scalar(height, int))

        frames = []
        for i in range(count):
            name, center_x, center_y, scale = ("custom", 0.5, 0.5, 1.0) if bypassed else (scalar(aspect_ratio, str, i), scalar(crop_center_x, index=i), scalar(crop_center_y, index=i), scalar(crop_scale, index=i))
            x, y, w, h = crop_box(source_w, source_h, ASPECT_RATIOS[name] or out_w / out_h, center_x, center_y, scale)
            frames.append({
                "frame": i, "x": x, "y": y, "width": w, "height": h, "source_width": source_w, "source_height": source_h,
                "target_width": out_w, "target_height": out_h, "aspect_ratio": name, "center_x": center_x, "center_y": center_y, "scale": scale,
            })
        bbox = {"type": "bbox", "coordinate_space": "source", "bbox": frames[0], "frames": frames}

        if not bypassed:
            def crop(source, indices, matte):
                images, mattes = [], []
                for position, i in enumerate(indices):
                    x, y, w, h = (frames[i][key] for key in ("x", "y", "width", "height"))
                    images.append(resize_image(source[position:position + 1, y:y + h, x:x + w], out_w, out_h))
                    mattes.append(resize(matte[position:position + 1, y:y + h, x:x + w, None], out_w, out_h, "bilinear")[..., 0])
                return torch.cat(images), torch.cat(mattes)

            out, matte = process_chunks(clip.frames, crop, 4.0 + 4.0 * out_w * out_h / (source_w * source_h), matte)
            clip = clip.with_frames(out)
        output = clip_output(clip, matte)
        out_image, out_mask, video = output.args
        bounding_box = {key: frames[0][key] for key in ("x", "y", "width", "height")}
        return io.NodeOutput(out_image, out_mask, bbox, bounding_box, video, ui={"imageops_crop_bbox": [bbox]})
