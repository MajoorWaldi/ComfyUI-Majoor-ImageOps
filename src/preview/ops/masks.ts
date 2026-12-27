import type { ComfyNode } from "../../types.js";
import { boolAny, inputConnected, numAny, strAny } from "../graph.js";
import { makeCanvas } from "../renderer.js";
import { gaussianRaster, luma, readRaster, writeRaster } from "../shared/raster.js";
import { proxyScale } from "../source.js";
import { merge, renderCompPreview, resolveCompPreviewInputs } from "./blend.js";
import { clamp01, renderChannelCanvas, renderKeyerCanvases } from "./color.js";
import { cameraShake, cornerPin, crop, distort, fitCanvas, renderPadOutCanvases, spherize, transform } from "./geometry.js";
import { renderConstantCanvas, renderNoiseCanvas, renderRampCanvas } from "./procedural.js";

export function channelApply(ctx: CanvasRenderingContext2D, W: number, node: ComfyNode, inputs: HTMLCanvasElement[]): HTMLCanvasElement {
    const base = fitCanvas(inputs[0] ?? ctx.canvas, (inputs[0] ?? ctx.canvas).width || 1, (inputs[0] ?? ctx.canvas).height || 1);
    const mask = inputs[1] ? fitCanvas(inputs[1], base.width, base.height) : null;
    if (!mask) return base;

    const bctx = base.getContext("2d", { willReadFrequently: true })!;
    const image = bctx.getImageData(0, 0, base.width, base.height);
    const data = image.data;
    const matte = mask.getContext("2d", { willReadFrequently: true })!.getImageData(0, 0, base.width, base.height).data;
    const channel = strAny(node, ["channel"], "A").toLowerCase();
    const channelIndex = channel === "g" || channel === "green" ? 1 : channel === "b" || channel === "blue" ? 2 : channel === "a" || channel === "alpha" ? 3 : 0;

    for (let i = 0; i < data.length; i += 4) {
      const value = Math.round(clamp01((matte[i] / 255) * (matte[i + 3] / 255)) * 255);
      data[i + channelIndex] = value;
    }
    bctx.putImageData(image, 0, 0);
    return base;
  }

/** Mask of a node: the connected mask, or the alpha of the image. */
function outputMatte(node: ComfyNode, image: HTMLCanvasElement, rawMask: HTMLCanvasElement | null, frameIndex: number): HTMLCanvasElement {
    const connected = resolvePreviewMaskCanvas(node, image, rawMask, frameIndex);
    if (connected) return connected;
    const alpha = alphaMaskCanvas(image);
    return boolAny(node, ["invert_mask"], false, frameIndex) ? invertMaskCanvas(alpha) : alpha;
}

export function imageOpsMask(ctx: CanvasRenderingContext2D, W: number, node: ComfyNode, cls: string, inputs: HTMLCanvasElement[] = [], frameIndex: number = 0): HTMLCanvasElement | null {
    const source = inputs[0] ?? ctx.canvas;
    const rawMask = inputConnected(node, "mask") && inputs.length > 1 ? inputs[inputs.length - 1] : null;
    const matte = () => outputMatte(node, source, rawMask, frameIndex);

    switch (cls) {
      case "ImageOpsMaskConvert":
        return boolAny(node, ["reverse"], false, frameIndex) ? imageToMaskPreviewCanvas(source, node, frameIndex) : buildMaskAlphaCanvas(source, source.width, source.height);
      case "ImageOpsNoise":
        return renderNoiseCanvas(node, true, frameIndex, W);
      case "ImageOpsConstant":
        return renderConstantCanvas(node, true, W);
      case "ImageOpsRamp":
        return renderRampCanvas(node, true, W);
      case "ImageOpsPadOut":
        return renderPadOutCanvases(node, source, frameIndex, true, W).mask;
    }

    if (boolAny(node, ["bypass"], false, frameIndex)) {
      return ["ImageOpsKeyer", "ImageOpsChannel", "ImageOpsCropStitch"].includes(cls) ? alphaMaskCanvas(source) : matte();
    }
    switch (cls) {
      case "ImageOpsTransform":
        return transform(ctx, W, node, [matte()], frameIndex, true);
      case "ImageOpsCameraShake":
        return cameraShake(ctx, W, node, [matte()], frameIndex, true);
      case "ImageOpsCornerPin":
        return cornerPin(ctx, W, node, [matte()], frameIndex, true);
      case "ImageOpsSpherize":
        return spherize(ctx, W, node, [matte()], frameIndex);
      case "ImageOpsDistort":
        return distort(ctx, W, node, inputs, frameIndex, true);
      case "ImageOpsCrop":
        return crop(ctx, W, node, [matte()], frameIndex);
      case "ImageOpsChannel":
        return renderChannelCanvas(node, source, rawMask, frameIndex, true);
      case "ImageOpsKeyer":
        return renderKeyerCanvases(node, source, rawMask, frameIndex).mask;
      case "ImageOpsMerge":
        return rawMask ? matte() : outputMatte(node, merge(ctx, W, node, inputs, frameIndex), null, frameIndex);
      case "ImageOpsComp": {
        const { coverage } = renderCompPreview(node, resolveCompPreviewInputs(node, inputs));
        const mask = alphaMaskCanvas(coverage);
        return boolAny(node, ["invert_mask"], false, frameIndex) ? invertMaskCanvas(mask) : mask;
      }
    }
    return matte();
}

