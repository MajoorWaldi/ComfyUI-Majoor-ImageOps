import { makeCanvas, renderDrawPreview, resolveDrawOverlayCanvas } from "../draw.js";
import { boolAny, numAny, resolveConnectedString, strAny } from "../graph.js";
import { blendChannel01 } from "../shared/blend-modes.js";
import { luma, rasterOf, readRaster, sampleRaster, writeRaster } from "../shared/raster.js";
import { fitWithinMaxSize, proxyScale, setProxyScale } from "../source.js";
import { clamp01, hexToRgb01, parseHexColor, renderKeyerCanvases } from "./color.js";
import { stitchCanvases } from "./geometry.js";
import { alphaMaskCanvas, invertMaskCanvas, markPreparedMaskCanvas, renderMaskedEffectPreview } from "./masks.js";
const ASPECT_RATIOS = { "1:1": 1, "3:4": 3 / 4, "4:3": 4 / 3, "16:9": 16 / 9, "9:16": 9 / 16 };
const NOISE_PREVIEW_SIZE = 256;
function keyer(ctx, W, node, inputs = [], frameIndex = 0) {
  const source = inputs[0] ?? ctx.canvas;
  return renderKeyerCanvases(node, source, inputs[1] ?? null, frameIndex).image;
}
function stitch(ctx, W, node, inputs) {
  const first = inputs[0] ?? ctx.canvas;
  const second = inputs[1] ?? null;
  if (!second) return first;
  return stitchCanvases(
    first,
    second,
    strAny(node, ["direction"], "right"),
    numAny(node, ["spacing_width"], 0),
    strAny(node, ["spacing_color"], "black"),
    boolAny(node, ["match_image_size"], true)
  );
}
function constant(ctx, W, node) {
  return renderConstantCanvas(node, false, W);
}
function ramp(ctx, W, node) {
  return renderRampCanvas(node, false, W);
}
function noise(ctx, W, node, frameIndex = 0) {
  return renderNoiseCanvas(node, false, frameIndex, W);
}
async function draw(ctx, W, node, inputs) {
  return await renderDrawPreview(node, inputs[0] ?? null);
}
async function drawMask(ctx, W, node, inputs) {
  const width = inputs[0]?.width ?? Math.max(1, Math.round(numAny(node, ["width"], 1024)));
  const height = inputs[0]?.height ?? Math.max(1, Math.round(numAny(node, ["height"], 1024)));
  const mask = alphaMaskCanvas(await resolveDrawOverlayCanvas(node, width, height));
  return boolAny(node, ["invert_mask"], false) ? invertMaskCanvas(mask) : mask;
}
function generate(width, height, maxSize, alpha, maskOnly, colorAt) {
  const size = fitWithinMaxSize(width, height, maxSize);
  const pixels = size.width / width;
  const out = rasterOf(size.width, size.height);
  for (let y = 0; y < size.height; y++) {
    for (let x = 0; x < size.width; x++) {
      const index = (y * size.width + x) * 4;
      const color = maskOnly ? [1, 1, 1] : colorAt((x + 0.5) * width / size.width, (y + 0.5) * height / size.height);
      for (let c = 0; c < 3; c++) out.data[index + c] = color[c];
      out.data[index + 3] = alpha;
    }
  }
  const canvas = writeRaster(out, { premultiplied: false });
  setProxyScale(canvas, pixels);
  return maskOnly ? markPreparedMaskCanvas(canvas) : canvas;
}
function renderConstantCanvas(node, maskOnly, maxSize) {
  let width = Math.max(1, Math.round(numAny(node, ["width"], 1024)));
  let height = Math.max(1, Math.round(numAny(node, ["height"], 1024)));
  const ratio = ASPECT_RATIOS[strAny(node, ["aspect_ratio"], "custom")];
  if (ratio) [width, height] = [Math.max(1, Math.min(width, Math.round(height * ratio))), Math.max(1, Math.min(height, Math.round(width / ratio)))];
  const mode = strAny(node, ["mode"], "constant");
  const tile = Math.max(1, Math.round(numAny(node, ["tile_size"], 64)));
  const line = Math.max(1, Math.floor(tile / 32));
  const offsetX = Math.round(numAny(node, ["offset_x"], 0));
  const offsetY = Math.round(numAny(node, ["offset_y"], 0));
  const first = hexToRgb01(strAny(node, ["color"], "#ffffff"));
  const second = hexToRgb01(strAny(node, ["color_b"], "#000000"));
  const inTile = (value) => value - Math.floor(value / tile) * tile;
  return generate(width, height, maxSize, numAny(node, ["alpha"], 1), maskOnly, (px, py) => {
    const x = Math.floor(px) + offsetX;
    const y = Math.floor(py) + offsetY;
    if (mode === "checkerboard") return (Math.floor(x / tile) + Math.floor(y / tile)) % 2 === 0 ? first : second;
    if (mode === "grid") return inTile(x) < line || inTile(y) < line ? first : second;
    return first;
  });
}
function ease(value, mode) {
  if (mode === "ease_in") return value * value;
  if (mode === "ease_out") return 1 - (1 - value) * (1 - value);
  if (mode === "smoothstep") return value * value * (3 - 2 * value);
  return value;
}
function renderRampCanvas(node, maskOnly, maxSize) {
  const width = Math.max(1, Math.round(numAny(node, ["width"], 1024)));
  const height = Math.max(1, Math.round(numAny(node, ["height"], 1024)));
  const first = hexToRgb01(strAny(node, ["color_a"], "#ffffff"));
  const last = hexToRgb01(strAny(node, ["color_b"], "#000000"));
  const startX = numAny(node, ["start_x"], 0) * width;
  const startY = numAny(node, ["start_y"], 0.5) * height;
  const dx = numAny(node, ["end_x"], 1) * width - startX;
  const dy = numAny(node, ["end_y"], 0.5) * height - startY;
  const length = Math.max(1e-6, dx * dx + dy * dy);
  const radial = strAny(node, ["ramp_shape"], "linear") === "radial";
  const mode = strAny(node, ["ramp_mode"], "linear");
  const invert = boolAny(node, ["invert"], false);
  return generate(width, height, maxSize, numAny(node, ["alpha"], 1), maskOnly, (px, py) => {
    const x = px - startX;
    const y = py - startY;
    const position = clamp01(radial ? Math.hypot(x, y) / Math.sqrt(length) : (x * dx + y * dy) / length);
    const t = ease(invert ? 1 - position : position, mode);
    return first.map((channel, c) => channel + (last[c] - channel) * t);
  });
}
function grainRandom01(seed, x, y, channel, frame) {
  let v = seed >>> 0 ^ Math.imul(x + 374761393, 668265263) ^ Math.imul(y + 2246822519, 3266489917);
  v ^= Math.imul(channel + 1, 1274126177);
  v ^= Math.imul(frame + 1, 1597334677);
  v ^= v >>> 15;
  v = Math.imul(v, 2246822519);
  v ^= v >>> 13;
  v = Math.imul(v, 3266489917);
  v ^= v >>> 16;
  return (v >>> 0) / 4294967295;
}
function grain(ctx, W, node, inputs = [], frameIndex = 0) {
  return renderMaskedEffectPreview(node, inputs[0] ?? ctx.canvas, inputs[1] ?? null, (source) => {
    const picture = readRaster(source, { premultiply: false });
    const { width, height, data } = picture;
    const pixels = proxyScale(source);
    const amount = numAny(node, ["amount"], 0.08, frameIndex);
    const size = Math.max(1, numAny(node, ["size"], 1, frameIndex));
    const response = numAny(node, ["luma_response"], 0, frameIndex);
    const seed = numAny(node, ["seed"], 12345, frameIndex);
    const channels = boolAny(node, ["monochrome"], true, frameIndex) ? 1 : 3;
    const frame = boolAny(node, ["animated"], true, frameIndex) ? Math.max(0, Math.round(frameIndex)) : 0;
    const mode = strAny(node, ["blend_mode"], "add", frameIndex);
    const step = Math.max(1 / pixels, size);
    const cells = rasterOf(Math.ceil(width / pixels / step), Math.ceil(height / pixels / step));
    for (let y = 0; y < cells.height; y++) {
      for (let x = 0; x < cells.width; x++) {
        const cellX = Math.floor(x * step / size);
        const cellY = Math.floor(y * step / size);
        for (let c = 0; c < 3; c++) {
          cells.data[(y * cells.width + x) * 4 + c] = c < channels ? (grainRandom01(seed, cellX, cellY, c, frame) + grainRandom01(seed, cellX, cellY, c + 3, frame) - 1) * Math.SQRT1_2 : cells.data[(y * cells.width + x) * 4];
        }
      }
    }
    const grains = new Float32Array(4);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const index = (y * width + x) * 4;
        sampleRaster(cells, (x + 0.5) / pixels / step, (y + 0.5) / pixels / step, "bilinear", "border", grains, 0);
        const level = clamp01(luma(data[index], data[index + 1], data[index + 2]));
        const strength = amount * (1 + (4 * level * (1 - level) - 1) * response);
        for (let c = 0; c < 3; c++) {
          const base = data[index + c];
          data[index + c] += (mode === "add" ? grains[c] : blendChannel01(base, 0.5 + grains[c], mode) - base) * strength;
        }
      }
    }
    return writeRaster(picture, { premultiplied: false });
  }, frameIndex);
}
function text(ctx, W, node, inputs = [], frameIndex = 0) {
  const source = inputs[0] ?? ctx.canvas;
  const content = resolveConnectedString(node, "text") ?? strAny(node, ["text"], "ImageOps Text", frameIndex);
  if (!content.trim()) return source;
  return renderMaskedEffectPreview(node, source, inputs[1] ?? null, () => {
    const { width, height } = source;
    const pixels = proxyScale(source);
    const layer = makeCanvas(width, height);
    const lctx = layer.getContext("2d", { willReadFrequently: true });
    const fontSize = Math.max(1, Math.round(numAny(node, ["font_size"], 64, frameIndex))) * pixels;
    const strokeWidth = Math.max(0, Math.round(numAny(node, ["stroke_width"], 0, frameIndex))) * pixels;
    lctx.font = `${fontSize}px Arial, "DejaVu Sans", sans-serif`;
    lctx.textAlign = strAny(node, ["align"], "center", frameIndex);
    lctx.fillStyle = parseHexColor(strAny(node, ["color"], "#ffffff", frameIndex));
    lctx.strokeStyle = parseHexColor(strAny(node, ["stroke_color"], "#000000", frameIndex));
    lctx.lineWidth = strokeWidth * 2;
    lctx.lineJoin = "round";
    const ascent = lctx.measureText("A").fontBoundingBoxAscent;
    const lineHeight = ascent + strokeWidth * 2 + Math.round(numAny(node, ["line_spacing"], 4, frameIndex)) * pixels;
    const x = numAny(node, ["x"], 0.5, frameIndex) * width;
    const top = numAny(node, ["y"], 0.5, frameIndex) * height + ascent;
    content.split(/\r?\n/).forEach((line, index) => {
      if (strokeWidth > 0) lctx.strokeText(line, x, top + index * lineHeight);
      lctx.fillText(line, x, top + index * lineHeight);
    });
    const output = makeCanvas(width, height);
    const octx = output.getContext("2d", { willReadFrequently: true });
    octx.drawImage(source, 0, 0);
    octx.globalAlpha = clamp01(numAny(node, ["opacity"], 1, frameIndex));
    octx.drawImage(layer, 0, 0);
    octx.globalAlpha = 1;
    return output;
  }, frameIndex);
}
const proceduralOps = { constant, ramp, noise, grain, text, keyer, stitch, draw, drawMask };
function shakeRandom(seed, frame, salt) {
  let v = seed >>> 0 ^ Math.imul(frame + 1, 1597334677) ^ Math.imul(salt + 1, 3812015801);
  v ^= v >>> 15;
  v = Math.imul(v, 2246822519);
  v ^= v >>> 13;
  v = Math.imul(v, 3266489917);
  v ^= v >>> 16;
  return (v >>> 0) / 4294967295 * 2 - 1;
}
function smoothShakeValue(seed, frame, salt, amount, smoothing, frequency = 1) {
  const smooth = Math.max(0, Math.min(0.98, smoothing));
  const sampleFrame = Math.max(0, frame * Math.max(0.01, frequency));
  const baseFrame = Math.floor(sampleFrame);
  const t = sampleFrame - baseFrame;
  const valueAt = (targetFrame) => {
    let currentValue = shakeRandom(seed, 0, salt) * amount;
    for (let i = 0; i <= Math.max(0, Math.round(targetFrame)); i++) {
      const target = shakeRandom(seed, i, salt) * amount;
      currentValue = currentValue * smooth + target * (1 - smooth);
    }
    return currentValue;
  };
  if (t <= 1e-6) return valueAt(baseFrame);
  return valueAt(baseFrame) * (1 - t) + valueAt(baseFrame + 1) * t;
}
function fade(t) {
  return t * t * t * (t * (t * 6 - 15) + 10);
}
function mix(a, b, t) {
  return a + (b - a) * t;
}
function latticeHash(x, y, z, seed) {
  let h = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(z, 2246822519) + Math.imul(seed, 1442695041) | 0;
  h ^= h >>> 13;
  h = Math.imul(h, 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967295;
}
const GRADIENTS = [
  [1, 1, 0],
  [-1, 1, 0],
  [1, -1, 0],
  [-1, -1, 0],
  [1, 0, 1],
  [-1, 0, 1],
  [1, 0, -1],
  [-1, 0, -1],
  [0, 1, 1],
  [0, -1, 1],
  [0, 1, -1],
  [0, -1, -1],
  [1, 1, 0],
  [-1, 1, 0],
  [0, -1, 1],
  [0, 1, -1]
];
function noiseAt(basis, x, y, z, seed, periodX, periodY) {
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const z0 = Math.floor(z);
  const fx = x - x0;
  const fy = y - y0;
  const fz = z - z0;
  const corner = (dx, dy, dz) => {
    const value2 = latticeHash(periodX ? (x0 + dx) % periodX : x0 + dx, periodY ? (y0 + dy) % periodY : y0 + dy, z0 + dz, seed);
    if (basis !== "perlin") return value2 * 2 - 1;
    const gradient = GRADIENTS[Math.min(15, Math.floor(value2 * 16))];
    return gradient[0] * (fx - dx) + gradient[1] * (fy - dy) + gradient[2] * (fz - dz);
  };
  const u = fade(fx);
  const v = fade(fy);
  const plane = (dz) => basis === "white" ? corner(0, 0, dz) : mix(mix(corner(0, 0, dz), corner(1, 0, dz), u), mix(corner(0, 1, dz), corner(1, 1, dz), u), v);
  const value = fz > 0 ? mix(plane(0), plane(1), fade(fz)) : plane(0);
  return Math.max(-1, Math.min(1, basis === "perlin" ? value * 1.15470053838 : value));
}
function renderNoiseCanvas(node, maskOnly, frameIndex, maxSize) {
  const width = Math.max(1, Math.round(numAny(node, ["width"], 1024)));
  const height = Math.max(1, Math.round(numAny(node, ["height"], 1024)));
  const frame = Math.max(0, Math.round(frameIndex)) % Math.max(1, Math.round(numAny(node, ["frame_length"], 1)));
  const basis = strAny(node, ["basis"], "perlin", frame);
  const fractal = strAny(node, ["fractal_mode"], "fbm", frame);
  const seed = Math.round(numAny(node, ["seed"], 0, frame));
  const gain = numAny(node, ["gain"], 0.5, frame);
  const z = numAny(node, ["offset_z"], 0, frame) + frame * numAny(node, ["animation_speed"], 1, frame);
  const seamless = boolAny(node, ["seamless"], false, frame);
  const contrast = numAny(node, ["contrast"], 1, frame);
  const invert = boolAny(node, ["invert"], false, frame);
  const low = hexToRgb01(strAny(node, ["low_color"], "#000000", frame));
  const high = hexToRgb01(strAny(node, ["high_color"], "#ffffff", frame));
  const octaves = [];
  let amplitude = 1;
  let sum = 0;
  let energy = 0;
  for (let octave = 0; octave < (fractal === "none" ? 1 : Math.max(1, Math.round(numAny(node, ["octaves"], 5, frame)))); octave++) {
    const scale = basis === "white" ? 1 : Math.max(1, numAny(node, ["scale"], 160, frame) / 2 ** octave);
    octaves.push({
      scale,
      amplitude,
      seed: seed + octave * 10007,
      periodX: seamless ? Math.max(1, Math.round(width / scale)) : 0,
      periodY: seamless ? Math.max(1, Math.round(height / scale)) : 0
    });
    sum += amplitude;
    energy += amplitude * amplitude;
    amplitude *= gain;
  }
  const grayAt = (x, y) => {
    let total = 0;
    for (const octave of octaves) {
      const value = noiseAt(
        basis,
        octave.periodX ? x * octave.periodX / width : x / octave.scale,
        octave.periodY ? y * octave.periodY / height : y / octave.scale,
        z / octave.scale,
        octave.seed,
        octave.periodX,
        octave.periodY
      );
      total += (fractal === "turbulence" ? Math.abs(value) : fractal === "ridged" ? 1 - Math.abs(value) : value) * octave.amplitude;
    }
    const field = fractal === "ridged" ? total / sum : fractal === "turbulence" ? clamp01(total / Math.sqrt(energy)) : clamp01(total / Math.sqrt(energy) * 0.5 + 0.5);
    const gray = clamp01((field - 0.5) * contrast + 0.5);
    return invert ? 1 - gray : gray;
  };
  const canvas = generate(width, height, Math.min(maxSize, NOISE_PREVIEW_SIZE), 1, false, (px, py) => {
    const gray = grayAt(Math.floor(px), Math.floor(py));
    return maskOnly ? [gray, gray, gray] : low.map((channel, c) => channel + (high[c] - channel) * gray);
  });
  if (!maskOnly) return canvas;
  const matte = readRaster(canvas);
  for (let index = 0; index < matte.data.length; index += 4) matte.data[index + 3] = matte.data[index];
  const mask = markPreparedMaskCanvas(writeRaster(matte));
  setProxyScale(mask, proxyScale(canvas));
  return mask;
}
async function renderDrawNodePreview(node, baseCanvas = null) {
  return await renderDrawPreview(node, baseCanvas);
}
export {
  constant,
  draw,
  drawMask,
  grain,
  grainRandom01,
  keyer,
  noise,
  proceduralOps,
  ramp,
  renderConstantCanvas,
  renderDrawNodePreview,
  renderNoiseCanvas,
  renderRampCanvas,
  shakeRandom,
  smoothShakeValue,
  stitch,
  text
};
