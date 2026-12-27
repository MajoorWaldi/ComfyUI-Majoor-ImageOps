import type { ComfyNode } from "../../../types.js";
import { boolAny, normalizeFilterName, numAny, strAny } from "../../graph.js";
import { makeCanvas } from "../../renderer.js";
import { invertMatrix, multiply, readRaster, warpRaster, writeRaster } from "../../shared/raster.js";
import type { Matrix, Padding } from "../../shared/raster.js";
import { proxyScale } from "../../source.js";
import { parseHexColor } from "../color.js";
import { smoothShakeValue } from "../procedural.js";
import { flipCanvas, rotateDiscrete } from "./canvas-basics.js";
import { setResampleMode } from "./sampling.js";

export interface TransformParams {
    translate_x?: number;
    translate_y?: number;
    rotate_deg?: number;
    scale?: number;
    scale_x?: number;
    scale_y?: number;
    skew_x?: number;
    skew_y?: number;
    pivot_x?: number;
    pivot_y?: number;
    flip?: string;
    filter?: string;
    expand?: boolean;
    fill_mode?: string;
    fill_color?: string;
}

/** Source to output matrix in pixels, as layer_matrix in nodes/transform.py. */
export function transformMatrix(width: number, height: number, params: TransformParams): Matrix {
    const { translate_x = 0, translate_y = 0, rotate_deg = 0, scale = 1, scale_x = 1, scale_y = 1, skew_x = 0, skew_y = 0, pivot_x = 0.5, pivot_y = 0.5, flip = "none" } = params;
    const angle = rotate_deg * Math.PI / 180;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const pivotX = pivot_x * width;
    const pivotY = pivot_y * height;
    const steps: Matrix[] = [
      [1, 0, translate_x + pivotX, 0, 1, translate_y + pivotY, 0, 0, 1],
      [cos, -sin, 0, sin, cos, 0, 0, 0, 1],
      [1, Math.tan(skew_x * Math.PI / 180), 0, Math.tan(skew_y * Math.PI / 180), 1, 0, 0, 0, 1],
      [scale * scale_x, 0, 0, 0, scale * scale_y, 0, 0, 0, 1],
      [1, 0, -pivotX, 0, 1, -pivotY, 0, 0, 1],
    ];
    const flipX = flip === "horizontal" || flip === "both";
    const flipY = flip === "vertical" || flip === "both";
    if (flipX || flipY) steps.push([flipX ? -1 : 1, 0, flipX ? width : 0, 0, flipY ? -1 : 1, flipY ? height : 0, 0, 0, 1]);
    return steps.reduce(multiply);
}

export function applyTransform(source: HTMLCanvasElement, params: TransformParams): HTMLCanvasElement {
    let { width, height } = source;
    let matrix = transformMatrix(width, height, params);
    if (params.expand) {
      const xs: number[] = [];
      const ys: number[] = [];
      for (const [x, y] of [[0, 0], [width, 0], [0, height], [width, height]]) {
        xs.push(matrix[0] * x + matrix[1] * y + matrix[2]);
        ys.push(matrix[3] * x + matrix[4] * y + matrix[5]);
      }
      const left = Math.floor(Math.min(...xs) + 1e-6);
      const top = Math.floor(Math.min(...ys) + 1e-6);
      width = Math.max(1, Math.ceil(Math.max(...xs) - 1e-6) - left);
      height = Math.max(1, Math.ceil(Math.max(...ys) - 1e-6) - top);
      matrix = multiply([1, 0, -left, 0, 1, -top, 0, 0, 1], matrix);
    }
    const inverse = invertMatrix(matrix);
    const fillMode = params.fill_mode ?? "transparent";
    const warped = inverse
      ? writeRaster(warpRaster(readRaster(source), inverse, width, height, params.filter ?? "bilinear", samplingPadding(fillMode)))
      : makeCanvas(width, height);
    return fillUncovered(warped, source, fillMode, params.fill_color ?? "#000000");
}

export function samplingPadding(fillMode: string): Padding {
    if (fillMode === "expand") return "border";
    return fillMode === "mirror" ? "reflection" : "zeros";
}

/** Fill what a warp left empty, under the picture. */
export function fillUncovered(canvas: HTMLCanvasElement, source: HTMLCanvasElement, fillMode: string, fillColor: string): HTMLCanvasElement {
    if (fillMode !== "color" && fillMode !== "stretch") return canvas;
    const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
    ctx.globalCompositeOperation = "destination-over";
    if (fillMode === "color") {
      ctx.fillStyle = parseHexColor(fillColor);
      ctx.fillRect(0, 0, canvas.width, canvas.height);
    } else {
      ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
    }
    ctx.globalCompositeOperation = "source-over";
    return canvas;
}

