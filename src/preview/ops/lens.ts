import type { ComfyNode } from "../../types.js";
import { boolAny, inputConnected, numAny, strAny } from "../graph.js";
import { diskRaster, gaussianRaster, luma, rasterOf, readRaster, sampleRaster, srgbToLinear, writeRaster } from "../shared/raster.js";
import type { Raster } from "../shared/raster.js";
import { proxyScale } from "../source.js";
import { clamp01, hexToRgb01 } from "./color.js";
import { fitCanvas } from "./geometry.js";
import { renderMaskedEffectPreview } from "./masks.js";

/** Depth slices on each side of the focus. The node takes its num_layers widget, up to 32. */
const MAX_SLICES = 4;

function smoothstep(low: number, high: number, value: number): number {
  const t = clamp01((value - low) / (high - low));
  return t * t * (3 - 2 * t);
}

function isLinear(node: ComfyNode, frameIndex: number): boolean {
  return strAny(node, ["working_space"], "linear", frameIndex) === "linear";
}

export function vignette(ctx: CanvasRenderingContext2D, W: number, node: ComfyNode, inputs: HTMLCanvasElement[] = [], frameIndex: number = 0): HTMLCanvasElement {
  return renderMaskedEffectPreview(node, inputs[0] ?? ctx.canvas, inputs[1] ?? null, (source) => {
    const picture = readRaster(source, { premultiply: false });
    const { width, height, data } = picture;
    const amount = numAny(node, ["amount"], 0.5, frameIndex);
    const outer = Math.max(1e-4, numAny(node, ["size"], 1, frameIndex));
    const inner = Math.max(0, outer - numAny(node, ["softness"], 0.6, frameIndex));
    const centerX = numAny(node, ["center_x"], 0.5, frameIndex) * width - 0.5;
    const centerY = numAny(node, ["center_y"], 0.5, frameIndex) * height - 0.5;
    const tint = hexToRgb01(strAny(node, ["color"], "#000000", frameIndex));
    const short = Math.min(width, height);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const index = (y * width + x) * 4;
        const falloff = smoothstep(inner, Math.max(outer, inner + 1e-4), Math.hypot(x - centerX, y - centerY) / short) * amount;
        for (let c = 0; c < 3; c++) data[index + c] += (tint[c] - data[index + c]) * falloff;
      }
    }
    return writeRaster(picture, { premultiplied: false });
  }, frameIndex);
}

export function chromaticAberration(ctx: CanvasRenderingContext2D, W: number, node: ComfyNode, inputs: HTMLCanvasElement[] = [], frameIndex: number = 0): HTMLCanvasElement {
  return renderMaskedEffectPreview(node, inputs[0] ?? ctx.canvas, inputs[1] ?? null, (source) => {
    const picture = readRaster(source);
    const { width, height } = picture;
    const out = readRaster(source, { premultiply: false });
    const shift = numAny(node, ["amount"], 2, frameIndex) * proxyScale(source) / (Math.hypot(width, height) / 2);
    const centerX = numAny(node, ["center_x"], 0.5, frameIndex) * width;
    const centerY = numAny(node, ["center_y"], 0.5, frameIndex) * height;
    const sample = new Float32Array(4);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const index = (y * width + x) * 4;
        for (const [channel, scale] of [[0, 1 - shift], [2, 1 + shift]]) {
          sampleRaster(picture, (x + 0.5 - centerX) * scale + centerX, (y + 0.5 - centerY) * scale + centerY, "bilinear", "border", sample, 0);
          out.data[index + channel] = sample[3] > 1e-6 ? sample[channel] / sample[3] : 0;
        }
      }
    }
    return writeRaster(out, { premultiplied: false });
  }, frameIndex);
}

export function bloom(ctx: CanvasRenderingContext2D, W: number, node: ComfyNode, inputs: HTMLCanvasElement[] = [], frameIndex: number = 0): HTMLCanvasElement {
  return renderMaskedEffectPreview(node, inputs[0] ?? ctx.canvas, inputs[1] ?? null, (source) => {
    const linear = isLinear(node, frameIndex);
    const threshold = numAny(node, ["threshold"], 0.8, frameIndex);
    const level = linear ? srgbToLinear(threshold) : threshold;
    const intensity = numAny(node, ["intensity"], 0.5, frameIndex);
    const radius = Math.round(numAny(node, ["radius"], 12, frameIndex)) * proxyScale(source);

    const highlights = readRaster(source, { linear });
    for (let index = 0; index < highlights.data.length; index += 4) {
      const peak = Math.max(highlights.data[index], highlights.data[index + 1], highlights.data[index + 2]);
      const kept = Math.max(0, (peak - level) / Math.max(peak, 1e-6));
      for (let c = 0; c < 3; c++) highlights.data[index + c] *= kept;
    }
    const glow = gaussianRaster(highlights, radius / 3).data;
    const picture = readRaster(source, { linear, premultiply: false });
    for (let index = 0; index < glow.length; index++) {
      if ((index & 3) < 3) picture.data[index] += glow[index] * intensity;
    }
    return writeRaster(picture, { linear, premultiplied: false });
  }, frameIndex);
}

