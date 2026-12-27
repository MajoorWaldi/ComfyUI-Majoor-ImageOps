import type { ComfyNode, SourceFrame } from "../../types.js";
import { makeCanvas } from "../core/renderer.js";
import { clipAt, clipFrame, readSequence, type SequenceClip } from "../nodes/append.js";
import { frameRangePlan } from "../nodes/frame-range.js";
import { mediaInputIndex } from "../shared/video-edit.js";
import { ensureState } from "../shared/state.js";
import { widgetString } from "../shared/widgets.js";
import { fitWithinMaxSize, proxyScale, setProxyScale } from "../source.js";

type RenderInput = (inputIndex: number, source: SourceFrame) => Promise<HTMLCanvasElement | null>;

const LOOK_AHEAD = 12;

/** Source frames played per output frame around `at`. 0 when the source stops, jumps or goes backwards. */
function playbackStep(indices: number[], at: number): number {
  let end = at;
  while (end < indices.length - 1 && end - at < LOOK_AHEAD && indices[end + 1] >= indices[end]) end++;
  return end > at ? (indices[end] - indices[at]) / (end - at) : 0;
}

export async function renderFrameRange(node: ComfyNode, tick: number, outputSlot: number | null, renderInput: RenderInput): Promise<HTMLCanvasElement | null> {
  const mask = (node.inputs ?? []).findIndex((input) => input.name === "mask" && input.link != null);
  const inputIndex = outputSlot === 3 && mask >= 0 ? mask : mediaInputIndex(node);
  const plan = frameRangePlan(node);
  // Nothing to choose from until the source is loaded, which this render starts.
  if (!plan?.indices.length) return renderInput(inputIndex, { frame: 0, fps: plan?.source.fps ?? 24, rate: 0 });
  const at = tick % plan.indices.length;
  const rate = playbackStep(plan.indices, at) * plan.fps / plan.source.fps;
  return renderInput(inputIndex, { frame: plan.indices[at], fps: plan.source.fps, rate });
}

/** Alpha as a grey picture, like the mask output. */
export function alphaToMask(source: HTMLCanvasElement): HTMLCanvasElement {
  const out = makeCanvas(source.width, source.height);
  const ctx = out.getContext("2d")!;
  ctx.drawImage(source, 0, 0);
  ctx.globalCompositeOperation = "source-in";
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, out.width, out.height);
  ctx.globalCompositeOperation = "destination-over";
  ctx.fillStyle = "#000";
  ctx.fillRect(0, 0, out.width, out.height);
  return out;
}

export async function renderAppend(node: ComfyNode, tick: number, canvasSize: number, renderInput: RenderInput): Promise<HTMLCanvasElement | null> {
  const sequence = readSequence(node);
  const { clips, fps, total, transition, overlaps } = sequence;
  if (!clips.length) return null;
  const frame = tick % total;
  const current = clipAt(sequence, frame);
  const sizes = (ensureState(node).clipSizes ??= new Map());
  const sizeKey = (clip: SequenceClip) => String(node.inputs?.[clip.inputIndex]?.link);

  const renderClip = async (index: number, at: number, stopped = false): Promise<HTMLCanvasElement | null> => {
    const clip = clips[index];
    const picture = await renderInput(clip.inputIndex, { frame: clipFrame(clip, at, fps), fps: clip.source.fps, rate: stopped ? 0 : 1, lane: index % 2 });
    if (picture) sizes.set(sizeKey(clip), { width: Math.round(picture.width / proxyScale(picture)), height: Math.round(picture.height / proxyScale(picture)) });
    return picture;
  };

  // The frame size comes from other clips: draw each of them once to know it.
  const largest = widgetString(node, "size", "first") === "largest";
  for (const [index, clip] of clips.entries()) {
    if ((largest || index === 0) && index !== current && !sizes.has(sizeKey(clip))) await renderClip(index, clip.start, true);
  }
  const before = current > 0 ? overlaps[current - 1] : 0;
  const position = frame - clips[current].start;
  const crossing = transition === "crossfade" && position < before;
  const share = (position + 1) / (before + 1);
  const layers: { clip: SequenceClip; picture: HTMLCanvasElement; opacity: number }[] = [];
  for (const [index, opacity] of crossing ? [[current - 1, 1 - share], [current, share]] : [[current, 1]]) {
    const picture = await renderClip(index, frame);
    if (!picture) continue;
    // Two frames of one source share a canvas: keep a copy of the first.
    const copy = crossing ? makeCanvas(picture.width, picture.height) : picture;
    if (crossing) copy.getContext("2d")!.drawImage(picture, 0, 0);
    layers.push({ clip: clips[index], picture: copy, opacity });
  }
  if (!layers.length) return null;

  const known = clips.map((clip) => sizes.get(sizeKey(clip))).filter((size) => size != null);
  const first = sizes.get(sizeKey(clips[0])) ?? known[0];
  const width = largest ? Math.max(...known.map((size) => size.width)) : first.width;
  const height = largest ? Math.max(...known.map((size) => size.height)) : first.height;
  const scaled = fitWithinMaxSize(width, height, canvasSize);
  const out = makeCanvas(scaled.width, scaled.height);
  setProxyScale(out, out.width / width);
  const ctx = out.getContext("2d")!;
  // Adding both weighted pictures is a dissolve, transparent parts included.
  ctx.globalCompositeOperation = "lighter";
  for (const { clip, picture, opacity } of layers) {
    const size = sizes.get(sizeKey(clip))!;
    ctx.globalAlpha = opacity;
    drawFitted(node, ctx, picture, size, width, height);
  }
  if (transition === "fade_black") {
    const after = overlaps[current] ?? 0;
    const left = clips[current].length - position;
    const light = Math.min(1, (position + 1) / (before + 1)) * Math.min(1, left / (after + 1));
    ctx.globalCompositeOperation = "source-atop";
    ctx.globalAlpha = 1 - light;
    ctx.fillStyle = "#000";
    ctx.fillRect(0, 0, out.width, out.height);
  }
  return out;
}

function drawFitted(node: ComfyNode, ctx: CanvasRenderingContext2D, picture: HTMLCanvasElement, size: { width: number; height: number }, width: number, height: number): void {
  const W = ctx.canvas.width;
  const H = ctx.canvas.height;
  const fit = widgetString(node, "fit", "contain");
  if (fit === "stretch" || (size.width === width && size.height === height)) {
    ctx.drawImage(picture, 0, 0, W, H);
    return;
  }
  const scale = fit === "contain" ? Math.min(width / size.width, height / size.height) : fit === "cover" ? Math.max(width / size.width, height / size.height) : 1;
  const w = size.width * scale * W / width;
  const h = size.height * scale * H / height;
  const x = (W - w) / 2;
  const y = (H - h) / 2;
  if (fit !== "cover" && widgetString(node, "margins", "color") === "color") {
    ctx.fillStyle = widgetString(node, "margin_color", "#000000");
    ctx.beginPath();
    ctx.rect(0, 0, W, H);
    ctx.rect(x, y, w, h);
    ctx.fill("evenodd");
  }
  ctx.drawImage(picture, x, y, w, h);
}
