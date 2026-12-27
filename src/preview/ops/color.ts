import type { ComfyNode } from "../../types.js";
import { boolAny, numAny, strAny, wAny } from "../graph.js";
import { applyEffectToCanvas, getCanvasDimensions, getImageData, makeCanvas, putImageData } from "../renderer.js";
import { applyCurve } from "../shared/curve.js";
import { gradePixel, resolveGrade } from "../shared/grade.js";
import type { GradeParams } from "../shared/grade.js";
import { boxRaster, diskRaster, gaussianRaster, linearToSrgb, luma, readRaster, surfaceRaster, writeRaster } from "../shared/raster.js";
import type { Raster } from "../shared/raster.js";
import { gradeWithWebGL } from "../shared/webgl-color.js";
import { proxyScale } from "../source.js";
import { renderMaskedEffectPreview, resolvePreviewMaskCanvas } from "./masks.js";
import { extractSplitChannelCanvas } from "./video.js";

export function clamp01(x: number): number {
    return Math.max(0, Math.min(1, x));
}

export function hexToRgb01(value: string): [number, number, number] {
    const hex = parseHexColor(value);
    return [
    parseInt(hex.slice(1, 3), 16) / 255,
    parseInt(hex.slice(3, 5), 16) / 255,
    parseInt(hex.slice(5, 7), 16) / 255,
    ];
}

export function parseHexColor(value: string): string {
    const raw = String(value || "").trim();
    if (/^#[0-9a-f]{6}$/i.test(raw)) return raw;
    if (/^#[0-9a-f]{3}$/i.test(raw)) {
    const chars = raw.slice(1).split("");
    return `#${chars.map((ch) => `${ch}${ch}`).join("")}`;
    }

    const rgb = raw.match(/^(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})$/);
    if (rgb) {
    const channels = rgb.slice(1, 4).map((part) => {
      const channel = Math.max(0, Math.min(255, parseInt(part, 10) || 0));
      return channel.toString(16).padStart(2, "0");
    });
    return `#${channels.join("")}`;
    }

    if (raw.toLowerCase() === "white") return "#ffffff";
    if (raw.toLowerCase() === "red") return "#ff0000";
    if (raw.toLowerCase() === "green") return "#00ff00";
    if (raw.toLowerCase() === "blue") return "#0000ff";
    return "#000000";
}

export function applyLevels(ctx: CanvasRenderingContext2D, W: number, H: number, inMin: number, inMax: number, gamma: number, outMin: number, outMax: number): void {
    const img = getImageData(ctx,W,H);
    const d = img.data;
    const ig = 1/Math.max(1e-3,gamma);
    for (let i=0;i<d.length;i+=4){
    for (let c=0;c<3;c++){
      let v = d[i+c]/255;
      v = (v - inMin) / Math.max(1e-6,(inMax - inMin));
      v = clamp01(v);
      v = Math.pow(v, ig);
      v = outMin + v*(outMax - outMin);
      d[i+c] = Math.round(clamp01(v)*255);
    }
    }

    putImageData(ctx,img);
}

export function applyHueSat(ctx: CanvasRenderingContext2D, W: number, H: number, hueDeg: number, sat: number, val: number): void {
    const img = getImageData(ctx,W,H);
    const d = img.data;
    const hue = (hueDeg % 360) * Math.PI/180;
    for (let i=0;i<d.length;i+=4){
    let r=d[i]/255, g=d[i+1]/255, b=d[i+2]/255;
    const max=Math.max(r,g,b), min=Math.min(r,g,b);
    const delta=max-min;
    let h0=0;
    if (delta>1e-6){
      if (max===r) h0=((g-b)/delta)%6;
      else if (max===g) h0=(b-r)/delta+2;
      else h0=(r-g)/delta+4;
      h0 *= Math.PI/3;
    }
    let s0 = max===0?0:delta/max;
    let v0 = max;

    h0 += hue;
    s0 = clamp01(s0*sat);
    v0 = clamp01(v0*val);

    const c=v0*s0;
    const x=c*(1-Math.abs(((h0/(Math.PI/3))%2)-1));
    const m=v0-c;
    let rp=0,gp=0,bp=0;
    const hh=((h0%(2*Math.PI))+2*Math.PI)%(2*Math.PI);
    const sector=Math.floor(hh/(Math.PI/3));
    switch(sector){
      case 0: rp=c; gp=x; bp=0; break;
      case 1: rp=x; gp=c; bp=0; break;
      case 2: rp=0; gp=c; bp=x; break;
      case 3: rp=0; gp=x; bp=c; break;
      case 4: rp=x; gp=0; bp=c; break;
      case 5: rp=c; gp=0; bp=x; break;
    }
    d[i]=Math.round(clamp01(rp+m)*255);
    d[i+1]=Math.round(clamp01(gp+m)*255);
    d[i+2]=Math.round(clamp01(bp+m)*255);
    }

    putImageData(ctx,img);
}

