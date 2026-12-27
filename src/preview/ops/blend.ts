import type { ComfyNode, CornerPinHandle } from "../../types.js";
import { computeCompRect, getCompLayerOutputCorners, getCompSlots, hasCompLayerCornerPin, syncCompLayers } from "../comp.js";
import { bool, boolAny, num, numAny, str, strAny, w } from "../graph.js";
import { makeCanvas } from "../renderer.js";
import { blendChannel01 } from "../shared/blend-modes.js";
import { readRaster, writeRaster } from "../shared/raster.js";
import { setWidgetValue } from "../shared/widgets.js";
import { proxyScale } from "../source.js";
import { clamp01, parseHexColor } from "./color.js";
import { fitCanvas, warpCanvasToQuad } from "./geometry.js";
import { invertMaskCanvas, premultLayerWithMask, resolvePreviewMaskCanvas } from "./masks.js";

// Extracted with ts-morph

export function merge(ctx: CanvasRenderingContext2D, W: number, node: ComfyNode, topCanvasOrInputs: HTMLCanvasElement | HTMLCanvasElement[], frameIndex: number = 0): HTMLCanvasElement {
    const inputs = Array.isArray(topCanvasOrInputs)
      ? topCanvasOrInputs
      : [ctx.canvas, topCanvasOrInputs];
    const base = inputs[0] ?? ctx.canvas;
    const topCanvas = inputs[1] ?? null;
    if (!topCanvas) return fitCanvas(base, base.width || 1, base.height || 1);
    const mode = strAny(node, ["mode", "blend_mode"], "over", frameIndex);
    const foregroundFit = strAny(node, ["foreground_fit", "fit_mode"], "stretch", frameIndex);
    const blendSpace = strAny(node, ["blend_space", "color_space"], "srgb", frameIndex);
    const rawOpacity = w(node, "opacity") ? num(node, "opacity", 100, frameIndex) : numAny(node, ["mix", "factor", "fade_factor", "blend_factor", "start_level", "end_level"], 1, frameIndex);
    const opacity = rawOpacity > 1 ? rawOpacity / 100 : rawOpacity;
    const foreground = fitMergeForeground(topCanvas, base.width, base.height, foregroundFit, proxyScale(base) / proxyScale(topCanvas));
    const effectMask = resolvePreviewMaskCanvas(node, base, inputs[2] ?? null, frameIndex);
    return blend(base, foreground, mode, clamp01(opacity), blendSpace === "linear", effectMask);
  }

export function composite(ctx: CanvasRenderingContext2D, W: number, node: ComfyNode, inputs: HTMLCanvasElement[]): HTMLCanvasElement {
    const base = inputs[0] ?? ctx.canvas;
    const topInput = inputs[1] ?? null;
    if (!topInput) return base;
    const rawMask = inputs[2] ?? null;
    const maskInput = rawMask && boolAny(node, ["invert_mask"], false) ? invertMaskCanvas(rawMask) : rawMask;
    const top = premultLayerWithMask(topInput, maskInput);
    const x = Math.round(numAny(node, ["x"], 0) + numAny(node, ["offset_x"], 0));
    const y = Math.round(numAny(node, ["y"], 0) + numAny(node, ["offset_y"], 0));
    const mode = strAny(node, ["mode", "blend_mode"], "over");
    const rawOpacity = w(node, "opacity") ? num(node, "opacity", 100) : numAny(node, ["mix", "factor", "blend_factor", "start_level", "end_level"], 1);
    const opacity = rawOpacity > 1 ? rawOpacity / 100 : rawOpacity;
    return compositeAt(base, top, mode, opacity, x, y, top.width || 1, top.height || 1);
  }

export function comp(ctx: CanvasRenderingContext2D, W: number, node: ComfyNode, inputs: HTMLCanvasElement[]): HTMLCanvasElement {
    return renderCompPreview(node, resolveCompPreviewInputs(node, inputs)).canvas;
  }

export const blendOps = { merge, composite, comp };

export function compositeAt(base: HTMLCanvasElement, top: HTMLCanvasElement, mode: string, opacity: number, x: number, y: number, width: number, height: number): HTMLCanvasElement {
    const output = makeCanvas(base.width || 1, base.height || 1);
    const octx = output.getContext("2d", { willReadFrequently: true })!;
    octx.clearRect(0, 0, output.width, output.height);
    octx.drawImage(base, 0, 0, output.width, output.height);
    octx.save();
    octx.globalAlpha = clamp01(opacity);
    octx.globalCompositeOperation = compModeToCanvasOp(mode);
    octx.imageSmoothingEnabled = true;
    octx.imageSmoothingQuality = "high";
    octx.drawImage(top, x, y, width, height);
    octx.restore();
    return output;
}

