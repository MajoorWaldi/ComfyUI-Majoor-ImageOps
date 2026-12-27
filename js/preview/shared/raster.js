import { makeCanvas } from "../renderer.js";
const SRGB_TO_LINEAR = new Float32Array(256);
for (let i = 0; i < 256; i++) SRGB_TO_LINEAR[i] = srgbToLinear(i / 255);
function srgbToLinear(value) {
  return value <= 0.04045 ? value / 12.92 : Math.pow((value + 0.055) / 1.055, 2.4);
}
function linearToSrgb(value) {
  return value <= 31308e-7 ? value * 12.92 : 1.055 * Math.pow(value, 1 / 2.4) - 0.055;
}
function rasterOf(width, height) {
  return { width, height, data: new Float32Array(width * height * 4) };
}
function readRaster(canvas, { linear = false, premultiply = true } = {}) {
  const raster = rasterOf(canvas.width || 1, canvas.height || 1);
  const pixels = canvas.getContext("2d", { willReadFrequently: true }).getImageData(0, 0, raster.width, raster.height).data;
  const { data } = raster;
  for (let i = 0; i < data.length; i += 4) {
    const alpha = pixels[i + 3] / 255;
    const weight = premultiply ? alpha : 1;
    for (let c = 0; c < 3; c++) data[i + c] = (linear ? SRGB_TO_LINEAR[pixels[i + c]] : pixels[i + c] / 255) * weight;
    data[i + 3] = alpha;
  }
  return raster;
}
function writeRaster(raster, { linear = false, premultiplied = true } = {}) {
  const canvas = makeCanvas(raster.width, raster.height);
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  const image = ctx.createImageData(raster.width, raster.height);
  const { data } = raster;
  for (let i = 0; i < data.length; i += 4) {
    const alpha = Math.min(1, Math.max(0, data[i + 3]));
    const weight = premultiplied ? data[i + 3] > 1e-6 ? 1 / data[i + 3] : 0 : 1;
    for (let c = 0; c < 3; c++) {
      const value = data[i + c] * weight;
      image.data[i + c] = Math.round((linear ? linearToSrgb(Math.max(0, value)) : value) * 255);
    }
    image.data[i + 3] = Math.round(alpha * 255);
  }
  ctx.putImageData(image, 0, 0);
  return canvas;
}
function reflect(value, size) {
  const period = size * 2;
  const wrapped = ((value + 0.5) % period + period) % period;
  return Math.min(size - 1, Math.max(0, (wrapped > size ? period - wrapped : wrapped) - 0.5));
}
function cubicWeight(distance) {
  const d = Math.abs(distance);
  if (d <= 1) return (1.25 * d - 2.25) * d * d + 1;
  return d < 2 ? ((-0.75 * d + 3.75) * d - 6) * d + 3 : 0;
}
function sampleRaster(source, x, y, filter, padding, out, offset) {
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
function multiply(a, b) {
  const out = [0, 0, 0, 0, 0, 0, 0, 0, 0];
  for (let row = 0; row < 3; row++) {
    for (let column = 0; column < 3; column++) {
      for (let k = 0; k < 3; k++) out[row * 3 + column] += a[row * 3 + k] * b[k * 3 + column];
    }
  }
  return out;
}
function invertMatrix(m) {
  const [a, b, c, d, e, f, g, h, i] = m;
  const det = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g);
  if (Math.abs(det) < 1e-12) return null;
  return [
    (e * i - f * h) / det,
    (c * h - b * i) / det,
    (b * f - c * e) / det,
    (f * g - d * i) / det,
    (a * i - c * g) / det,
    (c * d - a * f) / det,
    (d * h - e * g) / det,
    (b * g - a * h) / det,
    (a * e - b * d) / det
  ];
}
function warpRaster(source, inverse, width, height, filter, padding) {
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
        source,
        (inverse[0] * px + inverse[1] * py + inverse[2]) / depth,
        (inverse[3] * px + inverse[4] * py + inverse[5]) / depth,
        filter,
        padding,
        out.data,
        (y * width + x) * 4
      );
    }
  }
  return out;
}
function shrinkRaster(source, width, height) {
  return shrinkAxis(shrinkAxis(source, width, true), height, false);
}
function shrinkAxis(source, size, horizontal) {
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
    const weights = [];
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
function edgeIndex(position, length, reach) {
  if (reach >= length) return Math.min(length - 1, Math.max(0, position));
  if (position < 0) return -position;
  return position < length ? position : 2 * length - 2 - position;
}
function convolve(source, weights) {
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
function gaussianRaster(source, sigma) {
  if (sigma <= 0.01) return source;
  const reduction = Math.min(16, Math.max(1, Math.floor(sigma / 3)), source.width, source.height);
  if (reduction > 1) {
    const small = shrinkRaster(source, Math.ceil(source.width / reduction), Math.ceil(source.height / reduction));
    const prefilter = reduction * reduction / 3;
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
function boxRaster(source, radius) {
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
        const at = (position) => data[start + edgeIndex(position, length, radius) * step];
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
function diskRaster(source, radius) {
  if (radius < 0.5) return source;
  const reduction = Math.min(Math.max(1, radius / 4), source.width, source.height);
  const small = shrinkRaster(source, Math.ceil(source.width / reduction), Math.ceil(source.height / reduction));
  const { width, height, data } = small;
  const reach = radius / reduction;
  const edge = Math.ceil(reach);
  const taps = [];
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
function surfaceRaster(source, radius, threshold) {
  if (radius < 1) return source;
  const { width, height, data } = source;
  const step = Math.max(1, Math.round(radius / 4));
  const taps = [];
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
function luma(r, g, b) {
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
export {
  boxRaster,
  diskRaster,
  gaussianRaster,
  invertMatrix,
  linearToSrgb,
  luma,
  multiply,
  rasterOf,
  readRaster,
  sampleRaster,
  shrinkRaster,
  srgbToLinear,
  surfaceRaster,
  warpRaster,
  writeRaster
};
