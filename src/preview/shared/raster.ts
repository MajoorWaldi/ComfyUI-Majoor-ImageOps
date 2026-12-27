// Float RGBA pixels for the previews that follow the backend maths.
// Same conventions as nodes/core/sampling.py: the image spans [0, W] x [0, H], pixel i is
// centered at i + 0.5, and colors are premultiplied while they are resampled.
import { makeCanvas } from "../renderer.js";

export interface Raster {
  width: number;
  height: number;
  data: Float32Array;
}

export type Matrix = [number, number, number, number, number, number, number, number, number];
export type Padding = "zeros" | "border" | "reflection";

const SRGB_TO_LINEAR = new Float32Array(256);
for (let i = 0; i < 256; i++) SRGB_TO_LINEAR[i] = srgbToLinear(i / 255);

export function srgbToLinear(value: number): number {
  return value <= 0.04045 ? value / 12.92 : Math.pow((value + 0.055) / 1.055, 2.4);
}

export function linearToSrgb(value: number): number {
  return value <= 0.0031308 ? value * 12.92 : 1.055 * Math.pow(value, 1 / 2.4) - 0.055;
}

export function rasterOf(width: number, height: number): Raster {
  return { width, height, data: new Float32Array(width * height * 4) };
}

export function readRaster(canvas: HTMLCanvasElement, { linear = false, premultiply = true } = {}): Raster {
  const raster = rasterOf(canvas.width || 1, canvas.height || 1);
  const pixels = canvas.getContext("2d", { willReadFrequently: true })!.getImageData(0, 0, raster.width, raster.height).data;
  const { data } = raster;
  for (let i = 0; i < data.length; i += 4) {
    const alpha = pixels[i + 3] / 255;
    const weight = premultiply ? alpha : 1;
    for (let c = 0; c < 3; c++) data[i + c] = (linear ? SRGB_TO_LINEAR[pixels[i + c]] : pixels[i + c] / 255) * weight;
    data[i + 3] = alpha;
  }
  return raster;
}

export function writeRaster(raster: Raster, { linear = false, premultiplied = true } = {}): HTMLCanvasElement {
  const canvas = makeCanvas(raster.width, raster.height);
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  const image = ctx.createImageData(raster.width, raster.height);
  const { data } = raster;
  for (let i = 0; i < data.length; i += 4) {
    const alpha = Math.min(1, Math.max(0, data[i + 3]));
    const weight = premultiplied ? (data[i + 3] > 1e-6 ? 1 / data[i + 3] : 0) : 1;
    for (let c = 0; c < 3; c++) {
      const value = data[i + c] * weight;
      image.data[i + c] = Math.round((linear ? linearToSrgb(Math.max(0, value)) : value) * 255);
    }
    image.data[i + 3] = Math.round(alpha * 255);
  }
  ctx.putImageData(image, 0, 0);
  return canvas;
}

function reflect(value: number, size: number): number {
  const period = size * 2;
  const wrapped = (((value + 0.5) % period) + period) % period;
  return Math.min(size - 1, Math.max(0, (wrapped > size ? period - wrapped : wrapped) - 0.5));
}

function cubicWeight(distance: number): number {
  const d = Math.abs(distance);
  if (d <= 1) return (1.25 * d - 2.25) * d * d + 1;
  return d < 2 ? ((-0.75 * d + 3.75) * d - 6) * d + 3 : 0;
}

