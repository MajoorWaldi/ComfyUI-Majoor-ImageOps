import type { ComfyNode, SourceRect } from "../../../types.js";
import { numAny } from "../../graph.js";
import { makeCanvas } from "../../renderer.js";
import { gaussianRaster, readRaster, writeRaster } from "../../shared/raster.js";
import { ensureState } from "../../shared/state.js";
import { proxyScale } from "../../source.js";
import { stitchBox, stitchMaskInCrop, stitchRunPicture } from "../../nodes/crop-stitch.js";
import { growMatte, parseHexColor } from "../color.js";
import { buildMaskAlphaCanvas, computeMaskBounds, markPreparedMaskCanvas } from "../masks.js";
import { cropRectCanvas, fitCanvas, resizeWithMode } from "./canvas-basics.js";

/** Place of a box of full-size pixels on the reduced picture. */
function onProxy(box: SourceRect, canvas: HTMLCanvasElement): SourceRect {
    const scale = proxyScale(canvas);
    const x = Math.min(canvas.width - 1, Math.round(box.x * scale));
    const y = Math.min(canvas.height - 1, Math.round(box.y * scale));
    return { x, y, width: Math.max(1, Math.min(canvas.width, Math.round((box.x + box.width) * scale)) - x), height: Math.max(1, Math.min(canvas.height, Math.round((box.y + box.height) * scale)) - y) };
}

/** Bounds of a mask of the whole original, the whole frame when it is empty. */
function maskBox(mask: HTMLCanvasElement | null, { width, height }: HTMLCanvasElement): SourceRect {
    return (mask && computeMaskBounds(buildMaskAlphaCanvas(mask, width, height))) ?? { x: 0, y: 0, width, height };
}

function placeMask(mask: HTMLCanvasElement, box: SourceRect, { width, height }: HTMLCanvasElement): HTMLCanvasElement {
    const placed = makeCanvas(width, height);
    placed.getContext("2d", { willReadFrequently: true })!.drawImage(buildMaskAlphaCanvas(mask, box.width, box.height), box.x, box.y);
    return markPreparedMaskCanvas(placed);
}

/** match_border in nodes/crop_stitch.py: shift `patch` so its border averages to the color of what it covers. */
function matchBorder(patch: HTMLCanvasElement, covered: ImageData, amount: number): HTMLCanvasElement {
    const { width, height } = covered;
    const output = makeCanvas(width, height);
    const octx = output.getContext("2d", { willReadFrequently: true })!;
    octx.drawImage(patch, 0, 0);
    const image = octx.getImageData(0, 0, width, height);
    const border = Math.max(1, Math.floor(Math.min(height, width) / 8));
    const shift = [0, 0, 0];
    let count = 0;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        if (x >= border && y >= border && x < width - border && y < height - border) continue;
        const index = (y * width + x) * 4;
        for (let c = 0; c < 3; c++) shift[c] += covered.data[index + c] - image.data[index + c];
        count++;
      }
    }
    for (let index = 0; index < image.data.length; index++) {
      if ((index & 3) < 3) image.data[index] += shift[index & 3] / count * amount;
    }
    octx.putImageData(image, 0, 0);
    return output;
}

/**
 * The result of nodes/crop_stitch.py. `box` is in full-size pixels, without it the bounds of the mask place the patch.
 * `maskInCrop` tells that the mask covers the crop and not the original. Without a crop, the original stays as it is.
 */
export function cropStitch(node: ComfyNode, original: HTMLCanvasElement, crop: HTMLCanvasElement | null, mask: HTMLCanvasElement | null, box: SourceRect | undefined, maskInCrop: boolean, frameIndex: number = 0): { image: HTMLCanvasElement; mask: HTMLCanvasElement; box: SourceRect } {
    const { width, height } = original;
    const pixels = proxyScale(original);
    const bbox = box ? onProxy(box, original) : maskBox(mask, original);
    const area = mask && maskInCrop ? placeMask(mask, bbox, original) : mask;
    let patch = crop ? fitCanvas(crop, bbox.width, bbox.height) : cropRectCanvas(original, bbox.x, bbox.y, bbox.width, bbox.height);
    const matching = numAny(node, ["edge_color_match"], 0, frameIndex);
    if (matching > 0) {
      const covered = original.getContext("2d", { willReadFrequently: true })!.getImageData(bbox.x, bbox.y, bbox.width, bbox.height);
      patch = matchBorder(patch, covered, matching);
    }

    const inside = (x: number, y: number) => x >= bbox.x && y >= bbox.y && x < bbox.x + bbox.width && y < bbox.y + bbox.height;
    const layer = makeCanvas(width, height);
    layer.getContext("2d", { willReadFrequently: true })!.drawImage(patch, bbox.x, bbox.y);
    const coverage = readRaster(layer).data;
    let matte = readRaster(area ? buildMaskAlphaCanvas(area, width, height) : layer);
    for (let index = 0; index < coverage.length; index += 4) {
      if (!inside((index / 4) % width, Math.floor(index / 4 / width))) matte.data[index + 3] = 0;
      else if (!area) matte.data[index + 3] = 1;
    }
    growMatte(matte, numAny(node, ["edge_grow"], 0, frameIndex) * pixels);
    const feather = Math.round(numAny(node, ["feather"], 0, frameIndex)) * pixels;
    if (feather > 0) {
      growMatte(matte, -feather);
      matte = gaussianRaster(matte, feather / 3);
    }
    for (let index = 0; index < coverage.length; index += 4) matte.data.fill(matte.data[index + 3] * coverage[index + 3], index, index + 4);

    const coverageMask = markPreparedMaskCanvas(writeRaster(matte));
    const straight = readRaster(layer, { premultiply: false });
    for (let index = 3; index < coverage.length; index += 4) straight.data[index] = matte.data[index];
    return { image: compositeOver(original, writeRaster(straight, { premultiplied: false })), mask: coverageMask, box: box ?? { x: Math.round(bbox.x / pixels), y: Math.round(bbox.y / pixels), width: Math.round(bbox.width / pixels), height: Math.round(bbox.height / pixels) } };
}

