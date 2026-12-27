import type { ComfyNode } from "../../../types.js";
import { boolAny, numAny, strAny } from "../../graph.js";
import { rasterOf, readRaster, sampleRaster, writeRaster } from "../../shared/raster.js";
import type { Padding } from "../../shared/raster.js";
import { proxyScale } from "../../source.js";
import { fitCanvas } from "./canvas-basics.js";

export interface LensParams {
    mode?: string;
    strength?: number;
    invert?: boolean;
    k1?: number;
    k2?: number;
    yaw?: number;
    pitch?: number;
    filter?: string;
    edge_mode?: string;
}

const INVERSE_MODES: Record<string, string> = { fisheye: "defisheye", defisheye: "fisheye", latlong: "unlatlong", unlatlong: "latlong" };
const EPS = 1e-6;

/** Source position in [-1, 1] for an output position, or null where nothing is visible. Port of nodes/core/lens.py. */
export function lensProjection(aspect: number, params: LensParams): (x: number, y: number) => [number, number] | null {
    const { strength = 1, invert = false, k1 = 0, k2 = 0 } = params;
    let mode = params.mode ?? "spherize";
    if (invert) mode = INVERSE_MODES[mode] ?? mode;

    if (mode === "latlong" || mode === "unlatlong") {
      const halfFov = Math.tan(Math.max(1, Math.min(170, strength * 90)) * Math.PI / 360);
      const yaw = (params.yaw ?? 0) * Math.PI / 180;
      const pitch = (params.pitch ?? 0) * Math.PI / 180;
      const cos = Math.cos(pitch);
      const sin = Math.sin(pitch);
      if (mode === "latlong") {
        return (x, y) => {
          const dx = x * halfFov;
          const dy = y * halfFov / aspect * cos - sin;
          const dz = y * halfFov / aspect * sin + cos;
          const turn = 2 * Math.PI;
          const longitude = ((((Math.atan2(dx, dz) + yaw + Math.PI) % turn) + turn) % turn) - Math.PI;
          return [longitude / Math.PI, Math.atan2(dy, Math.hypot(dx, dz)) / (Math.PI / 2)];
        };
      }
      return (x, y) => {
        const longitude = x * Math.PI - yaw;
        const latitude = y * Math.PI / 2;
        const dy = Math.sin(latitude);
        const dz = Math.cos(latitude) * Math.cos(longitude);
        const depth = dz * cos - dy * sin;
        if (depth <= EPS) return null;
        const sx = Math.cos(latitude) * Math.sin(longitude) / depth / halfFov;
        const sy = (dy * cos + dz * sin) / depth / halfFov * aspect;
        return Math.abs(sx) <= 1 && Math.abs(sy) <= 1 ? [sx, sy] : null;
      };
    }

    const unit = mode === "spherize" ? Math.min(aspect, 1) : Math.hypot(aspect, 1);
    const halfAngle = Math.min(strength * Math.PI / 4, 85 * Math.PI / 180);
    const sourceRadius = (r: number): number => {
      if (mode === "spherize") {
        if (r >= 1) return r;
        const curve = invert ? Math.sin(r * Math.PI / 2) : Math.asin(r) / (Math.PI / 2);
        return r + (curve - r) * strength;
      }
      if (mode === "lens") {
        if (!invert) return r * (1 + k1 * r ** 2 + k2 * r ** 4);
        let source = r;
        for (let i = 0; i < 8; i++) source = r / Math.max(0.1, 1 + k1 * source ** 2 + k2 * source ** 4);
        return source;
      }
      if (halfAngle < 1e-4) return r;
      return mode === "fisheye"
        ? Math.tan(Math.min(1.5, r * halfAngle)) / Math.tan(halfAngle)
        : Math.atan(r * Math.tan(halfAngle)) / halfAngle;
    };
    return (x, y) => {
      const r = Math.hypot(x * aspect, y) / unit;
      const scale = r > EPS ? sourceRadius(r) / r : 1;
      return [x * scale, y * scale];
    };
}

export function applySpherize(source: HTMLCanvasElement, params: LensParams, width: number = source.width, height: number = source.height): HTMLCanvasElement {
    const input = readRaster(source);
    const out = rasterOf(width, height);
    const project = lensProjection(width / height, params);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const position = project((x + 0.5) * 2 / width - 1, (y + 0.5) * 2 / height - 1);
        if (!position) continue;
        sampleRaster(
          input, (position[0] + 1) * input.width / 2, (position[1] + 1) * input.height / 2,
          params.filter ?? "bilinear", (params.edge_mode ?? "zeros") as Padding, out.data, (y * width + x) * 4,
        );
      }
    }
    return writeRaster(out);
}

export function spherize(ctx: CanvasRenderingContext2D, W: number, node: ComfyNode, inputs: HTMLCanvasElement[] = [], frameIndex: number = 0): HTMLCanvasElement {
    let source = inputs[0] ?? ctx.canvas;
    const mode = strAny(node, ["mode"], "spherize", frameIndex);
    let { width, height } = source;
    if (strAny(node, ["size_mode"], "from_input", frameIndex) === "custom") {
      const pixels = proxyScale(source);
      width = Math.max(1, Math.round(numAny(node, ["width"], 512, frameIndex) * pixels));
      height = Math.max(1, Math.round(numAny(node, ["height"], 512, frameIndex) * pixels));
      if (mode !== "latlong" && mode !== "unlatlong") source = fitCanvas(source, width, height);
    }
    return applySpherize(source, {
      mode,
      strength: numAny(node, ["strength"], 1, frameIndex),
      invert: boolAny(node, ["invert"], false, frameIndex),
      filter: strAny(node, ["filter"], "bilinear", frameIndex),
      edge_mode: strAny(node, ["edge_mode"], "border", frameIndex),
      k1: numAny(node, ["k1"], 0, frameIndex),
      k2: numAny(node, ["k2"], 0, frameIndex),
      yaw: numAny(node, ["yaw"], 0, frameIndex),
      pitch: numAny(node, ["pitch"], 0, frameIndex),
    }, width, height);
}