/** Read `source` at pixel position x, y into `out` at `offset`, like torch grid_sample. */
export function sampleRaster(source: Raster, x: number, y: number, filter: string, padding: Padding, out: Float32Array, offset: number): void {
  const { width, height, data } = source;
  let px = x - 0.5;
  let py = y - 0.5;
  out[offset] = out[offset + 1] = out[offset + 2] = out[offset + 3] = 0;
  if (!Number.isFinite(px) || !Number.isFinite(py)) return;
  const cubic = filter === "bicubic";
  if (padding === "zeros") {
    if (px <= -2 || py <= -2 || px >= width + 1 || py >= height + 1) return;
  } else if (!cubic) {
    px = padding === "border" ? Math.min(width - 1, Math.max(0, px)) : reflect(px, width);
    py = padding === "border" ? Math.min(height - 1, Math.max(0, py)) : reflect(py, height);
  }
  if (filter === "nearest") {
    const ix = Math.round(px);
    const iy = Math.round(py);
    if (ix < 0 || iy < 0 || ix >= width || iy >= height) return;
    const index = (iy * width + ix) * 4;
    for (let c = 0; c < 4; c++) out[offset + c] = data[index + c];
    return;
  }

  const x0 = Math.floor(px);
  const y0 = Math.floor(py);
  const first = cubic ? -1 : 0;
  const last = cubic ? 2 : 1;
  for (let j = first; j <= last; j++) {
    let iy = y0 + j;
    const wy = cubic ? cubicWeight(py - iy) : 1 - Math.abs(py - iy);
    if (wy === 0) continue;
    if (iy < 0 || iy >= height) {
      if (padding === "zeros") continue;
      iy = padding === "border" ? Math.min(height - 1, Math.max(0, iy)) : reflect(iy, height);
    }
    for (let i = first; i <= last; i++) {
      let ix = x0 + i;
      const weight = wy * (cubic ? cubicWeight(px - ix) : 1 - Math.abs(px - ix));
      if (weight === 0) continue;
      if (ix < 0 || ix >= width) {
        if (padding === "zeros") continue;
        ix = padding === "border" ? Math.min(width - 1, Math.max(0, ix)) : reflect(ix, width);
      }
      const index = (iy * width + ix) * 4;
      out[offset] += data[index] * weight;
      out[offset + 1] += data[index + 1] * weight;
      out[offset + 2] += data[index + 2] * weight;
      out[offset + 3] += data[index + 3] * weight;
    }
  }
}

export function multiply(a: Matrix, b: Matrix): Matrix {
  const out = [0, 0, 0, 0, 0, 0, 0, 0, 0] as Matrix;
  for (let row = 0; row < 3; row++) {
    for (let column = 0; column < 3; column++) {
      for (let k = 0; k < 3; k++) out[row * 3 + column] += a[row * 3 + k] * b[k * 3 + column];
    }
  }
  return out;
}

export function invertMatrix(m: Matrix): Matrix | null {
  const [a, b, c, d, e, f, g, h, i] = m;
  const det = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g);
  if (Math.abs(det) < 1e-12) return null;
  return [
    (e * i - f * h) / det, (c * h - b * i) / det, (b * f - c * e) / det,
    (f * g - d * i) / det, (a * i - c * g) / det, (c * d - a * f) / det,
    (d * h - e * g) / det, (b * g - a * h) / det, (a * e - b * d) / det,
  ];
}

/** Warp premultiplied pixels by the matrix mapping output positions to source positions. */
export function warpRaster(source: Raster, inverse: Matrix, width: number, height: number, filter: string, padding: Padding): Raster {
  if (filter !== "nearest") {
    const smallWidth = Math.max(1, Math.round(source.width / Math.max(1, Math.hypot(inverse[0], inverse[3]))));
    const smallHeight = Math.max(1, Math.round(source.height / Math.max(1, Math.hypot(inverse[1], inverse[4]))));
    if (smallWidth !== source.width || smallHeight !== source.height) {
      inverse = multiply([smallWidth / source.width, 0, 0, 0, smallHeight / source.height, 0, 0, 0, 1], inverse);
      source = shrinkRaster(source, smallWidth, smallHeight);
    }
  }
  const out = rasterOf(width, height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const px = x + 0.5;
      const py = y + 0.5;
      const depth = inverse[6] * px + inverse[7] * py + inverse[8];
      if (depth <= 1e-8) continue;
      sampleRaster(
        source, (inverse[0] * px + inverse[1] * py + inverse[2]) / depth, (inverse[3] * px + inverse[4] * py + inverse[5]) / depth,
        filter, padding, out.data, (y * width + x) * 4,
      );
    }
  }
  return out;
}

/** Anti-aliased downscale: a triangle filter as wide as the reduction. */
export function shrinkRaster(source: Raster, width: number, height: number): Raster {
  return shrinkAxis(shrinkAxis(source, width, true), height, false);
}