export function compModeToCanvasOp(mode: string): GlobalCompositeOperation {
    const normalized = String(mode || "over").toLowerCase().replace(/[-\s]+/g, "_");
    if (normalized === "add") return "lighter";
    if (normalized === "multiply") return "multiply";
    if (normalized === "screen") return "screen";
    if (normalized === "overlay") return "overlay";
    if (normalized === "soft_light") return "soft-light";
    if (normalized === "hard_light") return "hard-light";
    if (normalized === "difference") return "difference";
    if (normalized === "lighten") return "lighten";
    if (normalized === "darken") return "darken";
    if (normalized === "color_dodge") return "color-dodge";
    if (normalized === "color_burn") return "color-burn";
    if (normalized === "exclusion") return "exclusion";
    return "source-over";
}

export function renderCompPreview(node: ComfyNode, inputLayers: Array<{ image: HTMLCanvasElement; mask?: HTMLCanvasElement | null; slot: string; layerNumber: number; inputIndex: number; sourceWidth?: number; sourceHeight?: number }>): {
      canvas: HTMLCanvasElement;
      coverage: HTMLCanvasElement;
      layers: Array<{
        slot: string;
        layerNumber: number;
        inputIndex: number;
        sourceWidth: number;
        sourceHeight: number;
        left: number;
        top: number;
        width: number;
        height: number;
        centerX: number;
        centerY: number;
        drawWidth: number;
        drawHeight: number;
        rotationDeg: number;
        corners: Record<CornerPinHandle, { x: number; y: number }> | null;
        cornerPinned: boolean;
      }>;
    } {
    const slots = getCompSlots(node);
    const allLayers = syncCompLayers(str(node, "layers_json", ""), slots);
    const layerBySlot = new Map(allLayers.map((layer) => [layer.slot, layer]));
    const firstInput = inputLayers[0] ?? null;
    const useAutoLayering = bool(node, "auto_layering", false);
    const useFirst = bool(node, "use_first_layer_size", true);
    const largestWidth = inputLayers.reduce((value, entry) => Math.max(value, entry.sourceWidth || entry.image.width || 1), 1);
    const largestHeight = inputLayers.reduce((value, entry) => Math.max(value, entry.sourceHeight || entry.image.height || 1), 1);
    // The editor passes full sizes; in a chain the layers are previews.
    const pixels = firstInput && !firstInput.sourceWidth ? proxyScale(firstInput.image) : 1;
    const customAspect = str(node, "aspect_ratio", "custom").trim().toLowerCase();
    const customRatio = customAspect === "1:1" || customAspect === "1/1"
            ? 1
            : customAspect === "3:4" || customAspect === "3/4"
              ? 3 / 4
              : customAspect === "4:3" || customAspect === "4/3"
                ? 4 / 3
                : customAspect === "16:9" || customAspect === "16/9"
                  ? 16 / 9
                  : customAspect === "9:16" || customAspect === "9/16"
                    ? 9 / 16
                    : null;
    const outputWidth = useAutoLayering
            ? largestWidth
            : useFirst && firstInput
              ? Math.max(1, firstInput.sourceWidth || firstInput.image.width || 1)
              : Math.max(1, Math.round(num(node, "width", 1024) * pixels));
    const outputHeight = useAutoLayering
            ? largestHeight
            : useFirst && firstInput
              ? Math.max(1, firstInput.sourceHeight || firstInput.image.height || 1)
              : customRatio
                ? Math.max(1, Math.round(outputWidth / customRatio))
                : Math.max(1, Math.round(num(node, "height", 1024) * pixels));
    if (firstInput?.sourceWidth && (useAutoLayering || useFirst || customRatio)) {
    const ww = w(node, "width");
    const hw = w(node, "height");
    setWidgetValue(ww, outputWidth);
    setWidgetValue(hw, outputHeight);
    }

    const output = makeCanvas(outputWidth, outputHeight);
    const octx = output.getContext("2d", { willReadFrequently: true })!;
    const alphaCanvas = makeCanvas(outputWidth, outputHeight);
    const alphaCtx = alphaCanvas.getContext("2d", { willReadFrequently: true })!;
    if (str(node, "background", "color") !== "transparent") {
      octx.fillStyle = parseHexColor(str(node, "background_color", "#000000"));
      octx.fillRect(0, 0, outputWidth, outputHeight);
    }
    alphaCtx.clearRect(0, 0, outputWidth, outputHeight);
    const geometries: Array<{
        slot: string;
        layerNumber: number;
        inputIndex: number;
        sourceWidth: number;
        sourceHeight: number;
        left: number;
        top: number;
        width: number;
        height: number;
        centerX: number;
        centerY: number;
        drawWidth: number;
        drawHeight: number;
        rotationDeg: number;
        corners: Record<CornerPinHandle, { x: number; y: number }> | null;
        cornerPinned: boolean;
        }> = [];
    for (let index = 0; index < inputLayers.length; index++) {
    const entry = inputLayers[index];
    const input = premultLayerWithMask(entry.image, entry.mask ?? null);
    const layer = layerBySlot.get(entry.slot);
    if (!input || !layer || layer.enabled === false) continue;

    const sourceWidth = Math.max(1, entry.sourceWidth || entry.image.width || 1);
    const sourceHeight = Math.max(1, entry.sourceHeight || entry.image.height || 1);

    const rect = computeCompRect(outputWidth, outputHeight, sourceWidth, sourceHeight, layer);
    const corners = getCompLayerOutputCorners(outputWidth, outputHeight, sourceWidth, sourceHeight, layer);
    const cornerPinned = hasCompLayerCornerPin(layer);
    geometries.push({
      slot: entry.slot,
      layerNumber: entry.layerNumber,
      inputIndex: entry.inputIndex,
      sourceWidth,
      sourceHeight,
      left: rect.left,
      top: rect.top,
      width: rect.width,
      height: rect.height,
      centerX: rect.centerX,
      centerY: rect.centerY,
      drawWidth: rect.drawWidth,
      drawHeight: rect.drawHeight,
      rotationDeg: rect.rotationDeg,
      corners,
      cornerPinned,
    });

    if (cornerPinned) {
      const warped = warpCanvasToQuad(input, outputWidth, outputHeight, corners, "bicubic");
      octx.save();
      octx.globalAlpha = Math.max(0, Math.min(1, layer.opacity));
      octx.globalCompositeOperation = compModeToCanvasOp(layer.mode);
      octx.imageSmoothingEnabled = true;
      octx.imageSmoothingQuality = "high";
      octx.drawImage(warped, 0, 0, outputWidth, outputHeight);
      octx.restore();

      alphaCtx.save();
      alphaCtx.globalAlpha = Math.max(0, Math.min(1, layer.opacity));
      alphaCtx.globalCompositeOperation = "source-over";
      alphaCtx.imageSmoothingEnabled = true;
      alphaCtx.imageSmoothingQuality = "high";
      alphaCtx.drawImage(warped, 0, 0, outputWidth, outputHeight);
      alphaCtx.restore();
      continue;
    }

    octx.save();
    octx.globalAlpha = Math.max(0, Math.min(1, layer.opacity));
    octx.globalCompositeOperation = compModeToCanvasOp(layer.mode);
    octx.imageSmoothingEnabled = true;
    octx.imageSmoothingQuality = "high";
    octx.translate(rect.centerX, rect.centerY);
    octx.rotate(rect.rotationDeg * Math.PI / 180);
    octx.drawImage(input, -rect.drawWidth / 2, -rect.drawHeight / 2, rect.drawWidth, rect.drawHeight);
    octx.restore();

    alphaCtx.save();
    alphaCtx.globalAlpha = Math.max(0, Math.min(1, layer.opacity));
    alphaCtx.globalCompositeOperation = "source-over";
    alphaCtx.imageSmoothingEnabled = true;
    alphaCtx.imageSmoothingQuality = "high";
    alphaCtx.translate(rect.centerX, rect.centerY);
    alphaCtx.rotate(rect.rotationDeg * Math.PI / 180);
    alphaCtx.drawImage(input, -rect.drawWidth / 2, -rect.drawHeight / 2, rect.drawWidth, rect.drawHeight);
    alphaCtx.restore();
    }

    return { canvas: output, coverage: alphaCanvas, layers: geometries };
}