/** Stitch the live edited crop, or the one of the last run when a sampler or another node without a live preview made it. */
export async function renderCropStitch(node: ComfyNode, inputs: HTMLCanvasElement[], frame: number, outputSlot: number, isLive: (inputIndex: number) => boolean = () => true): Promise<HTMLCanvasElement> {
    const [original] = inputs;
    const connected = ["original", "crop", "crop_mask"].map((name) => (node.inputs ?? []).findIndex((input) => input.name === name && input.link != null)).filter((index) => index >= 0);
    const at = (name: string) => connected.findIndex((index) => node.inputs![index].name === name);
    const picture = async (name: "crop" | "crop_mask") => {
      const position = at(name);
      if (position < 0) return null;
      return isLive(connected[position]) ? inputs[position] : await stitchRunPicture(node, name === "crop" ? "crop" : "mask", frame);
    };
    const live = at("crop") >= 0 && isLive(connected[at("crop")]);
    const crop = await picture("crop");
    const scale = proxyScale(original);
    const [width, height] = [Math.round(original.width / scale), Math.round(original.height / scale)];
    const box = stitchBox(node, width, height, frame, !live);
    const now = stitchBox(node, width, height, frame, false);
    const result = box === null
      ? { image: original, mask: makeCanvas(original.width, original.height), box: null }
      : cropStitch(node, original, crop, await picture("crop_mask"), box, stitchMaskInCrop(node, frame), frame);
    ensureState(node).stitch = {
      original,
      crop: crop ?? original,
      mask: result.mask,
      box: result.box,
      source: live ? "live" : crop ? "run" : "missing",
      moved: !!box && !!now && (["x", "y", "width", "height"] as const).some((key) => box[key] !== now[key]),
    };
    return outputSlot === 1 ? result.mask : result.image;
}

function compositeOver(base: HTMLCanvasElement, layer: HTMLCanvasElement): HTMLCanvasElement {
    const output = makeCanvas(base.width, base.height);
    const octx = output.getContext("2d", { willReadFrequently: true })!;
    octx.drawImage(base, 0, 0);
    octx.drawImage(layer, 0, 0);
    return output;
}

export function stitchCanvases(a: HTMLCanvasElement, b: HTMLCanvasElement, direction: string, spacingWidth: number, spacingColor: string, matchSize: boolean): HTMLCanvasElement {
    const normalizedDirection = String(direction || "right").toLowerCase();
    const spacing = Math.max(0, Math.round(spacingWidth));
    const second = matchSize
            ? resizeWithMode(b, normalizedDirection === "up" || normalizedDirection === "down" ? a.width : b.width, normalizedDirection === "right" || normalizedDirection === "left" ? a.height : b.height, "bicubic", "stretch")
            : b;
    const horizontal = normalizedDirection === "right" || normalizedDirection === "left";
    const width = horizontal ? a.width + second.width + spacing : Math.max(a.width, second.width);
    const height = horizontal ? Math.max(a.height, second.height) : a.height + second.height + spacing;
    const output = makeCanvas(width, height);
    const octx = output.getContext("2d", { willReadFrequently: true })!;
    octx.fillStyle = parseHexColor(spacingColor);
    octx.fillRect(0, 0, width, height);
    if (normalizedDirection === "left") {
    octx.drawImage(second, 0, 0);
    octx.drawImage(a, second.width + spacing, 0);
    } else if (normalizedDirection === "up") {
    octx.drawImage(second, 0, 0);
    octx.drawImage(a, 0, second.height + spacing);
    } else if (normalizedDirection === "down") {
    octx.drawImage(a, 0, 0);
    octx.drawImage(second, 0, a.height + spacing);
    } else {
    octx.drawImage(a, 0, 0);
    octx.drawImage(second, a.width + spacing, 0);
    }

    return output;
}