function shrinkAxis(source: Raster, size: number, horizontal: boolean): Raster {
  const length = horizontal ? source.width : source.height;
  if (size === length) return source;
  const out = horizontal ? rasterOf(size, source.height) : rasterOf(source.width, size);
  const lines = horizontal ? source.height : source.width;
  const ratio = length / size;
  const support = Math.max(1, ratio);
  for (let target = 0; target < size; target++) {
    const center = (target + 0.5) * ratio;
    const from = Math.max(0, Math.floor(center - support + 0.5));
    const to = Math.min(length, Math.floor(center + support + 0.5));
    const weights: number[] = [];
    let total = 0;
    for (let k = from; k < to; k++) {
      const weight = Math.max(0, 1 - Math.abs(k + 0.5 - center) / support);
      weights.push(weight);
      total += weight;
    }
    for (let line = 0; line < lines; line++) {
      const outIndex = (horizontal ? line * size + target : target * out.width + line) * 4;
      for (let k = from; k < to; k++) {
        const weight = weights[k - from] / total;
        const index = (horizontal ? line * length + k : k * source.width + line) * 4;
        for (let c = 0; c < 4; c++) out.data[outIndex + c] += source.data[index + c] * weight;
      }
    }
  }
  return out;
}

/** Index of the pixel read at `position`: mirrored past the edges, or repeated when the reach is wider than the picture. */
function edgeIndex(position: number, length: number, reach: number): number {
  if (reach >= length) return Math.min(length - 1, Math.max(0, position));
  if (position < 0) return -position;
  return position < length ? position : 2 * length - 2 - position;
}

/** Separable convolution of all channels. `weights` is odd-sized. */
function convolve(source: Raster, weights: Float32Array): Raster {
  const radius = (weights.length - 1) / 2;
  let current = source;
  for (const horizontal of [true, false]) {
    const { width, height, data } = current;
    const out = rasterOf(width, height);
    const length = horizontal ? width : height;
    const lines = horizontal ? height : width;
    const step = (horizontal ? 1 : width) * 4;
    const lineStep = (horizontal ? width : 1) * 4;
    for (let line = 0; line < lines; line++) {
      const start = line * lineStep;
      for (let position = 0; position < length; position++) {
        let r = 0, g = 0, b = 0, a = 0;
        for (let k = -radius; k <= radius; k++) {
          const index = start + edgeIndex(position + k, length, radius) * step;
          const weight = weights[k + radius];
          r += data[index] * weight;
          g += data[index + 1] * weight;
          b += data[index + 2] * weight;
          a += data[index + 3] * weight;
        }
        const target = start + position * step;
        out.data[target] = r;
        out.data[target + 1] = g;
        out.data[target + 2] = b;
        out.data[target + 3] = a;
      }
    }
    current = out;
  }
  return current;
}

export function gaussianRaster(source: Raster, sigma: number): Raster {
  if (sigma <= 0.01) return source;
  // Wide blurs run on a reduced copy: the lost detail is far below sigma.
  const reduction = Math.min(16, Math.max(1, Math.floor(sigma / 3)), source.width, source.height);
  if (reduction > 1) {
    const small = shrinkRaster(source, Math.ceil(source.width / reduction), Math.ceil(source.height / reduction));
    const prefilter = (reduction * reduction) / 3;
    const blurred = gaussianRaster(small, Math.sqrt(Math.max(0.01, sigma * sigma - prefilter)) / reduction);
    return warpRaster(blurred, [blurred.width / source.width, 0, 0, 0, blurred.height / source.height, 0, 0, 0, 1], source.width, source.height, "bilinear", "border");
  }
  const radius = Math.max(1, Math.ceil(sigma * 3));
  const weights = new Float32Array(radius * 2 + 1);
  let total = 0;
  for (let k = -radius; k <= radius; k++) total += weights[k + radius] = Math.exp(-(k * k) / (2 * sigma * sigma));
  for (let k = 0; k < weights.length; k++) weights[k] /= total;
  return convolve(source, weights);
}