export function resolveCompPreviewInputs(node: ComfyNode, inputs: HTMLCanvasElement[]): Array<{ image: HTMLCanvasElement; mask?: HTMLCanvasElement | null; slot: string; layerNumber: number; inputIndex: number }> {
    const connectedSlots = getCompSlots(node).filter((slot) => (node.inputs?.[slot.inputIndex]?.link ?? null) != null);
    const resolved: Array<{ image: HTMLCanvasElement; mask?: HTMLCanvasElement | null; slot: string; layerNumber: number; inputIndex: number }> = [];
    let cursor = 0;
    for (const slot of connectedSlots) {
    const image = inputs[cursor++] ?? null;
    if (!image) continue;
    let mask: HTMLCanvasElement | null = null;
    if (slot.maskInputIndex != null && (node.inputs?.[slot.maskInputIndex]?.link ?? null) != null) {
      mask = inputs[cursor++] ?? null;
    }
    resolved.push({
      image,
      mask,
      slot: slot.slot,
      layerNumber: slot.layerNumber,
      inputIndex: slot.inputIndex,
    });
    }

    return resolved;
}

/** Weights of foreground and background coverage, from their alphas. Same table as nodes/core/compose.py. */
const OPERATORS: Record<string, (fa: number, ba: number) => [number, number]> = {
    under: (fa, ba) => [1 - ba, 1],
    in: (fa, ba) => [ba, 0],
    out: (fa, ba) => [1 - ba, 0],
    atop: (fa, ba) => [ba, 1 - fa],
    xor: (fa, ba) => [1 - ba, 1 - fa],
    mask: (fa) => [0, fa],
    stencil: (fa) => [0, 1 - fa],
};

