import type { ComfyNode, CornerPinHandle } from "../../../types.js";
import { numAny, strAny } from "../../graph.js";
import { makeCanvas } from "../../renderer.js";
import { invertMatrix, multiply, readRaster, shrinkRaster, warpRaster, writeRaster } from "../../shared/raster.js";
import type { Matrix } from "../../shared/raster.js";
import { fillUncovered, samplingPadding } from "./transform.js";

export type Quad = Record<CornerPinHandle, { x: number; y: number }>;

/** Matrix sending the unit square to a quad, both in x right, y down order. */
function squareToQuad({ tl, tr, bl, br }: Quad): Matrix {
    const sumX = tl.x - tr.x + br.x - bl.x;
    const sumY = tl.y - tr.y + br.y - bl.y;
    const dx1 = tr.x - br.x;
    const dx2 = bl.x - br.x;
    const dy1 = tr.y - br.y;
    const dy2 = bl.y - br.y;
    const det = dx1 * dy2 - dx2 * dy1;
    const g = (sumX * dy2 - dx2 * sumY) / det;
    const h = (dx1 * sumY - sumX * dy1) / det;
    return [
      tr.x - tl.x + g * tr.x, bl.x - tl.x + h * bl.x, tl.x,
      tr.y - tl.y + g * tr.y, bl.y - tl.y + h * bl.y, tl.y,
      g, h, 1,
    ];
}

/** Pin the corners of `source` to `quad`, in output pixels. A degenerate quad gives an empty picture. */
export function warpCanvasToQuad(source: HTMLCanvasElement, width: number, height: number, quad: Quad, filter: string = "bilinear", fillMode: string = "transparent", supersample: number = 1): HTMLCanvasElement {
    const forward = multiply(squareToQuad(quad), [1 / source.width, 0, 0, 0, 1 / source.height, 0, 0, 0, 1]);
    const inverse = forward.every(Number.isFinite) ? invertMatrix(forward) : null;
    if (!inverse) return makeCanvas(width, height);
    // Depth is positive on the side of the horizon that holds the quad.
    const sign = inverse[6] * quad.tl.x + inverse[7] * quad.tl.y + inverse[8] < 0 ? -1 : 1;
    const scaled = multiply(inverse.map((value) => value * sign) as Matrix, [1 / supersample, 0, 0, 0, 1 / supersample, 0, 0, 0, 1]);
    const warped = warpRaster(readRaster(source), scaled, width * supersample, height * supersample, filter, samplingPadding(fillMode));
    return writeRaster(shrinkRaster(warped, width, height));
}

export function cornerPin(ctx: CanvasRenderingContext2D, W: number, node: ComfyNode, inputs: HTMLCanvasElement[] = [], frameIndex: number = 0, matte: boolean = false): HTMLCanvasElement {
    const source = inputs[0] ?? ctx.canvas;
    const { width, height } = source;
    const corner = (name: CornerPinHandle, x: number, y: number) => ({
      x: numAny(node, [`${name}_x`], x, frameIndex) * width,
      y: numAny(node, [`${name}_y`], y, frameIndex) * height,
    });
    const quad = { tl: corner("tl", 0, 0), tr: corner("tr", 1, 0), bl: corner("bl", 0, 1), br: corner("br", 1, 1) };
    const fillMode = strAny(node, ["fill_mode", "edge_mode"], "transparent", frameIndex);
    const supersample = Math.max(1, Math.min(4, Math.round(numAny(node, ["supersample"], 1, frameIndex))));
    const pinned = warpCanvasToQuad(source, width, height, quad, strAny(node, ["filter"], "bilinear", frameIndex), fillMode, supersample);
    return matte ? pinned : fillUncovered(pinned, source, fillMode, strAny(node, ["fill_color"], "#000000", frameIndex));
}
