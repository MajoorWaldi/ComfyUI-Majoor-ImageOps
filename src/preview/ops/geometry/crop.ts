import { fitWithinMaxSize, proxyScale, resolveNodeIntrinsicMediaSize, setProxyScale } from "../../source.js";
import { getUpstreamNode } from "../../core/graph.js";
import { cropBoxOf } from "../../nodes/crop.js";
import { fixedPadOutGeometry } from "../../nodes/pad-out.js";
import type { ComfyNode, RenderInputInfo } from "../../../types.js";
import { boolAny, num, numAny, strAny, w, wAny } from "../../graph.js";
import { getCanvasDimensions, makeCanvas } from "../../renderer.js";
import { parseHexColor } from "../color.js";
import { computeMaskBounds, markPreparedMaskCanvas } from "../masks.js";
import { cropRectCanvas, extractMaskDrivenCrop, fitCanvas, flipCanvas, resizeWithMode, resolveResizeDimensions, rotateDiscrete } from "./canvas-basics.js";

export function crop(ctx: CanvasRenderingContext2D, W: number, node: ComfyNode, inputs: HTMLCanvasElement[] = [], frameIndex: number = 0): HTMLCanvasElement {
    const source = inputs[0] ?? ctx.canvas;
    const scale = proxyScale(source);
    const box = cropBoxOf(node, Math.round(source.width / scale), Math.round(source.height / scale), frameIndex);
    const output = makeCanvas(Math.max(1, Math.round(num(node, "width", source.width))), Math.max(1, Math.round(num(node, "height", source.height))));
    const octx = output.getContext("2d", { willReadFrequently: true })!;
    octx.imageSmoothingQuality = "high";
    octx.drawImage(source, box.x * scale, box.y * scale, box.width * scale, box.height * scale, 0, 0, output.width, output.height);
    setProxyScale(output, 1);
    return output;
}

export function cropGeneric(ctx: CanvasRenderingContext2D, W: number, node: ComfyNode, inputs: HTMLCanvasElement[] = [], inputInfos: RenderInputInfo[] = []): HTMLCanvasElement {
    const source = inputs[0] ?? ctx.canvas;
    const sourceWidth = source.width || 1;
    const sourceHeight = source.height || 1;
    let targetWidth = Math.max(1, Math.round(numAny(node, ["width", "target_width", "base_resolution"], sourceWidth)));
    let targetHeight = Math.max(1, Math.round(numAny(node, ["height", "target_height", "base_resolution"], sourceHeight)));

    const maskInput = inputs[1] ?? null;
    if (maskInput) {
      if (!wAny(node, ["width", "target_width", "height", "target_height"]) && !!w(node, "base_resolution")) {
        const fittedMask = fitCanvas(maskInput, sourceWidth, sourceHeight);
        const bounds = computeMaskBounds(fittedMask);
        if (bounds) {
          const aspect = bounds.width / Math.max(1, bounds.height);
          const baseResolution = Math.max(1, Math.round(numAny(node, ["base_resolution"], Math.max(bounds.width, bounds.height))));
          if (aspect >= 1) {
            targetWidth = baseResolution;
            targetHeight = Math.max(1, Math.round(baseResolution / aspect));
          } else {
            targetHeight = baseResolution;
            targetWidth = Math.max(1, Math.round(baseResolution * aspect));
          }
        }
      }
      return extractMaskDrivenCrop(source, maskInput, numAny(node, ["padding"], 0), targetWidth, targetHeight);
    }

    const cropRegion = w(node, "crop_region")?.value as { x?: number; y?: number; width?: number; height?: number } | null;
    const bboxNode = inputInfos[1]?.upstreamNode ?? null;
    const x = Math.max(0, Math.round(cropRegion?.x ?? numAny(bboxNode ?? node, ["x", "x_offset"], 0)));
    const y = Math.max(0, Math.round(cropRegion?.y ?? numAny(bboxNode ?? node, ["y", "y_offset"], 0)));
    const width = Math.max(1, Math.round(cropRegion?.width ?? numAny(bboxNode ?? node, ["width", "crop_w"], sourceWidth)));
    const height = Math.max(1, Math.round(cropRegion?.height ?? numAny(bboxNode ?? node, ["height", "crop_h"], sourceHeight)));
    return cropRectCanvas(source, x, y, Math.min(width, sourceWidth - x), Math.min(height, sourceHeight - y));
  }