/** `matte` resamples a mask: nothing is filled around it. */
export function transform(ctx: CanvasRenderingContext2D, W: number, node: ComfyNode, inputs: HTMLCanvasElement[] = [], frameIndex: number = 0, matte: boolean = false): HTMLCanvasElement {
    let source = inputs[0] ?? ctx.canvas;
    const pixels = proxyScale(source);
    const filter = normalizeFilterName(strAny(node, ["filter", "upscale_method", "interpolation", "transform_method"], "bilinear", frameIndex));

    // Third-party transform nodes: quarter turns and a pixel aspect ratio.
    const flipMethod = strAny(node, ["flip_method"], "", frameIndex);
    source = flipCanvas(source, flipMethod.startsWith("y"), flipMethod.startsWith("x"));
    const rotation = strAny(node, ["rotation"], "", frameIndex);
    source = rotateDiscrete(source, ["90", "180", "270"].findIndex((label) => rotation.startsWith(label)) + 1);
    const aspectRatio = numAny(node, ["aspect_ratio"], 1, frameIndex);
    if (Math.abs(aspectRatio - 1) > 0.0001) {
      const scaled = makeCanvas(source.width || 1, Math.max(1, Math.round((source.height || 1) * aspectRatio)));
      const sctx = scaled.getContext("2d", { willReadFrequently: true })!;
      setResampleMode(sctx, filter);
      sctx.drawImage(source, 0, 0, scaled.width, scaled.height);
      source = scaled;
    }

    const fillMode = strAny(node, ["fill_mode", "edge_mode"], "transparent", frameIndex);
    return applyTransform(source, {
      translate_x: numAny(node, ["translate_x", "x", "shift_x"], 0, frameIndex) * pixels,
      translate_y: numAny(node, ["translate_y", "y", "shift_y"], 0, frameIndex) * pixels,
      rotate_deg: numAny(node, ["rotate_deg", "rotate"], 0, frameIndex),
      scale: numAny(node, ["scale"], 1, frameIndex),
      scale_x: numAny(node, ["scale_x"], 1, frameIndex),
      scale_y: numAny(node, ["scale_y"], 1, frameIndex),
      skew_x: numAny(node, ["skew_x"], 0, frameIndex),
      skew_y: numAny(node, ["skew_y"], 0, frameIndex),
      pivot_x: numAny(node, ["pivot_x"], 0.5, frameIndex),
      pivot_y: numAny(node, ["pivot_y"], 0.5, frameIndex),
      flip: strAny(node, ["flip", "mirror"], "none", frameIndex).toLowerCase(),
      filter,
      expand: boolAny(node, ["expand"], false, frameIndex),
      fill_mode: matte && (fillMode === "color" || fillMode === "stretch") ? "transparent" : fillMode,
      fill_color: strAny(node, ["fill_color", "background_color", "color"], "#000000", frameIndex),
    });
}

export function cameraShake(ctx: CanvasRenderingContext2D, W: number, node: ComfyNode, inputs: HTMLCanvasElement[] = [], frameIndex: number = 0, matte: boolean = false): HTMLCanvasElement {
    const source = inputs[0] ?? ctx.canvas;
    const pixels = proxyScale(source);
    const translate = Math.max(0, numAny(node, ["translate_px"], 12, frameIndex)) * pixels;
    const rotate = Math.max(0, numAny(node, ["rotate_deg"], 1.5, frameIndex));
    const zoom = Math.max(0, numAny(node, ["zoom"], 0.03, frameIndex));
    const smoothing = numAny(node, ["smoothing"], 0.65, frameIndex);
    const frequency = Math.max(0.01, numAny(node, ["shake_frequency", "frequency"], 1, frameIndex));
    const seed = Math.max(0, Math.round(numAny(node, ["seed"], 12345, frameIndex)));
    const fillMode = strAny(node, ["fill_mode"], "mirror", frameIndex);
    return applyTransform(source, {
      translate_x: smoothShakeValue(seed + 11, frameIndex, 1, translate, smoothing, frequency),
      translate_y: smoothShakeValue(seed + 23, frameIndex, 2, translate, smoothing, frequency),
      rotate_deg: smoothShakeValue(seed + 37, frameIndex, 3, rotate, smoothing, frequency),
      scale: Math.max(0.01, 1 + smoothShakeValue(seed + 53, frameIndex, 4, zoom, smoothing, frequency)),
      filter: strAny(node, ["filter"], "bilinear", frameIndex),
      fill_mode: matte && (fillMode === "color" || fillMode === "stretch") ? "transparent" : fillMode,
      fill_color: strAny(node, ["fill_color"], "#000000", frameIndex),
    });
}