export function applyUnsharp(ctx: CanvasRenderingContext2D, W: number, H: number, amount: number = 1.0): void {
    const tmp = document.createElement("canvas");
    tmp.width=W;
    tmp.height=H;
    const tctx = tmp.getContext("2d", { willReadFrequently: true })!;
    tctx.filter="blur(2px)";
    tctx.drawImage(ctx.canvas,0,0);
    tctx.filter="none";
    const o = getImageData(ctx,W,H);
    const b = tctx.getImageData(0,0,W,H);
    const d = o.data, bd = b.data;
    const a = Math.max(0,amount);
    for (let i=0;i<d.length;i+=4){
    d[i]=Math.max(0,Math.min(255,d[i]+a*(d[i]-bd[i])));
    d[i+1]=Math.max(0,Math.min(255,d[i+1]+a*(d[i+1]-bd[i+1])));
    d[i+2]=Math.max(0,Math.min(255,d[i+2]+a*(d[i+2]-bd[i+2])));
    }

    putImageData(ctx,o);
}

export function applyDesaturate(ctx: CanvasRenderingContext2D, W: number, H: number, factor: number = 1): void {
    const img = getImageData(ctx, W, H);
    const d = img.data;
    const amount = clamp01(factor);
    for (let i = 0; i < d.length; i += 4) {
    const r = d[i] / 255;
    const g = d[i + 1] / 255;
    const b = d[i + 2] / 255;
    const l = luma(r, g, b);
    d[i] = Math.round(clamp01(r * (1 - amount) + l * amount) * 255);
    d[i + 1] = Math.round(clamp01(g * (1 - amount) + l * amount) * 255);
    d[i + 2] = Math.round(clamp01(b * (1 - amount) + l * amount) * 255);
    }

    putImageData(ctx, img);
}

export function parseKeyColors(value: string | null | undefined): Array<[number, number, number]> {
    const raw = String(value ?? "").trim();
    if (!raw) return [];
    try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const out: Array<[number, number, number]> = [];
    for (const item of parsed) {
      if (typeof item === "string") out.push(hexToRgb01(item));
    }
    return out;
    } catch {
    return [];
    }
}

/** Distance to the closest key color, or luma. */
function keyDistance(r: number, g: number, b: number, mode: string, keys: Array<[number, number, number]>): number {
    if (mode === "luma") return luma(r, g, b);
    const y = luma(r, g, b);
    let nearest = Infinity;
    for (const [kr, kg, kb] of keys) {
      const ky = luma(kr, kg, kb);
      nearest = Math.min(nearest, mode === "chroma"
        ? Math.hypot((b - y - kb + ky) / 1.8556, (r - y - kr + ky) / 1.5748)
        : Math.hypot(r - kr, g - kg, b - kb) / Math.sqrt(3));
    }
    return nearest;
}

/** Dilate the alpha channel in a square, or erode it when `pixels` is negative. */
export function growMatte(matte: Raster, pixels: number): void {
    const radius = Math.round(Math.abs(pixels));
    if (radius === 0) return;
    const { width, height, data } = matte;
    const pick = pixels > 0 ? Math.max : Math.min;
    for (const horizontal of [true, false]) {
      const length = horizontal ? width : height;
      const step = (horizontal ? 1 : width) * 4;
      const line = new Float32Array(length);
      for (let row = 0; row < (horizontal ? height : width); row++) {
        const start = row * (horizontal ? width : 1) * 4 + 3;
        for (let i = 0; i < length; i++) line[i] = data[start + i * step];
        for (let i = 0; i < length; i++) {
          let value = line[i];
          for (let k = Math.max(0, i - radius); k <= Math.min(length - 1, i + radius); k++) value = pick(value, line[k]);
          data[start + i * step] = value;
        }
      }
    }
}

