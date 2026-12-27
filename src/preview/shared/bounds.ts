import { drawPreviewScope, drawWipeLine, getViewLabel, isNode as isPreviewNode } from "../nodes/preview.js";
import { placeVideoSurface, hideVideoSurface } from "./video-surface.js";
import { renderPadOutCanvases, resolvePadOutGeometry } from "../ops/geometry/crop.js";
import { transformMatrix } from "../ops/geometry/transform.js";
import type { TransformParams } from "../ops/geometry/transform.js";
import { syncVideoTransport } from "./video-playback.js";
import { fixedPadOutGeometry } from "../nodes/pad-out.js";
import type { ComfyNode, CompLayerPreviewGeometry, CornerPinHandle, CornerPinPreviewGeometry, CropPreviewGeometry, NodeState, PadOutPreviewGeometry, RampPreviewGeometry } from "../../types.js";
import { computeCropRect } from "../crop.js";
import { getCompCanvasMetrics, isNode as isCompNode } from "../nodes/comp.js";
import { cornerPinControlPoints, isNode as isCornerPinNode } from "../nodes/corner-pin.js";
import { getCropCanvasMetrics, getCropControlState, isNode as isCropNode } from "../nodes/crop.js";
import { isNode as isDrawNode } from "../nodes/draw.js";
import { isNode as isPadOutNode } from "../nodes/pad-out.js";
import { isNode as isRampNode, rampControlPoints } from "../nodes/ramp.js";
import { drawRotoBounds, isNode as isRotoNode } from "../nodes/roto.js";
import { drawOutputBounds, getFitPlacement } from "./geometry.js";
import { getNativePreviewImage, hideNativeMediaPreview, showNativeMediaPreview } from "./media.js";
import { ensureState, setInfo } from "./state.js";
import { widgetNumber, widgetBoolean, widgetString } from "./widgets.js";

const TRANSFORM_DEFAULTS: Record<string, number> = { scale: 1, scale_x: 1, scale_y: 1, pivot_x: 0.5, pivot_y: 0.5 };

export function drawTransformBounds(
  node: ComfyNode,
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  sourceWidth: number,
  sourceHeight: number,
): void {
  if (String(node?.comfyClass ?? "") !== "ImageOpsTransform") return;

  const params: TransformParams = { flip: widgetString(node, "flip", "none") };
  for (const name of ["translate_x", "translate_y", "rotate_deg", "scale", "scale_x", "scale_y", "skew_x", "skew_y", "pivot_x", "pivot_y"] as const) {
    params[name] = widgetNumber(node, name, TRANSFORM_DEFAULTS[name] ?? 0);
  }
  const matrix = transformMatrix(sourceWidth, sourceHeight, params);
  const corners = [[0, 0], [sourceWidth, 0], [sourceWidth, sourceHeight], [0, sourceHeight]].map(([x, y]) => ({
    x: matrix[0] * x + matrix[1] * y + matrix[2],
    y: matrix[3] * x + matrix[4] * y + matrix[5],
  }));

  const fit = getFitPlacement(width, height, sourceWidth, sourceHeight);
  const scaleX = fit.drawWidth / Math.max(1, sourceWidth);
  const scaleY = fit.drawHeight / Math.max(1, sourceHeight);
  const mapped = corners.map((point) => ({
    x: fit.dx + point.x * scaleX,
    y: fit.dy + point.y * scaleY,
  }));

  ctx.save();
  ctx.strokeStyle = "rgba(255,255,255,0.22)";
  ctx.lineWidth = 1;
  ctx.setLineDash([6, 4]);
  ctx.strokeRect(fit.dx + 0.5, fit.dy + 0.5, fit.drawWidth, fit.drawHeight);

  ctx.strokeStyle = "rgba(80, 180, 255, 0.95)";
  ctx.fillStyle = "rgba(80, 180, 255, 0.9)";
  ctx.lineWidth = 1.5;
  ctx.setLineDash([]);
  ctx.beginPath();
  ctx.moveTo(mapped[0].x, mapped[0].y);
  for (let i = 1; i < mapped.length; i++) {
    ctx.lineTo(mapped[i].x, mapped[i].y);
  }
  ctx.closePath();
  ctx.stroke();

  for (const point of mapped) {
    ctx.fillRect(point.x - 2, point.y - 2, 4, 4);
  }
  ctx.restore();
}

