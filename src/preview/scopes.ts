// Scopes (histogram, waveform, vectorscope) (v1)
import type { ScopesOptions, ScopesResult } from "../types.js";

function clamp01(x: number): number { return Math.max(0, Math.min(1, x)); }

function luma(r: number, g: number, b: number, lw: number[]): number {
  return lw[0] * r + lw[1] * g + lw[2] * b;
}

export function computeScopes(imageData: ImageData, opts?: ScopesOptions): ScopesResult {
  const { width: W, height: H, data } = imageData;
  const lw = opts?.lumaWeights ?? [0.2126, 0.7152, 0.0722];
  const step = Math.max(1, Math.floor(opts?.sampleStep ?? 2));

  const [hist, histR, histG, histB] = [0, 1, 2, 3].map(() => new Uint32Array(256));
  const waveW = Math.max(64, Math.floor(opts?.waveWidth ?? 256));
  const waveH = Math.max(64, Math.floor(opts?.waveHeight ?? 64));
  // Uint32Array prevents overflow: Uint16 saturates at 65535, which happens on
  // images wider than ~65k pixels or with dense column coverage.
  const waveform = new Uint32Array(waveW * waveH);
  const waveformR = new Uint32Array(waveW * waveH);
  const waveformG = new Uint32Array(waveW * waveH);
  const waveformB = new Uint32Array(waveW * waveH);

  const vecSize = Math.max(64, Math.floor(opts?.vectorscopeSize ?? 96));
  const vectorscope = new Uint32Array(vecSize * vecSize);

  for (let y = 0; y < H; y += step) {
    for (let x = 0; x < W; x += step) {
      const i = (y * W + x) * 4;
      const r = data[i] / 255;
      const g = data[i + 1] / 255;
      const b = data[i + 2] / 255;

      const Y = clamp01(luma(r, g, b, lw));
      const bin = Math.max(0, Math.min(255, (Y * 255) | 0));
      hist[bin] += 1;
      histR[data[i]] += 1;
      histG[data[i + 1]] += 1;
      histB[data[i + 2]] += 1;

      const wx = Math.floor((x / Math.max(1, W - 1)) * (waveW - 1));
      const py = Math.max(0, Math.min(waveH - 1, ((1 - Y) * (waveH - 1)) | 0));
      waveform[py * waveW + wx] += 1;

      const pr = Math.max(0, Math.min(waveH - 1, ((1 - r) * (waveH - 1)) | 0));
      const pg = Math.max(0, Math.min(waveH - 1, ((1 - g) * (waveH - 1)) | 0));
      const pb = Math.max(0, Math.min(waveH - 1, ((1 - b) * (waveH - 1)) | 0));
      waveformR[pr * waveW + wx] += 1;
      waveformG[pg * waveW + wx] += 1;
      waveformB[pb * waveW + wx] += 1;

      // Vectorscope: approximate YCbCr chroma (centered)
      const cb = (-0.168736 * r - 0.331264 * g + 0.5 * b);
      const cr = (0.5 * r - 0.418688 * g - 0.081312 * b);
      const vx = Math.max(0, Math.min(vecSize - 1, (((cb + 0.5) * (vecSize - 1)) | 0)));
      const vy = Math.max(0, Math.min(vecSize - 1, (((0.5 - cr) * (vecSize - 1)) | 0)));
      vectorscope[vy * vecSize + vx] += 1;
    }
  }

  return { hist, histR, histG, histB, waveform, waveformR, waveformG, waveformB, waveW, waveH, vectorscope, vecSize };
}

export function drawHistogram(ctx: CanvasRenderingContext2D, W: number, H: number, { hist, histR, histG, histB }: ScopesResult): void {
  ctx.clearRect(0, 0, W, H);
  // Pure black and white often hold most of a picture: they would flatten the rest.
  const highest = Math.max(1, ...[hist, histR, histG, histB].map((bins) => Math.max(...bins.subarray(1, 255))));
  const curve = (bins: Uint32Array): void => {
    ctx.beginPath();
    ctx.moveTo(0, H);
    bins.forEach((count, i) => ctx.lineTo(i / 255 * W, H - Math.min(1, count / highest) * (H - 2)));
    ctx.lineTo(W, H);
  };
  ctx.globalCompositeOperation = "lighter";
  for (const [bins, color] of [[histR, "rgba(255,60,60,0.55)"], [histG, "rgba(60,220,60,0.55)"], [histB, "rgba(70,110,255,0.55)"]] as const) {
    curve(bins);
    ctx.fillStyle = color;
    ctx.fill();
  }
  ctx.globalCompositeOperation = "source-over";
  curve(hist);
  ctx.strokeStyle = "rgba(255,255,255,0.8)";
  ctx.stroke();
}