export function renderKeyerCanvases(node: ComfyNode, source: HTMLCanvasElement, rawMask: HTMLCanvasElement | null, frameIndex: number): { image: HTMLCanvasElement; mask: HTMLCanvasElement } {
    const pixels = proxyScale(source);
    const mode = strAny(node, ["mode"], "color", frameIndex);
    const picked = parseKeyColors(strAny(node, ["key_colors"], "", frameIndex));
    const keys = picked.length > 0 ? picked : [hexToRgb01(strAny(node, ["key_color"], "#00ff00", frameIndex))];
    const tolerance = numAny(node, ["tolerance"], 0.25, frameIndex);
    const softness = Math.max(1e-4, numAny(node, ["softness"], 0.1, frameIndex));
    const gain = numAny(node, ["gain"], 1, frameIndex);
    const black = numAny(node, ["clip_black"], 0, frameIndex);
    const range = Math.max(1e-6, numAny(node, ["clip_white"], 1, frameIndex) - black);
    const invertKey = boolAny(node, ["invert"], false, frameIndex);
    const despill = mode === "luma" ? 0 : numAny(node, ["despill"], 0, frameIndex);
    const despillMode = strAny(node, ["despill_mode"], "average", frameIndex);
    const view = strAny(node, ["output"], "straight", frameIndex);

    const picture = readRaster(source, { premultiply: false });
    const { data } = picture;
    let matte: Raster = { width: picture.width, height: picture.height, data: new Float32Array(data.length) };
    for (let i = 0; i < data.length; i += 4) {
      const t = clamp01((keyDistance(data[i], data[i + 1], data[i + 2], mode, keys) - tolerance) / softness);
      matte.data[i + 3] = clamp01((clamp01(t * t * (3 - 2 * t) * gain) - black) / range);
    }
    growMatte(matte, numAny(node, ["grow"], 0, frameIndex) * pixels);
    matte = gaussianRaster(matte, Math.round(numAny(node, ["blur"], 0, frameIndex)) * pixels / 3);

    const garbage = resolvePreviewMaskCanvas(node, source, rawMask, frameIndex);
    const garbageData = garbage ? readRaster(garbage).data : null;
    const screen = keys[0].indexOf(Math.max(...keys[0]));
    const [first, second] = [0, 1, 2].filter((channel) => channel !== screen);
    for (let i = 0; i < data.length; i += 4) {
      let value = invertKey ? 1 - matte.data[i + 3] : matte.data[i + 3];
      if (garbageData) value *= garbageData[i + 3];
      value *= data[i + 3];
      if (despill > 0) {
        const a = data[i + first];
        const b = data[i + second];
        const limit = despillMode === "max" ? Math.max(a, b) : despillMode === "min" ? Math.min(a, b) : (a + b) / 2;
        data[i + screen] += Math.min(0, limit - data[i + screen]) * despill;
      }
      for (let c = 0; c < 3; c++) {
        matte.data[i + c] = value;
        if (view === "premultiplied") data[i + c] *= value;
        else if (view === "matte") data[i + c] = value;
      }
      matte.data[i + 3] = value;
      // A premultiplied picture is shown as it looks: on black.
      data[i + 3] = view === "straight" ? value : 1;
    }
    return { image: writeRaster(picture, { premultiplied: false }), mask: writeRaster(matte) };
}

const GRADE_WIDGETS = ["blackpoint", "whitepoint", "lift", "gain", "multiply", "offset", "exposure", "brightness", "temperature", "tint", "contrast", "saturation", "vibrance", "hue", "gamma"];

export function applyGrade(source: HTMLCanvasElement, params: GradeParams, encoded: boolean = true): HTMLCanvasElement {
    const output = makeCanvas(source.width, source.height);
    const octx = output.getContext("2d", { willReadFrequently: true })!;
    const image = source.getContext("2d", { willReadFrequently: true })!.getImageData(0, 0, source.width, source.height);
    const grade = resolveGrade(params);
    if (gradeWithWebGL(octx, image, grade, encoded)) return output;
    const picture = readRaster(source, { linear: encoded, premultiply: false }).data;
    for (let i = 0; i < picture.length; i += 4) {
      const graded = gradePixel(grade, [picture[i], picture[i + 1], picture[i + 2]]);
      for (let c = 0; c < 3; c++) image.data[i + c] = Math.round((encoded ? linearToSrgb(graded[c]) : graded[c]) * 255);
    }
    octx.putImageData(image, 0, 0);
    return output;
}