export function resize(ctx: CanvasRenderingContext2D, W: number, node: ComfyNode): HTMLCanvasElement {
    const { width, height } = getCanvasDimensions(ctx);
    const resolved = resolveResizeDimensions(node, width, height);
    return resizeWithMode(ctx.canvas, resolved.width, resolved.height, resolved.filter, resolved.mode, resolved.fillColor, resolved.cropPosition);
  }

export function pad(ctx: CanvasRenderingContext2D, W: number, node: ComfyNode, inputs: HTMLCanvasElement[] = []): HTMLCanvasElement {
    const source = inputs[0] ?? ctx.canvas;
    const top = Math.max(0, Math.round(numAny(node, ["top"], 0)));
    const bottom = Math.max(0, Math.round(numAny(node, ["bottom"], 0)));
    const left = Math.max(0, Math.round(numAny(node, ["left"], 0)));
    const right = Math.max(0, Math.round(numAny(node, ["right"], 0)));
    const output = makeCanvas((source.width || 1) + left + right, (source.height || 1) + top + bottom);
    const octx = output.getContext("2d", { willReadFrequently: true })!;
    octx.fillStyle = parseHexColor(strAny(node, ["color", "background_color", "pad_color", "padding_color"], "#808080"));
    octx.fillRect(0, 0, output.width, output.height);
    octx.drawImage(source, left, top, source.width || 1, source.height || 1);
    return output;
  }

export function flipRotate(ctx: CanvasRenderingContext2D, W: number, node: ComfyNode): HTMLCanvasElement {
    const flipMethod = strAny(node, ["flip_method"], "");
    const horizontal = flipMethod.startsWith("y");
    const vertical = flipMethod.startsWith("x");
    let working = flipCanvas(ctx.canvas, horizontal, vertical);
    const rotation = strAny(node, ["rotation"], "");
    if (rotation.startsWith("90")) working = rotateDiscrete(working, 1);
    else if (rotation.startsWith("180")) working = rotateDiscrete(working, 2);
    else if (rotation.startsWith("270")) working = rotateDiscrete(working, 3);
    return working;
  }

export function padOut(ctx: CanvasRenderingContext2D, W: number, node: ComfyNode, inputs: HTMLCanvasElement[] = [], frameIndex: number = 0): HTMLCanvasElement {
    const source = inputs[0] ?? ctx.canvas;
    return renderPadOutCanvases(node, source, frameIndex, true, W).image;
  }

export function resolvePadOutGeometry(sourceWidth: number, sourceHeight: number, node: ComfyNode, frameIndex: number = 0): {
      padLeft: number;
      padTop: number;
      padRight: number;
      padBottom: number;
      outWidth: number;
      outHeight: number;
    } {
    const fixed = fixedPadOutGeometry(node, sourceWidth, sourceHeight);
    if (fixed) return fixed;
    const snap = Math.max(1, Math.round(numAny(node, ["snap_to_multiple"], 1, frameIndex)));
    const snapPad = (value: number): number => snap <= 1 ? Math.max(0, Math.round(value)) : Math.max(0, Math.round(Math.round(value) / snap) * snap);
    let padLeft = snapPad(numAny(node, ["pad_left"], 0, frameIndex));
    let padTop = snapPad(numAny(node, ["pad_top"], 0, frameIndex));
    let padRight = snapPad(numAny(node, ["pad_right"], 0, frameIndex));
    let padBottom = snapPad(numAny(node, ["pad_bottom"], 0, frameIndex));
    const outWidth = Math.max(1, sourceWidth + padLeft + padRight);
    const outHeight = Math.max(1, sourceHeight + padTop + padBottom);
    return { padLeft, padTop, padRight, padBottom, outWidth, outHeight };
}