export const maskOps = { imageOpsMask, channelApply };

export function prepareMaskCanvasInPlace(canvas: HTMLCanvasElement): HTMLCanvasElement {
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return canvas;
    const width = canvas.width || 1;
    const height = canvas.height || 1;
    const image = ctx.getImageData(0, 0, width, height);
    const data = image.data;
    for (let index = 0; index < data.length; index += 4) {
    const alpha = data[index + 3] / 255;
    const level = luma(data[index] / 255, data[index + 1] / 255, data[index + 2] / 255);
    const matte = Math.round(clamp01(level * alpha) * 255);
    const rgb = matte > 0 ? 255 : 0;
    data[index] = rgb;
    data[index + 1] = rgb;
    data[index + 2] = rgb;
    data[index + 3] = matte;
    }

    ctx.putImageData(image, 0, 0);
    preparedMaskCache.delete(canvas);
    return canvas;
}

export function markPreparedMaskCanvas(canvas: HTMLCanvasElement): HTMLCanvasElement {
    prepareMaskCanvasInPlace(canvas);
    (canvas as MaskCanvas).__imageopsPreparedMask = true;
    return canvas;
}

export function isPreparedMaskCanvas(canvas: HTMLCanvasElement | null | undefined): canvas is MaskCanvas {
    return !!canvas && (canvas as MaskCanvas).__imageopsPreparedMask === true;
}

export function computeMaskBounds(maskCanvas: HTMLCanvasElement): { x: number; y: number; width: number; height: number } | null {
    const ctx = maskCanvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return null;
    const image = ctx.getImageData(0, 0, maskCanvas.width || 1, maskCanvas.height || 1);
    const data = image.data;
    let minX = maskCanvas.width;
    let minY = maskCanvas.height;
    let maxX = -1;
    let maxY = -1;
    for (let y = 0; y < maskCanvas.height; y++) {
    for (let x = 0; x < maskCanvas.width; x++) {
      const offset = (y * maskCanvas.width + x) * 4;
      const alpha = data[offset + 3] / 255;
      const level = luma(data[offset] / 255, data[offset + 1] / 255, data[offset + 2] / 255);
      if (alpha * level <= 0.001) continue;
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
    }
    }

    if (maxX < minX || maxY < minY) return null;
    return { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 };
}