/**
 * Port of defocus() in nodes/defocus.py: depth slices blurred with their own
 * coverage and composited from far to near. The aperture is always a disk here.
 */
function defocusRaster(picture: Raster, field: Float32Array, radius: number, slices: number, threshold: number, boost: number): Raster {
  const { width, height, data } = picture;
  const out = rasterOf(width, height);
  const coverage = new Float32Array(width * height);
  for (let slice = slices - 1; slice > -slices; slice--) {
    const fraction = Math.abs(slice) / (slices - 1);
    let layer = rasterOf(width, height);
    let matte = rasterOf(width, height);
    let used = false;
    for (let pixel = 0; pixel < field.length; pixel++) {
      const weight = 1 - Math.abs(field[pixel] * (slices - 1) - slice);
      if (weight <= 0) continue;
      used = true;
      const index = pixel * 4;
      const alpha = data[index + 3];
      for (let c = 0; c < 3; c++) layer.data[index + c] = (data[index + c] + Math.max(0, data[index + c] - threshold * alpha) * boost * fraction) * weight;
      layer.data[index + 3] = alpha * weight;
      matte.data[index + 3] = weight;
    }
    if (!used) continue;
    layer = diskRaster(layer, fraction * radius);
    matte = diskRaster(matte, fraction * radius);
    for (let pixel = 0; pixel < field.length; pixel++) {
      const index = pixel * 4;
      const under = 1 - clamp01(matte.data[index + 3]);
      for (let c = 0; c < 4; c++) out.data[index + c] = layer.data[index + c] + out.data[index + c] * under;
      coverage[pixel] = 1 - under + coverage[pixel] * under;
    }
  }
  for (let index = 0; index < out.data.length; index++) out.data[index] /= Math.max(1e-4, coverage[index >> 2]);
  return out;
}

export function defocus(ctx: CanvasRenderingContext2D, W: number, node: ComfyNode, inputs: HTMLCanvasElement[] = [], frameIndex: number = 0): HTMLCanvasElement {
  const source = inputs[0] ?? ctx.canvas;
  const depth = inputConnected(node, "depth") ? inputs[1] : null;
  const rawMask = inputConnected(node, "mask") && inputs.length > 1 ? inputs[inputs.length - 1] : null;
  const radius = Math.round(numAny(node, ["max_blur_radius"], 24, frameIndex)) * proxyScale(source);
  if (!depth || radius <= 0) return source;

  return renderMaskedEffectPreview(node, source, rawMask, () => {
    const linear = isLinear(node, frameIndex);
    const focus = numAny(node, ["focus_distance"], 0.5, frameIndex);
    const range = numAny(node, ["focus_range"], 0.05, frameIndex);
    const invertDepth = boolAny(node, ["invert_depth"], false, frameIndex);
    const threshold = numAny(node, ["highlight_threshold"], 0.8, frameIndex);
    const slices = Math.max(2, Math.min(MAX_SLICES, Math.round(numAny(node, ["num_layers"], MAX_SLICES, frameIndex))));
    const depthData = readRaster(fitCanvas(depth, source.width, source.height), { premultiply: false }).data;
    const field = new Float32Array(source.width * source.height);
    for (let pixel = 0; pixel < field.length; pixel++) {
      const z = luma(depthData[pixel * 4], depthData[pixel * 4 + 1], depthData[pixel * 4 + 2]);
      const distance = (invertDepth ? 1 - z : z) - focus;
      field[pixel] = Math.sign(distance) * clamp01((Math.abs(distance) - range) / (1 - range));
    }
    const boost = numAny(node, ["highlight_boost"], 0, frameIndex);
    return writeRaster(defocusRaster(readRaster(source, { linear }), field, radius, slices, linear ? srgbToLinear(threshold) : threshold, boost), { linear });
  }, frameIndex);
}

export const lensOps = { vignette, chromaticAberration, bloom, defocus };