function fitMergeForeground(image: HTMLCanvasElement, width: number, height: number, fit: string, pixels: number): HTMLCanvasElement {
    if (fit === "stretch") return fitCanvas(image, width, height);
    const contained = ["contain", "fit", "letterbox", "pad"].includes(fit);
    const scale = contained ? Math.min(width / image.width, height / image.height) : pixels;
    const drawWidth = Math.max(1, Math.round(image.width * scale));
    const drawHeight = Math.max(1, Math.round(image.height * scale));
    const output = makeCanvas(width, height);
    const octx = output.getContext("2d", { willReadFrequently: true })!;
    octx.imageSmoothingQuality = "high";
    octx.drawImage(image, Math.floor((width - drawWidth) / 2), Math.floor((height - drawHeight) / 2), drawWidth, drawHeight);
    return output;
}

/** Port of composite() in nodes/core/compose.py on canvases of the same size. */
export function blend(base: HTMLCanvasElement, top: HTMLCanvasElement, modeName: string, opacity: number, linear: boolean, mask: HTMLCanvasElement | null = null): HTMLCanvasElement {
    const normalized = String(modeName || "over").toLowerCase().replace(/[-\s]+/g, "_");
    const mode = normalized === "normal" ? "over" : normalized === "linear_dodge" ? "add" : normalized;
    const operator = OPERATORS[mode];
    const background = readRaster(base, { linear, premultiply: false });
    const { data } = background;
    const front = readRaster(top, { linear, premultiply: false }).data;
    const matte = mask ? readRaster(mask).data : null;
    for (let i = 0; i < data.length; i += 4) {
      const amount = matte ? opacity * matte[i + 3] : opacity;
      if (amount <= 0) {
        for (let c = 0; c < 3; c++) data[i + c] *= data[i + 3];
        continue;
      }
      const ba = data[i + 3];
      let fa = front[i + 3];
      if (operator) {
        const [frontWeight, backWeight] = operator(fa, ba);
        for (let c = 0; c < 3; c++) {
          const kept = data[i + c] * ba;
          data[i + c] = kept + (front[i + c] * fa * frontWeight + kept * backWeight - kept) * amount;
        }
        data[i + 3] = ba + (fa * frontWeight + ba * backWeight - ba) * amount;
        continue;
      }
      fa *= amount;
      for (let c = 0; c < 3; c++) {
        const blended = mode === "over" ? front[i + c] : front[i + c] * (1 - ba) + blendChannel01(data[i + c], front[i + c], mode) * ba;
        data[i + c] = blended * fa + data[i + c] * ba * (1 - fa);
      }
      data[i + 3] = fa + ba * (1 - fa);
    }
    return writeRaster(background, { linear });
}