export function buildMaskAlphaCanvas(maskCanvas: HTMLCanvasElement, width: number, height: number): HTMLCanvasElement {
    if (isPreparedMaskCanvas(maskCanvas) && (maskCanvas.width || 1) === width && (maskCanvas.height || 1) === height) {
    return maskCanvas;
    }

    const cacheKey = `${Math.max(1, width)}x${Math.max(1, height)}`;
    const cachedPrepared = preparedMaskCache.get(maskCanvas)?.get(cacheKey);
    if (cachedPrepared) return cachedPrepared;
    const output = makeCanvas(width, height);
    const octx = output.getContext("2d", { willReadFrequently: true })!;
    octx.clearRect(0, 0, width, height);
    octx.imageSmoothingEnabled = true;
    octx.imageSmoothingQuality = "high";
    octx.drawImage(maskCanvas, 0, 0, width, height);
    const image = octx.getImageData(0, 0, width, height);
    const data = image.data;
    for (let index = 0; index < data.length; index += 4) {
    const alpha = data[index + 3] / 255;
    const level = luma(data[index] / 255, data[index + 1] / 255, data[index + 2] / 255);
    const matte = Math.round(clamp01(level * alpha) * 255);
    data[index] = 255;
    data[index + 1] = 255;
    data[index + 2] = 255;
    data[index + 3] = matte;
    }

    octx.putImageData(image, 0, 0);
    const prepared = markPreparedMaskCanvas(output);
    const cache = preparedMaskCache.get(maskCanvas) ?? new Map<string, HTMLCanvasElement>();
    cache.set(cacheKey, prepared);
    preparedMaskCache.set(maskCanvas, cache);
    return prepared;
}

export function alphaMaskCanvas(source: HTMLCanvasElement): HTMLCanvasElement {
    const output = makeCanvas(source.width || 1, source.height || 1);
    const octx = output.getContext("2d", { willReadFrequently: true })!;
    octx.clearRect(0, 0, output.width, output.height);
    octx.drawImage(source, 0, 0, output.width, output.height);
    const image = octx.getImageData(0, 0, output.width, output.height);
    const data = image.data;
    for (let index = 0; index < data.length; index += 4) {
    const matte = data[index + 3];
    const rgb = matte > 0 ? 255 : 0;
    data[index] = rgb;
    data[index + 1] = rgb;
    data[index + 2] = rgb;
    data[index + 3] = matte;
    }

    octx.putImageData(image, 0, 0);
    return markPreparedMaskCanvas(output);
}

export function maskConvertSourceValue(data: Uint8ClampedArray, index: number, sourceMode: string, useAlpha: boolean): number {
    const normalized = String(sourceMode || "auto").toLowerCase().replace(/[-\s]+/g, "_");
    const r = data[index] / 255;
    const g = data[index + 1] / 255;
    const b = data[index + 2] / 255;
    const a = data[index + 3] / 255;
    if (normalized === "auto" && useAlpha) return a;
    if (normalized === "alpha") return a;
    if (normalized === "red" || normalized === "r") return r;
    if (normalized === "green" || normalized === "g") return g;
    if (normalized === "blue" || normalized === "b") return b;
    if (normalized === "max_rgb" || normalized === "max" || normalized === "value" || normalized === "v") return Math.max(r, g, b);
    if (normalized === "saturation" || normalized === "sat" || normalized === "chroma") {
    const hi = Math.max(r, g, b);
    const lo = Math.min(r, g, b);
    return hi > 1e-6 ? (hi - lo) / hi : 0;
    }

    return luma(r, g, b);
}

export function applyMaskConvertLevels(value: number, blackPoint: number, whitePoint: number): number {
    const black = clamp01(blackPoint);
    const white = Math.max(black + 1e-6, clamp01(whitePoint));
    return clamp01((value - black) / (white - black));
}

export function imageToMaskPreviewCanvas(source: HTMLCanvasElement, node: ComfyNode, frameIndex: number = 0): HTMLCanvasElement {
    const pixels = source.getContext("2d", { willReadFrequently: true })!.getImageData(0, 0, source.width || 1, source.height || 1).data;
    let transparent = false;
    for (let index = 3; index < pixels.length && !transparent; index += 4) transparent = pixels[index] < 255;
    const name = strAny(node, ["mask_source", "source", "channel"], "auto", frameIndex);
    let matte = readRaster(source);
    for (let index = 0; index < pixels.length; index += 4) matte.data[index + 3] = maskConvertSourceValue(pixels, index, name, transparent);
    const radius = numAny(node, ["antialias_radius", "mask_antialias", "antialias"], 0, frameIndex);
    if (radius > 0) matte = gaussianRaster(matte, Math.max(0.2, radius / 2) * proxyScale(source));
    const black = numAny(node, ["black_point", "black"], 0, frameIndex);
    const white = numAny(node, ["white_point", "white"], 1, frameIndex);
    for (let index = 0; index < pixels.length; index += 4) {
      const value = applyMaskConvertLevels(matte.data[index + 3], black, white);
      matte.data.fill(value, index, index + 4);
    }
    return markPreparedMaskCanvas(writeRaster(matte));
}