export function colorAjust(ctx: CanvasRenderingContext2D, W: number, node: ComfyNode, inputs: HTMLCanvasElement[] = [], frameIndex: number = 0): HTMLCanvasElement {
    const params: GradeParams = {};
    for (const widget of node.widgets ?? []) {
      const name = String(widget.name ?? "");
      if (!GRADE_WIDGETS.includes(name.replace(/^(shadows|midtones|highlights)_/, "")) && !/^(shadows|midtones|highlights)_(hue|amount)$/.test(name)) continue;
      params[name] = numAny(node, [name], /(gamma|gain|multiply|whitepoint)$/.test(name) ? 1 : 0, frameIndex);
    }
    params.hue ??= numAny(node, ["hue_deg"], 0, frameIndex);
    params.saturation ??= numAny(node, ["sat"], 0, frameIndex);
    return renderMaskedEffectPreview(node, inputs[0] ?? ctx.canvas, inputs[1] ?? null, (source) => {
      const graded = applyGrade(source, params, strAny(node, ["input_space"], "srgb", frameIndex) !== "linear");
      applyCurve(graded.getContext("2d", { willReadFrequently: true })!, graded.width, graded.height, wAny(node, ["curve"])?.value);
      return graded;
    }, frameIndex);
}

export function blur(ctx: CanvasRenderingContext2D, W: number, node: ComfyNode, inputs: HTMLCanvasElement[] = [], frameIndex: number = 0): HTMLCanvasElement {
    const source = inputs[0] ?? ctx.canvas;
    const pixels = proxyScale(source);
    const type = strAny(node, ["blur_type"], "gaussian", frameIndex);
    const radius = Math.max(0, Math.round(numAny(node, ["radius", "blur", "blur_radius"], 0, frameIndex)));
    const sigma = numAny(node, ["sigma"], 0, frameIndex);
    const linear = type !== "surface" && strAny(node, ["working_space"], "srgb", frameIndex) === "linear";
    if (radius === 0) return source;
    return renderMaskedEffectPreview(node, source, inputs[1] ?? null, () => {
      const picture = readRaster(source, { linear });
      const blurred = type === "box" ? boxRaster(picture, Math.round(radius * pixels))
        : type === "defocus" ? diskRaster(picture, radius * pixels)
        : type === "surface" ? surfaceRaster(picture, Math.min(16, radius) * pixels, sigma > 0 ? sigma : 0.15)
        : gaussianRaster(picture, (sigma > 0 ? sigma : radius / 3) * pixels);
      return writeRaster(blurred, { linear });
    }, frameIndex);
}

const CHANNEL_SOURCES: Record<string, string> = { red: "r", green: "g", blue: "b", alpha: "a", luminance: "luma" };

/** Channel node: shuffled image, or one channel as grey with that channel as alpha for its mask output. */
export function renderChannelCanvas(node: ComfyNode, source: HTMLCanvasElement, rawMask: HTMLCanvasElement | null, frameIndex: number, asMask: boolean): HTMLCanvasElement {
    const shuffle = strAny(node, ["mode"], "extract", frameIndex).toLowerCase() === "shuffle";
    const channel = strAny(node, ["channel"], "Red", frameIndex);
    const names = (shuffle ? ["r", "g", "b", "a"].map((name) => strAny(node, [`out_${name}`], name, frameIndex)) : [channel, channel, channel, asMask ? channel : "one"])
      .map((name) => CHANNEL_SOURCES[name.toLowerCase()] ?? name.toLowerCase());
    if (names.includes("mask") && !rawMask) throw new Error("ImageOps Channel: 'Mask' is selected as a source but no mask is connected.");
    const matte = rawMask ? resolvePreviewMaskCanvas(node, source, rawMask, frameIndex) : null;
    const matteData = matte ? readRaster(matte).data : null;
    const { width, height, data } = readRaster(source, { premultiply: false });
    const out = new Float32Array(data.length);
    for (let i = 0; i < data.length; i += 4) {
      for (let c = 0; c < 4; c++) {
        const name = names[c];
        const index = "rgba".indexOf(name);
        out[i + c] = name === "luma" ? luma(data[i], data[i + 1], data[i + 2])
          : name === "one" ? 1
          : name === "zero" ? 0
          : name === "mask" ? matteData![i + 3]
          : data[i + Math.max(0, index)];
      }
      if (asMask) out[i] = out[i + 1] = out[i + 2] = 1;
    }
    return writeRaster({ width, height, data: out }, { premultiplied: false });
}