export function renderPadOutCanvases(node: ComfyNode, source: HTMLCanvasElement, frameIndex = 0, applyInvertMask = true, maxPreviewSize = Math.max(source.width, source.height), nativeWidth?: number, nativeHeight?: number): { image: HTMLCanvasElement; mask: HTMLCanvasElement } {
    const intrinsic = nativeWidth && nativeHeight ? { width: nativeWidth, height: nativeHeight } : resolveNodeIntrinsicMediaSize(getUpstreamNode(node, 0) ?? node, source);
    const geometry = resolvePadOutGeometry(intrinsic.width, intrinsic.height, node, frameIndex);
    const fixed = fixedPadOutGeometry(node, intrinsic.width, intrinsic.height);
    const sourceWidth = fixed?.sourceWidth ?? intrinsic.width;
    const sourceHeight = fixed?.sourceHeight ?? intrinsic.height;
    const { padLeft, padTop, outWidth, outHeight } = geometry;
    const dims = fitWithinMaxSize(outWidth, outHeight, maxPreviewSize);
    const sx = dims.width / outWidth, sy = dims.height / outHeight;
    const x = padLeft * sx, y = padTop * sy, width = sourceWidth * sx, height = sourceHeight * sy;
    const image = makeCanvas(dims.width, dims.height);
    const imageCtx = image.getContext("2d")!;
    imageCtx.imageSmoothingEnabled = true;
    const mode = strAny(node, ["fill_mode"], "constant", frameIndex);
    if (mode === "blurry") {
      imageCtx.save();
      imageCtx.filter = `blur(${Math.max(0, numAny(node, ["blur_radius"], 32, frameIndex) * sx)}px)`;
      imageCtx.drawImage(source, 0, 0, dims.width, dims.height);
      imageCtx.restore();
    } else if (mode === "edge_extend" || mode === "reflect") {
      const sw = source.width, sh = source.height;
      const reflect = mode === "reflect" && geometry.padLeft < sourceWidth && geometry.padRight < sourceWidth && geometry.padTop < sourceHeight && geometry.padBottom < sourceHeight;
      const ux = sw/sourceWidth, uy = sh/sourceHeight;
      const xs = reflect ? [
        { d: 0, length: x, s: ux, sample: Math.min(sw-ux, geometry.padLeft*ux), flip: true },
        { d: x, length: width, s: 0, sample: sw, flip: false },
        { d: x+width, length: dims.width-x-width, s: Math.max(0, sw-ux-geometry.padRight*ux), sample: Math.min(sw-ux, geometry.padRight*ux), flip: true },
      ] : [
        { d: 0, length: x, s: 0, sample: 1, flip: false },
        { d: x, length: width, s: 0, sample: sw, flip: false },
        { d: x+width, length: dims.width-x-width, s: sw-1, sample: 1, flip: false },
      ];
      const ys = reflect ? [
        { d: 0, length: y, s: uy, sample: Math.min(sh-uy, geometry.padTop*uy), flip: true },
        { d: y, length: height, s: 0, sample: sh, flip: false },
        { d: y+height, length: dims.height-y-height, s: Math.max(0, sh-uy-geometry.padBottom*uy), sample: Math.min(sh-uy, geometry.padBottom*uy), flip: true },
      ] : [
        { d: 0, length: y, s: 0, sample: 1, flip: false },
        { d: y, length: height, s: 0, sample: sh, flip: false },
        { d: y+height, length: dims.height-y-height, s: sh-1, sample: 1, flip: false },
      ];
      for (const horizontal of xs) for (const vertical of ys) {
        if (horizontal.length <= 0 || vertical.length <= 0 || horizontal.sample <= 0 || vertical.sample <= 0) continue;
        imageCtx.save();
        imageCtx.translate(horizontal.d + (horizontal.flip ? horizontal.length : 0), vertical.d + (vertical.flip ? vertical.length : 0));
        imageCtx.scale(horizontal.flip ? -1 : 1, vertical.flip ? -1 : 1);
        imageCtx.drawImage(source, horizontal.s, vertical.s, horizontal.sample, vertical.sample, 0, 0, horizontal.length, vertical.length);
        imageCtx.restore();
      }
    } else {
      imageCtx.fillStyle = strAny(node, ["fill_color"], "#000000", frameIndex);
      imageCtx.fillRect(0, 0, dims.width, dims.height);
    }
    imageCtx.drawImage(source, x, y, width, height);
    const mask = makeCanvas(dims.width, dims.height);
    const maskCtx = mask.getContext("2d")!;
    const invert = applyInvertMask && boolAny(node, ["invert_mask"], false, frameIndex);
    maskCtx.fillStyle = "#FFFFFF";
    if (invert) maskCtx.fillRect(x, y, width, height);
    else { maskCtx.fillRect(0, 0, dims.width, dims.height); maskCtx.clearRect(x, y, width, height); }
    markPreparedMaskCanvas(mask);
    setProxyScale(image, sx);
    setProxyScale(mask, sx);
    return { image, mask };
}