export function resolvePreviewMaskCanvas(node: ComfyNode, source: HTMLCanvasElement, rawMask: HTMLCanvasElement | null, frameIndex: number = 0): HTMLCanvasElement | null {
    if (!rawMask) return null;
    const matte = buildMaskAlphaCanvas(rawMask, source.width || 1, source.height || 1);
    return boolAny(node, ["invert_mask"], false, frameIndex) ? invertMaskCanvas(matte) : matte;
}

/** Dissolve from `base` to `processed` by the mask, on premultiplied color. */
export function mixWithMask(base: HTMLCanvasElement, processed: HTMLCanvasElement, mask: HTMLCanvasElement): HTMLCanvasElement {
    const matte = buildMaskAlphaCanvas(mask, base.width, base.height);
    const output = makeCanvas(base.width, base.height);
    const octx = output.getContext("2d", { willReadFrequently: true })!;
    octx.drawImage(base, 0, 0);
    octx.globalCompositeOperation = "destination-out";
    octx.drawImage(matte, 0, 0);
    octx.globalCompositeOperation = "lighter";
    octx.drawImage(premultLayerWithMask(processed, matte), 0, 0);
    octx.globalCompositeOperation = "source-over";
    return output;
}

/** Run an effect that keeps the frame size, limited by the mask of the node. */
export function renderMaskedEffectPreview(node: ComfyNode, source: HTMLCanvasElement, rawMask: HTMLCanvasElement | null, process: (source: HTMLCanvasElement) => HTMLCanvasElement, frameIndex: number = 0): HTMLCanvasElement {
    const processed = process(source);
    const mask = resolvePreviewMaskCanvas(node, source, rawMask, frameIndex);
    return mask ? mixWithMask(source, processed, mask) : processed;
}

export function premultLayerWithMask(imageCanvas: HTMLCanvasElement, maskCanvas: HTMLCanvasElement | null): HTMLCanvasElement {
    if (!maskCanvas) return imageCanvas;
    const output = makeCanvas(imageCanvas.width || 1, imageCanvas.height || 1);
    const octx = output.getContext("2d", { willReadFrequently: true })!;
    octx.clearRect(0, 0, output.width, output.height);
    octx.imageSmoothingEnabled = true;
    octx.imageSmoothingQuality = "high";
    octx.drawImage(imageCanvas, 0, 0, output.width, output.height);
    octx.globalCompositeOperation = "destination-in";
    const preparedMask = isPreparedMaskCanvas(maskCanvas) && (maskCanvas.width || 1) === output.width && (maskCanvas.height || 1) === output.height
            ? maskCanvas
            : buildMaskAlphaCanvas(maskCanvas, output.width, output.height);
    octx.drawImage(preparedMask, 0, 0, output.width, output.height);
    octx.globalCompositeOperation = "source-over";
    return output;
}

export function invertMaskCanvas(maskCanvas: HTMLCanvasElement): HTMLCanvasElement {
    const prepared = buildMaskAlphaCanvas(maskCanvas, maskCanvas.width || 1, maskCanvas.height || 1);
    const output = makeCanvas(prepared.width || 1, prepared.height || 1);
    const octx = output.getContext("2d", { willReadFrequently: true })!;
    octx.drawImage(prepared, 0, 0, output.width, output.height);
    const image = octx.getImageData(0, 0, output.width, output.height);
    const data = image.data;
    for (let i = 0; i < data.length; i += 4) {
    data[i] = 255;
    data[i + 1] = 255;
    data[i + 2] = 255;
    data[i + 3] = 255 - data[i + 3];
    }

    octx.putImageData(image, 0, 0);
    return markPreparedMaskCanvas(output);
}

export type MaskCanvas = HTMLCanvasElement & { __imageopsPreparedMask?: boolean };

export const preparedMaskCache = new WeakMap<HTMLCanvasElement, Map<string, HTMLCanvasElement>>();