export function channel(ctx: CanvasRenderingContext2D, W: number, node: ComfyNode, outputSlot?: number | null, inputs: HTMLCanvasElement[] = [], frameIndex: number = 0): HTMLCanvasElement {
    const source = inputs[0] ?? ctx.canvas;
    if (!wAny(node, ["channel"]) && outputSlot != null) return extractSplitChannelCanvas(source, outputSlot, strAny(node, ["mode"], "RGBA", frameIndex));
    return renderChannelCanvas(node, source, inputs[1] ?? null, frameIndex, false);
}

export function invert(ctx: CanvasRenderingContext2D, W: number, node: ComfyNode, inputs: HTMLCanvasElement[] = [], frameIndex: number = 0): HTMLCanvasElement {
    const invertAlpha = boolAny(node, ["invert_alpha"], false, frameIndex);
    return renderMaskedEffectPreview(node, inputs[0] ?? ctx.canvas, inputs[1] ?? null, (source) => mapPixels(source, (value, c) => (c < 3 || invertAlpha ? 255 - value : value)), frameIndex);
}

export function clamp(ctx: CanvasRenderingContext2D, W: number, node: ComfyNode, inputs: HTMLCanvasElement[] = [], frameIndex: number = 0): HTMLCanvasElement {
    const bounds = [numAny(node, ["min_v", "min"], 0, frameIndex) * 255, numAny(node, ["max_v", "max"], 1, frameIndex) * 255];
    const low = Math.min(...bounds);
    const high = Math.max(...bounds);
    return renderMaskedEffectPreview(node, inputs[0] ?? ctx.canvas, inputs[1] ?? null, (source) => mapPixels(source, (value, c) => (c < 3 ? Math.max(low, Math.min(high, value)) : value)), frameIndex);
}

function mapPixels(source: HTMLCanvasElement, map: (value: number, channel: number) => number): HTMLCanvasElement {
    return applyEffectToCanvas(source, (ctx, width, height) => {
      const image = ctx.getImageData(0, 0, width, height);
      for (let i = 0; i < image.data.length; i++) image.data[i] = map(image.data[i], i & 3);
      ctx.putImageData(image, 0, 0);
    });
}

export function levels(ctx: CanvasRenderingContext2D, W: number, node: ComfyNode, _opts?: any): void {
    const { width, height } = getCanvasDimensions(ctx);
    applyLevels(ctx,width,height,
      numAny(node, ["in_min", "min"], 0),
      numAny(node, ["in_max", "max"], 1),
      numAny(node, ["gamma", "mid"], 1),
      numAny(node, ["out_min"], 0),
      numAny(node, ["out_max"], 1),
    );
  }

export function hueSat(ctx: CanvasRenderingContext2D, W: number, node: ComfyNode, _opts?: any): void {
    const { width, height } = getCanvasDimensions(ctx);
    applyHueSat(ctx,width,height,
      numAny(node, ["hue_deg", "hue"], 0),
      numAny(node, ["saturation", "sat"], 1),
      numAny(node, ["value", "val"], 1),
    );
  }

export function sharpen(ctx: CanvasRenderingContext2D, W: number, node: ComfyNode): void {
    const { width, height } = getCanvasDimensions(ctx);
    applyUnsharp(ctx,width,height, numAny(node,["amount", "strength", "factor"],1));
  }

export function desaturate(ctx: CanvasRenderingContext2D, W: number, node: ComfyNode): void {
    const { width, height } = getCanvasDimensions(ctx);
    const factor = numAny(node, ["factor", "amount"], 1);
    applyDesaturate(ctx, width, height, factor);
  }

export const colorOps = { colorAjust, colorCorrect: colorAjust, levels, hueSat, desaturate, invert, clamp, channel, sharpen, blur };