export function drawCropBounds(
  node: ComfyNode,
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  sourceWidth: number,
  sourceHeight: number,
): CropPreviewGeometry | null {
  if (!isCropNode(node)) return null;

  const state = getCropControlState(node, sourceWidth, sourceHeight);
  const crop = computeCropRect(
    sourceWidth,
    sourceHeight,
    state.aspectRatio,
    state.centerX,
    state.centerY,
    state.scale,
  );
  const fit = getFitPlacement(width, height, sourceWidth, sourceHeight);
  const scaleX = fit.drawWidth / Math.max(1, sourceWidth);
  const scaleY = fit.drawHeight / Math.max(1, sourceHeight);
  const left = fit.dx + crop.x * scaleX;
  const top = fit.dy + crop.y * scaleY;
  const cropWidth = crop.cropWidth * scaleX;
  const cropHeight = crop.cropHeight * scaleY;
  const metrics = getCropCanvasMetrics(left, top, cropWidth, cropHeight);

  ctx.save();
  ctx.fillStyle = "rgba(0,0,0,0.35)";
  ctx.beginPath();
  ctx.rect(0, 0, width, height);
  ctx.rect(left, top, cropWidth, cropHeight);
  ctx.fill("evenodd");

  ctx.strokeStyle = "rgba(235, 239, 140, 0.95)";
  ctx.lineWidth = 1.5;
  ctx.setLineDash([]);
  ctx.strokeRect(left + 0.5, top + 0.5, cropWidth, cropHeight);

  ctx.strokeStyle = "rgba(235, 239, 140, 0.35)";
  ctx.lineWidth = 1;
  ctx.setLineDash([2, 3]);
  const thirdX = cropWidth / 3;
  const thirdY = cropHeight / 3;
  for (let i = 1; i < 3; i++) {
    const x = left + thirdX * i;
    const y = top + thirdY * i;
    ctx.beginPath();
    ctx.moveTo(x, top);
    ctx.lineTo(x, top + cropHeight);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(left, y);
    ctx.lineTo(left + cropWidth, y);
    ctx.stroke();
  }

  const handleLength = Math.max(10, Math.min(16, Math.floor(Math.min(cropWidth, cropHeight) * 0.12)));
  const drawCorner = (x: number, y: number, sx: number, sy: number): void => {
    ctx.beginPath();
    ctx.moveTo(x, y + sy * handleLength);
    ctx.lineTo(x, y);
    ctx.lineTo(x + sx * handleLength, y);
    ctx.stroke();
  };

  ctx.strokeStyle = "rgba(235, 239, 140, 1)";
  ctx.lineWidth = 2;
  ctx.setLineDash([]);
  drawCorner(left, top, 1, 1);
  drawCorner(left + cropWidth, top, -1, 1);
  drawCorner(left, top + cropHeight, 1, -1);
  drawCorner(left + cropWidth, top + cropHeight, -1, -1);

  ctx.fillStyle = "rgba(235, 239, 140, 0.92)";
  for (const point of [metrics.topMid, metrics.rightMid, metrics.bottomMid, metrics.leftMid]) {
    ctx.fillRect(point.x - 3, point.y - 3, 6, 6);
  }
  ctx.restore();

  return {
    sourceWidth,
    sourceHeight,
    fitDx: fit.dx,
    fitDy: fit.dy,
    fitDrawWidth: fit.drawWidth,
    fitDrawHeight: fit.drawHeight,
    cropX: crop.x,
    cropY: crop.y,
    cropWidth: crop.cropWidth,
    cropHeight: crop.cropHeight,
    bbox: {
      x: crop.x,
      y: crop.y,
      width: crop.cropWidth,
      height: crop.cropHeight,
      sourceWidth,
      sourceHeight,
      coordinateSpace: "source",
    },
  };
}