export function drawWaveform(ctx: CanvasRenderingContext2D, W: number, H: number, wf: Uint32Array, wfW: number, wfH: number): void {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, W, H);
  ctx.fillStyle = "rgba(0,0,0,0.35)";
  ctx.fillRect(0, 0, W, H);

  let maxV = 1;
  for (let i = 0; i < wf.length; i++) maxV = Math.max(maxV, wf[i]);

  const img = ctx.createImageData(W, H);
  const d = img.data;
  for (let y = 0; y < H; y++) {
    const sy = Math.min(wfH - 1, Math.floor((y / Math.max(1, H - 1)) * (wfH - 1)));
    for (let x = 0; x < W; x++) {
      const sx = Math.min(wfW - 1, Math.floor((x / Math.max(1, W - 1)) * (wfW - 1)));
      const v = Math.sqrt(wf[sy * wfW + sx] / maxV);
      const a = Math.max(0, Math.min(255, (v * 255) | 0));
      const idx = (y * W + x) * 4;
      d[idx] = 220;
      d[idx + 1] = 220;
      d[idx + 2] = 220;
      d[idx + 3] = a;
    }
  }
  ctx.putImageData(img, 0, 0);
}

export function drawRgbWaveform(ctx: CanvasRenderingContext2D, W: number, H: number, wr: Uint32Array, wg: Uint32Array, wb: Uint32Array, wfW: number, wfH: number): void {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, W, H);
  ctx.fillStyle = "rgba(0,0,0,0.35)";
  ctx.fillRect(0, 0, W, H);

  let maxV = 1;
  for (let i = 0; i < wr.length; i++) maxV = Math.max(maxV, wr[i], wg[i], wb[i]);

  const img = ctx.createImageData(W, H);
  const d = img.data;
  for (let y = 0; y < H; y++) {
    const sy = Math.min(wfH - 1, Math.floor((y / Math.max(1, H - 1)) * (wfH - 1)));
    for (let x = 0; x < W; x++) {
      const sx = Math.min(wfW - 1, Math.floor((x / Math.max(1, W - 1)) * (wfW - 1)));
      const sIdx = sy * wfW + sx;
      const idx = (y * W + x) * 4;
      const traces = [wr, wg, wb].map((trace) => Math.sqrt(trace[sIdx] / maxV));
      const alpha = Math.max(...traces);
      if (alpha === 0) continue;
      for (let c = 0; c < 3; c++) d[idx + c] = 60 + 195 * traces[c] / alpha;
      d[idx + 3] = alpha * 255;
    }
  }
  ctx.putImageData(img, 0, 0);
}

export function drawVectorscope(ctx: CanvasRenderingContext2D, S: number, data: Uint32Array, size: number): void {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, S, S);
  ctx.fillStyle = "rgba(0,0,0,0.35)";
  ctx.fillRect(0, 0, S, S);

  let maxV = 1;
  for (let i = 0; i < data.length; i++) maxV = Math.max(maxV, data[i]);

  const img = ctx.createImageData(S, S);
  const d = img.data;
  for (let y = 0; y < S; y++) {
    const sy = Math.min(size - 1, Math.floor((y / Math.max(1, S - 1)) * (size - 1)));
    for (let x = 0; x < S; x++) {
      const sx = Math.min(size - 1, Math.floor((x / Math.max(1, S - 1)) * (size - 1)));
      const v = Math.sqrt(data[sy * size + sx] / maxV);
      const a = Math.max(0, Math.min(255, (v * 255) | 0));
      const idx = (y * S + x) * 4;
      d[idx] = 180;
      d[idx + 1] = 220;
      d[idx + 2] = 255;
      d[idx + 3] = a;
    }
  }
  ctx.putImageData(img, 0, 0);

  // crosshair
  ctx.strokeStyle = "rgba(255,255,255,0.25)";
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(S / 2, 0); ctx.lineTo(S / 2, S);
  ctx.moveTo(0, S / 2); ctx.lineTo(S, S / 2);
  ctx.stroke();
}