/** Moving average of `radius` pixels on each side. */
export function boxRaster(source: Raster, radius: number): Raster {
  if (radius < 1) return source;
  let current = source;
  const size = radius * 2 + 1;
  for (const horizontal of [true, false]) {
    const { width, height, data } = current;
    const out = rasterOf(width, height);
    const length = horizontal ? width : height;
    const step = (horizontal ? 1 : width) * 4;
    const lineStep = (horizontal ? width : 1) * 4;
    for (let line = 0; line < (horizontal ? height : width); line++) {
      for (let c = 0; c < 4; c++) {
        const start = line * lineStep + c;
        const at = (position: number) => data[start + edgeIndex(position, length, radius) * step];
        let sum = 0;
        for (let k = -radius; k <= radius; k++) sum += at(k);
        for (let position = 0; position < length; position++) {
          out.data[start + position * step] = sum / size;
          if (position < length - 1) sum += at(position + radius + 1) - at(position - radius);
        }
      }
    }
    current = out;
  }
  return current;
}

/** Lens disk. Wide disks run on a reduced copy. */
export function diskRaster(source: Raster, radius: number): Raster {
  if (radius < 0.5) return source;
  const reduction = Math.min(Math.max(1, radius / 4), source.width, source.height);
  const small = shrinkRaster(source, Math.ceil(source.width / reduction), Math.ceil(source.height / reduction));
  const { width, height, data } = small;
  const reach = radius / reduction;
  const edge = Math.ceil(reach);
  const taps: Array<[number, number, number]> = [];
  let total = 0;
  for (let dy = -edge; dy <= edge; dy++) {
    for (let dx = -edge; dx <= edge; dx++) {
      const weight = 1 - Math.min(1, Math.max(0, Math.hypot(dx, dy) - reach));
      if (weight <= 0) continue;
      taps.push([dx, dy, weight]);
      total += weight;
    }
  }
  const out = rasterOf(width, height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const target = (y * width + x) * 4;
      for (const [dx, dy, weight] of taps) {
        const index = (edgeIndex(y + dy, height, edge) * width + edgeIndex(x + dx, width, edge)) * 4;
        for (let c = 0; c < 4; c++) out.data[target + c] += data[index + c] * weight;
      }
      for (let c = 0; c < 4; c++) out.data[target + c] /= total;
    }
  }
  if (width === source.width && height === source.height) return out;
  return warpRaster(out, [width / source.width, 0, 0, 0, height / source.height, 0, 0, 0, 1], source.width, source.height, "bilinear", "border");
}

/** Bilateral blur on encoded color. `threshold` is the color distance that still mixes; wide radii are subsampled. */
export function surfaceRaster(source: Raster, radius: number, threshold: number): Raster {
  if (radius < 1) return source;
  const { width, height, data } = source;
  const step = Math.max(1, Math.round(radius / 4));
  const taps: Array<[number, number, number]> = [];
  for (let dy = -Math.floor(radius / step); dy <= radius / step; dy++) {
    for (let dx = -Math.floor(radius / step); dx <= radius / step; dx++) {
      taps.push([dx * step, dy * step, -(dx * dx + dy * dy) * step * step * 4.5 / (radius * radius)]);
    }
  }
  const falloff = 1 / (2 * threshold * threshold);
  const out = rasterOf(width, height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const target = (y * width + x) * 4;
      let total = 0;
      for (const [dx, dy, spatial] of taps) {
        const index = (edgeIndex(y + dy, height, radius) * width + edgeIndex(x + dx, width, radius)) * 4;
        let distance = 0;
        for (let c = 0; c < 4; c++) distance += (data[index + c] - data[target + c]) ** 2;
        const weight = Math.exp(spatial - distance * falloff);
        for (let c = 0; c < 4; c++) out.data[target + c] += data[index + c] * weight;
        total += weight;
      }
      for (let c = 0; c < 4; c++) out.data[target + c] /= total;
    }
  }
  return out;
}

/** Rec.709 weights, as nodes/core/color.py. */
export function luma(r: number, g: number, b: number): number {
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