export function drawCompBounds(
  node: ComfyNode,
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  sourceWidth: number,
  sourceHeight: number,
  layers: CompLayerPreviewGeometry[],
): void {
  if (!isCompNode(node) || layers.length === 0) return;
  const st = ensureState(node);
  const fit = getFitPlacement(width, height, sourceWidth, sourceHeight);

  ctx.save();
  for (const layer of layers) {
    const selected = layer.slot === st.compSelectedSlot;
    const metrics = getCompCanvasMetrics(layer, fit, sourceWidth, sourceHeight);
    const corners = [metrics.topLeft, metrics.topRight, metrics.bottomRight, metrics.bottomLeft];

    ctx.strokeStyle = selected ? "rgba(235, 239, 140, 0.98)" : "rgba(255,255,255,0.35)";
    ctx.lineWidth = selected ? 1.6 : 1;
    ctx.setLineDash(selected ? [] : [4, 4]);
    ctx.beginPath();
    ctx.moveTo(corners[0].x, corners[0].y);
    for (let index = 1; index < corners.length; index++) {
      ctx.lineTo(corners[index].x, corners[index].y);
    }
    ctx.closePath();
    ctx.stroke();

    if (!selected) continue;
    ctx.fillStyle = "rgba(235, 239, 140, 0.95)";
    for (const point of corners) {
      ctx.fillRect(point.x - 3, point.y - 3, 6, 6);
    }
    ctx.strokeStyle = "rgba(235, 239, 140, 0.8)";
    ctx.lineWidth = 1.25;
    ctx.beginPath();
    ctx.moveTo(metrics.topMid.x, metrics.topMid.y);
    ctx.lineTo(metrics.rotationHandle.x, metrics.rotationHandle.y);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(metrics.rotationHandle.x, metrics.rotationHandle.y, 5, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

export function drawRampBounds(
  node: ComfyNode,
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  sourceWidth: number,
  sourceHeight: number,
): RampPreviewGeometry | null {
  if (!isRampNode(node)) return null;

  const fit = getFitPlacement(width, height, sourceWidth, sourceHeight);
  const geometry: RampPreviewGeometry = {
    sourceWidth,
    sourceHeight,
    fitDx: fit.dx,
    fitDy: fit.dy,
    fitDrawWidth: fit.drawWidth,
    fitDrawHeight: fit.drawHeight,
  };
  const points = rampControlPoints(node, geometry);

  ctx.save();
  ctx.strokeStyle = "rgba(126, 214, 255, 0.92)";
  ctx.lineWidth = 2;
  ctx.setLineDash([]);
  ctx.beginPath();
  ctx.moveTo(points.start.x, points.start.y);
  ctx.lineTo(points.end.x, points.end.y);
  ctx.stroke();

  const drawHandle = (x: number, y: number, label: string, fill: string): void => {
    ctx.fillStyle = fill;
    ctx.strokeStyle = "rgba(10, 12, 16, 0.92)";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(x, y, 7, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = "rgba(255,255,255,0.96)";
    ctx.font = "11px sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "bottom";
    ctx.fillText(label, x, y - 10);
  };

  drawHandle(points.start.x, points.start.y, "A", "rgba(255, 196, 87, 0.95)");
  drawHandle(points.end.x, points.end.y, "B", "rgba(86, 208, 255, 0.95)");
  ctx.restore();

  return geometry;
}

export function drawCornerPinBounds(
  node: ComfyNode,
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  sourceWidth: number,
  sourceHeight: number,
): CornerPinPreviewGeometry | null {
  if (!isCornerPinNode(node)) return null;
  const fit = getFitPlacement(width, height, sourceWidth, sourceHeight);
  const geometry: CornerPinPreviewGeometry = {
    sourceWidth,
    sourceHeight,
    fitDx: fit.dx,
    fitDy: fit.dy,
    fitDrawWidth: fit.drawWidth,
    fitDrawHeight: fit.drawHeight,
  };
  const points = cornerPinControlPoints(node, geometry);

  ctx.save();
  ctx.strokeStyle = "rgba(98, 224, 255, 0.96)";
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(points.tl.x, points.tl.y);
  ctx.lineTo(points.tr.x, points.tr.y);
  ctx.lineTo(points.br.x, points.br.y);
  ctx.lineTo(points.bl.x, points.bl.y);
  ctx.closePath();
  ctx.stroke();

  ctx.strokeStyle = "rgba(98, 224, 255, 0.35)";
  ctx.setLineDash([5, 4]);
  ctx.beginPath();
  ctx.moveTo(points.tl.x, points.tl.y);
  ctx.lineTo(points.br.x, points.br.y);
  ctx.moveTo(points.tr.x, points.tr.y);
  ctx.lineTo(points.bl.x, points.bl.y);
  ctx.stroke();
  ctx.setLineDash([]);

  const labels: Record<CornerPinHandle, string> = { tl: "TL", tr: "TR", bl: "BL", br: "BR" };
  for (const key of ["tl", "tr", "bl", "br"] as CornerPinHandle[]) {
    const point = points[key];
    ctx.fillStyle = "rgba(98, 224, 255, 0.95)";
    ctx.strokeStyle = "rgba(10, 18, 24, 0.95)";
    ctx.lineWidth = 1.25;
    ctx.beginPath();
    ctx.arc(point.x, point.y, 5.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = "rgba(255,255,255,0.95)";
    ctx.font = "10px sans-serif";
    ctx.fillText(labels[key], point.x + 8, point.y - 8);
  }
  ctx.restore();

  return geometry;
}

export function drawPadOutBounds(
  node: ComfyNode,
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  outputWidth: number,
  outputHeight: number,
  fixedSourceWidth: number = 0,
  fixedSourceHeight: number = 0,
): PadOutPreviewGeometry | null {
  if (!isPadOutNode(node)) return null;
  const snap = Math.max(1, Math.round(widgetNumber(node, "snap_to_multiple", 1)));
  const snapPad = (value: number): number => snap <= 1 ? Math.max(0, Math.round(value)) : Math.max(0, Math.round(Math.round(value) / snap) * snap);
  const fixed = fixedPadOutGeometry(node, fixedSourceWidth || outputWidth, fixedSourceHeight || outputHeight);
  const padLeft = fixed?.padLeft ?? snapPad(widgetNumber(node, "pad_left", 0));
  const padTop = fixed?.padTop ?? snapPad(widgetNumber(node, "pad_top", 0));
  const padRight = fixed?.padRight ?? snapPad(widgetNumber(node, "pad_right", 0));
  const padBottom = fixed?.padBottom ?? snapPad(widgetNumber(node, "pad_bottom", 0));
  const sourceWidth = fixed?.sourceWidth ?? (fixedSourceWidth || Math.max(1, outputWidth - padLeft - padRight));
  const sourceHeight = fixed?.sourceHeight ?? (fixedSourceHeight || Math.max(1, outputHeight - padTop - padBottom));
  const effectiveOutputWidth = sourceWidth + padLeft + padRight;
  const effectiveOutputHeight = sourceHeight + padTop + padBottom;
  const fit = getFitPlacement(width, height, effectiveOutputWidth, effectiveOutputHeight);
  const scaleX = fit.drawWidth / Math.max(1, effectiveOutputWidth);
  const scaleY = fit.drawHeight / Math.max(1, effectiveOutputHeight);
  const left = fit.dx + padLeft * scaleX;
  const top = fit.dy + padTop * scaleY;
  const innerWidth = sourceWidth * scaleX;
  const innerHeight = sourceHeight * scaleY;

  const drawLabel = (text: string, centerX: number, centerY: number): void => {
    ctx.save();
    ctx.font = "11px ui-monospace, SFMono-Regular, Consolas, monospace";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    const metrics = ctx.measureText(text);
    const boxWidth = Math.ceil(metrics.width + 14);
    const boxHeight = 20;
    const x = Math.round(centerX - boxWidth / 2);
    const y = Math.round(centerY - boxHeight / 2);
    ctx.fillStyle = "rgba(0,0,0,0.58)";
    ctx.fillRect(x, y, boxWidth, boxHeight);
    ctx.strokeStyle = "rgba(255,255,255,0.14)";
    ctx.strokeRect(x + 0.5, y + 0.5, boxWidth - 1, boxHeight - 1);
    ctx.fillStyle = "rgba(255,255,255,0.92)";
    ctx.fillText(text, x + boxWidth / 2, y + boxHeight / 2 + 0.5);
    ctx.restore();
  };

  ctx.save();

  // Dark overlay on padding zones (evenodd: outer frame minus inner source box).
  ctx.fillStyle = "rgba(0,0,0,0.32)";
  ctx.beginPath();
  ctx.rect(fit.dx, fit.dy, fit.drawWidth, fit.drawHeight);
  ctx.rect(left, top, innerWidth, innerHeight);
  ctx.fill("evenodd");

  // Inner box: cyan border — the source image boundary.
  ctx.strokeStyle = "rgba(98, 224, 255, 0.88)";
  ctx.lineWidth = 1.4;
  ctx.setLineDash([5, 3]);
  ctx.strokeRect(left + 0.5, top + 0.5, innerWidth, innerHeight);
  ctx.setLineDash([]);

  // Outer frame: dashed border + 8 resize handles (corners + mid-edges).
  ctx.strokeStyle = "rgba(255, 255, 255, 0.55)";
  ctx.lineWidth = 1;
  ctx.setLineDash([4, 4]);
  ctx.strokeRect(fit.dx + 0.5, fit.dy + 0.5, fit.drawWidth, fit.drawHeight);
  ctx.setLineDash([]);

  const mx = fit.dx + fit.drawWidth / 2;
  const my = fit.dy + fit.drawHeight / 2;
  const outerHandles = fixed ? [
    { x: left, y: top }, { x: left + innerWidth, y: top },
    { x: left, y: top + innerHeight }, { x: left + innerWidth, y: top + innerHeight },
  ] : [
    { x: fit.dx,                y: fit.dy },
    { x: mx,                    y: fit.dy },
    { x: fit.dx + fit.drawWidth, y: fit.dy },
    { x: fit.dx + fit.drawWidth, y: my },
    { x: fit.dx + fit.drawWidth, y: fit.dy + fit.drawHeight },
    { x: mx,                    y: fit.dy + fit.drawHeight },
    { x: fit.dx,                y: fit.dy + fit.drawHeight },
    { x: fit.dx,                y: my },
  ];
  ctx.fillStyle = fixed ? "rgba(98, 224, 255, 0.95)" : "rgba(255, 255, 255, 0.95)";
  for (const pt of outerHandles) {
    ctx.fillRect(pt.x - 4, pt.y - 4, 8, 8);
  }

  drawLabel(`${effectiveOutputWidth}×${effectiveOutputHeight}`, fit.dx + fit.drawWidth / 2, fit.dy + fit.drawHeight - 14);
  if (padTop > 0) drawLabel(`T ${padTop}`, fit.dx + fit.drawWidth / 2, fit.dy + Math.max(12, (top - fit.dy) / 2));
  if (padBottom > 0) drawLabel(`B ${padBottom}`, fit.dx + fit.drawWidth / 2, top + innerHeight + Math.max(12, (fit.dy + fit.drawHeight - (top + innerHeight)) / 2));
  if (padLeft > 0) drawLabel(`L ${padLeft}`, fit.dx + Math.max(18, (left - fit.dx) / 2), fit.dy + fit.drawHeight / 2);
  if (padRight > 0) drawLabel(`R ${padRight}`, left + innerWidth + Math.max(18, (fit.dx + fit.drawWidth - (left + innerWidth)) / 2), fit.dy + fit.drawHeight / 2);

  ctx.restore();

  return {
    sourceWidth,
    sourceHeight,
    outputWidth: effectiveOutputWidth,
    outputHeight: effectiveOutputHeight,
    padLeft,
    padTop,
    padRight,
    padBottom,
    fitDx: fit.dx,
    fitDy: fit.dy,
    fitDrawWidth: fit.drawWidth,
    fitDrawHeight: fit.drawHeight,
  };
}

export type HudAnchor = "bottom-center" | "top-left" | "top-right";

/**
 * Shared pill-shaped HUD chip: rounded background, a small accent dot (colour
 * carries meaning — e.g. blue for "frame position", amber for "output size"),
 * and auto-sized monospace text. Every canvas-drawn overlay badge in this file
 * renders through this one function so they share a single visual language.
 */
function drawHudPill(ctx: CanvasRenderingContext2D, canvasSize: number, anchor: HudAnchor, text: string, accent: string = "rgba(255,255,255,0.85)"): void {
  ctx.save();
  ctx.font = "11px ui-monospace, SFMono-Regular, Consolas, monospace";
  ctx.textBaseline = "middle";
  const metrics = ctx.measureText(text);
  const padX = 10;
  const dotRadius = 3;
  const dotGap = 6;
  const h = 20;
  const w = Math.ceil(metrics.width + padX * 2 + dotRadius * 2 + dotGap);

  let x: number;
  let y: number;
  if (anchor === "bottom-center") {
    x = Math.round((canvasSize - w) / 2);
    y = canvasSize - h - 10;
  } else if (anchor === "top-right") {
    x = canvasSize - w - 8;
    y = 8;
  } else {
    x = 8;
    y = 8;
  }

  const r = h / 2;
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
  ctx.fillStyle = "rgba(14,16,20,0.72)";
  ctx.fill();
  ctx.lineWidth = 1;
  ctx.strokeStyle = "rgba(255,255,255,0.14)";
  ctx.stroke();

  const dotCx = x + padX;
  const dotCy = y + h / 2;
  ctx.beginPath();
  ctx.arc(dotCx, dotCy, dotRadius, 0, Math.PI * 2);
  ctx.fillStyle = accent;
  ctx.fill();

  ctx.fillStyle = "rgba(255,255,255,0.92)";
  ctx.fillText(text, dotCx + dotRadius + dotGap, dotCy + 0.5);
  ctx.restore();
}

const FRAME_HUD_ACCENT = "rgba(96,165,250,0.95)"; // blue: "where am I in the sequence"

function drawFrameNumberOverlay(ctx: CanvasRenderingContext2D, canvasSize: number, frameIndex: number | null, frameCount: number): void {
  if (frameIndex == null || !Number.isFinite(frameIndex)) return;
  // A single still image has nothing to count — the chip would just be noise.
  if (!Number.isFinite(frameCount) || frameCount <= 1) return;
  const digits = String(frameCount).length;
  // Display is 1-indexed ("3 / 24") to read like a normal frame counter; the
  // internal frameIndex driving playback stays 0-indexed.
  const current = (Math.max(0, Math.round(frameIndex)) + 1).toString().padStart(digits, "0");
  const total = frameCount.toString().padStart(digits, "0");
  drawHudPill(ctx, canvasSize, "bottom-center", `${current} / ${total}`, FRAME_HUD_ACCENT);
}

const OUTPUT_HUD_ACCENT = "rgba(251,191,36,0.95)"; // amber, matches the dashed output-bounds outline

/** Real output pixel size, e.g. for PadOut where the output canvas extends past the source content. */
function drawOutputSizePill(ctx: CanvasRenderingContext2D, canvasSize: number, outputWidth: number, outputHeight: number): void {
  const w = Math.max(1, Math.round(outputWidth));
  const h = Math.max(1, Math.round(outputHeight));
  drawHudPill(ctx, canvasSize, "top-right", `${w} × ${h}`, OUTPUT_HUD_ACCENT);
}

/** Size the canvas for the render resolution and scale its context to preview units. */
function beginPreviewDraw(st: NodeState, ctx: CanvasRenderingContext2D, canvasSize: number): number {
  const canvas = st.canvas!;
  if (canvas.width !== canvasSize) canvas.width = canvasSize;
  if (canvas.height !== canvasSize) canvas.height = canvasSize;
  st.previewSize = canvas.offsetWidth || canvasSize;
  const ratio = canvasSize / st.previewSize;
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  return st.previewSize;
}

export function blit(
  node: ComfyNode,
  st: NodeState,
  source: CanvasImageSource,
  canvasSize: number,
  sourceWidth?: number,
  sourceHeight?: number,
): void {
  if (!st.canvas) return;
  hideNativeMediaPreview(st);
  const ctx = st.canvas.getContext("2d");
  if (!ctx) return;
  const size = beginPreviewDraw(st, ctx, canvasSize);
  const imgEl = source as HTMLImageElement;
  const vidEl = source as HTMLVideoElement;
  const canvasEl = source as HTMLCanvasElement;
  const resolvedWidth = Math.max(
    1,
    Math.round(
      sourceWidth
      ?? (imgEl.naturalWidth > 0 ? imgEl.naturalWidth : undefined)
      ?? (vidEl.videoWidth > 0 ? vidEl.videoWidth : undefined)
      ?? canvasEl.width
      ?? 1,
    ),
  );
  const resolvedHeight = Math.max(
    1,
    Math.round(
      sourceHeight
      ?? (imgEl.naturalHeight > 0 ? imgEl.naturalHeight : undefined)
      ?? (vidEl.videoHeight > 0 ? vidEl.videoHeight : undefined)
      ?? canvasEl.height
      ?? 1,
    ),
  );
  st.previewSourceWidth = resolvedWidth;
  st.previewSourceHeight = resolvedHeight;

  st.previewLastSource = source;
  syncVideoTransport(node);
  const padOutActive = isPadOutNode(node) && !widgetBoolean(node, "bypass", false);
  const padOutSw = padOutActive ? (st.padOutSourceWidth || resolvedWidth) : 0;
  const padOutSh = padOutActive ? (st.padOutSourceHeight || resolvedHeight) : 0;
  const padGeometry = padOutActive ? resolvePadOutGeometry(padOutSw, padOutSh, node) : null;
  const padOutFit = padGeometry ? getFitPlacement(size, size, padGeometry.outWidth, padGeometry.outHeight) : null;
  const fit = getFitPlacement(size, size, resolvedWidth, resolvedHeight);
  st.fitGeometry = fit;

  // Draw uses Ctrl+scroll for zoom and Ctrl+drag for pan; plain scroll changes brush size.
  // The same previewZoom/panX/panY state applies — no restriction needed.
  const zoom = Math.max(0.35, st.previewZoom ?? 1);
  const panX = st.previewPanX ?? 0;
  const panY = st.previewPanY ?? 0;
  const hasTransform = zoom !== 1 || panX !== 0 || panY !== 0;

  ctx.clearRect(0, 0, size, size);
  if (hasTransform) {
    ctx.save();
    ctx.translate(size / 2 + panX, size / 2 + panY);
    ctx.scale(zoom, zoom);
    ctx.translate(-size / 2, -size / 2);
  }

  ctx.imageSmoothingEnabled = true;
  if (padOutFit) {
    const rendered = renderPadOutCanvases(node, source as HTMLCanvasElement, st.previewFrameIndex ?? 0, true, canvasSize, padOutSw, padOutSh);
    ctx.drawImage(rendered.image, padOutFit.dx, padOutFit.dy, padOutFit.drawWidth, padOutFit.drawHeight);
  } else {
    ctx.drawImage(source, fit.dx, fit.dy, fit.drawWidth, fit.drawHeight);
  }

  // A native video surface continues playing smoothly even when the graph's
  // animation loop is busy. Leave a transparent window in the canvas overlay.
  let nativeRect: { x: number; y: number; width: number; height: number } | null = null;
  if (padOutFit && padGeometry && widgetString(node, "fill_mode", "constant") === "constant") {
    const fixed = fixedPadOutGeometry(node, padOutSw, padOutSh);
    const sw = fixed?.sourceWidth ?? padOutSw, sh = fixed?.sourceHeight ?? padOutSh;
    nativeRect = {
      x: padOutFit.dx + padGeometry.padLeft * padOutFit.drawWidth / padGeometry.outWidth,
      y: padOutFit.dy + padGeometry.padTop * padOutFit.drawHeight / padGeometry.outHeight,
      width: sw * padOutFit.drawWidth / padGeometry.outWidth,
      height: sh * padOutFit.drawHeight / padGeometry.outHeight,
    };
  }
  if (!hasTransform && nativeRect && placeVideoSurface(node, nativeRect, size)) {
    ctx.clearRect(nativeRect.x, nativeRect.y, nativeRect.width, nativeRect.height);
  } else hideVideoSurface(node);

  if (isDrawNode(node)) {
    st.drawGeometry = {
      sourceWidth: resolvedWidth,
      sourceHeight: resolvedHeight,
      fitDx: fit.dx,
      fitDy: fit.dy,
      fitDrawWidth: fit.drawWidth,
      fitDrawHeight: fit.drawHeight,
    };
  } else {
    st.drawGeometry = null;
  }
  st.cropGeometry = drawCropBounds(node, ctx, size, size, resolvedWidth, resolvedHeight);
  st.rampGeometry = drawRampBounds(node, ctx, size, size, resolvedWidth, resolvedHeight);
  st.cornerPinGeometry = drawCornerPinBounds(node, ctx, size, size, resolvedWidth, resolvedHeight);
  st.rotoGeometry = drawRotoBounds(node, ctx, size, size, resolvedWidth, resolvedHeight, fit);
  const effOW = padGeometry?.outWidth ?? resolvedWidth;
  const effOH = padGeometry?.outHeight ?? resolvedHeight;
  st.padOutGeometry = padOutActive ? drawPadOutBounds(node, ctx, size, size, effOW, effOH, padOutSw, padOutSh) : null;
  drawTransformBounds(node, ctx, size, size, resolvedWidth, resolvedHeight);
  drawCompBounds(node, ctx, size, size, st.compOutputWidth || resolvedWidth, st.compOutputHeight || resolvedHeight, st.compLayers);
  // Only PadOut's output canvas differs from the plain source fit (it extends
  // past the source with padding) — everywhere else this would just retrace
  // the image's own edge, so it stays hidden for every other node.
  if (padOutFit) {
    drawOutputBounds(ctx, padOutFit);
    drawOutputSizePill(ctx, size, effOW, effOH);
  }

  if (isPreviewNode(node)) drawWipeLine(node, ctx);
  if (hasTransform) ctx.restore();
  drawFrameNumberOverlay(ctx, size, st.previewFrameIndex, st.previewFrameCount);
  if (isPreviewNode(node)) {
    drawPreviewScope(node, ctx, size);
    const label = getViewLabel(node);
    if (label) drawHudPill(ctx, size, "top-left", label, COMPARE_HUD_ACCENT);
  }
}

const COMPARE_HUD_ACCENT = "rgba(244,114,182,0.95)"; // pink: "this is a compare overlay, not the plain result"

export function tryRenderNativePreview(node: ComfyNode, st: NodeState, canvasSize: number): boolean {
  if (isCropNode(node) || isCompNode(node) || isDrawNode(node) || isPadOutNode(node) || isCornerPinNode(node) || isRampNode(node) || isRotoNode(node)) return false;
  if (st.nativeDirty) return false;
  if (showNativeMediaPreview(node, st, canvasSize)) {
    setInfo(st, "Node preview (media)");
    return true;
  }
  const img = getNativePreviewImage(node);
  if (!img) return false;
  if (!img.complete) {
    img.decode?.().catch(() => {});
    return false;
  }

  const sourceWidth = img.naturalWidth || img.width || 1;
  const sourceHeight = img.naturalHeight || img.height || 1;
  blit(node, st, img, canvasSize, sourceWidth, sourceHeight);
  setInfo(st, st.nativeAnimated ? "Node preview (animated)" : "Node preview");
  return true;
}
