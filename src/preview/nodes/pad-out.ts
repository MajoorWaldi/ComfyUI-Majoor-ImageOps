import type { ComfyNode, NodeInteractionContext, PadOutDragMode, PadOutPreviewGeometry } from "../../types.js";
import { addControl, findWidget, setWidgetValue, showWidgets, widgetNumber, widgetString } from "../shared/widgets.js";

export const NODE_CLASS = "ImageOpsPadOut";

const TARGET_RATIO_MAP: Record<string, number> = {
  "1:1": 1,
  "square": 1,
  "nearest_square": 1,
  "16:9": 16 / 9,
  "9:16": 9 / 16,
  "4:3": 4 / 3,
  "3:4": 3 / 4,
};

type PadOutFrame = {
  sourceWidth: number;
  sourceHeight: number;
  padLeft: number;
  padTop: number;
  padRight: number;
  padBottom: number;
  outWidth: number;
  outHeight: number;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  centerX: number;
  centerY: number;
};

export function isNode(node: ComfyNode): boolean {
  return String(node?.comfyClass ?? "") === NODE_CLASS;
}

function normalizeTargetFormat(value: string): string {
  return String(value || "custom").trim().toLowerCase().replace(/[-\s]+/g, "_");
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function projectedWidth(deltaX: number, deltaY: number, targetRatio: number): number {
  const ratio = Math.max(0.0001, targetRatio);
  return (deltaX + deltaY / ratio) / (1 + 1 / (ratio * ratio));
}

export function getPadOutInfoText(node: ComfyNode, width: number, height: number): string {
  const g = fixedPadOutGeometry(node, width, height);
  const frame = g ?? getPadOutFrame(node);
  return `Pad Out (${frame.outWidth}x${frame.outHeight})`;
}

/** Only show the widgets the current operation reads. */
export function syncPadOutWidgets(node: ComfyNode): void {
  if (!isNode(node)) return;
  const fixed = widgetString(node, "canvas_mode", "legacy_padding") === "fixed";
  const fill = widgetString(node, "fill_mode", "constant");
  showWidgets(node, {
    pad_left: !fixed,
    pad_top: !fixed,
    pad_right: !fixed,
    pad_bottom: !fixed,
    canvas_width: fixed,
    canvas_height: fixed && getPadOutTargetRatio(node) == null,
    image_scale: fixed,
    position_x: fixed,
    position_y: fixed,
    fit_image: fixed,
    center_image: fixed,
    fill_color: fill === "constant",
    blur_radius: fill === "blurry",
  });
}

function padValue(value: number): number {
  return Math.max(0, Math.round(value));
}

export function getPadOutTargetRatio(node: ComfyNode): number | null {
  return TARGET_RATIO_MAP[normalizeTargetFormat(widgetString(node, "target_format", "custom"))] ?? null;
}

function getPadOutSourceSize(node: ComfyNode, geometry: PadOutPreviewGeometry | null = null): { sourceWidth: number; sourceHeight: number } {
  if (geometry?.sourceWidth && geometry?.sourceHeight) {
    return { sourceWidth: geometry.sourceWidth, sourceHeight: geometry.sourceHeight };
  }
  const st = node.__imageops_state as any;
  const sourceWidth = Math.max(1, Math.round(Number(st?.padOutSourceWidth) || Number(st?.padOutBackendSourceW) || Number(st?.previewSourceWidth) || 1));
  const sourceHeight = Math.max(1, Math.round(Number(st?.padOutSourceHeight) || Number(st?.padOutBackendSourceH) || Number(st?.previewSourceHeight) || 1));
  return { sourceWidth, sourceHeight };
}

export function getPadOutFrame(node: ComfyNode, geometry: PadOutPreviewGeometry | null = null): PadOutFrame {
  const { sourceWidth, sourceHeight } = getPadOutSourceSize(node, geometry);
  const padLeft = padValue(widgetNumber(node, "pad_left", geometry?.padLeft ?? 0));
  const padTop = padValue(widgetNumber(node, "pad_top", geometry?.padTop ?? 0));
  const padRight = padValue(widgetNumber(node, "pad_right", geometry?.padRight ?? 0));
  const padBottom = padValue(widgetNumber(node, "pad_bottom", geometry?.padBottom ?? 0));
  const outWidth = Math.max(1, sourceWidth + padLeft + padRight);
  const outHeight = Math.max(1, sourceHeight + padTop + padBottom);
  const x1 = -padLeft;
  const y1 = -padTop;
  const x2 = sourceWidth + padRight;
  const y2 = sourceHeight + padBottom;
  return {
    sourceWidth,
    sourceHeight,
    padLeft,
    padTop,
    padRight,
    padBottom,
    outWidth,
    outHeight,
    x1,
    y1,
    x2,
    y2,
    centerX: (x1 + x2) / 2,
    centerY: (y1 + y2) / 2,
  };
}

export function setPadOutPadding(node: ComfyNode, left: number, top: number, right: number, bottom: number, notify: boolean = true): void {
  setWidgetValue(findWidget(node, "pad_left"), padValue(left), { notify });
  setWidgetValue(findWidget(node, "pad_top"), padValue(top), { notify });
  setWidgetValue(findWidget(node, "pad_right"), padValue(right), { notify });
  setWidgetValue(findWidget(node, "pad_bottom"), padValue(bottom), { notify });
}

export function setPadOutOutputRect(node: ComfyNode, sourceWidth: number, sourceHeight: number, x1: number, y1: number, outWidth: number, outHeight: number, notify: boolean = true): void {
  const nextOutWidth = Math.max(sourceWidth, padValue(outWidth));
  const nextOutHeight = Math.max(sourceHeight, padValue(outHeight));
  const nextX1 = clamp(x1, sourceWidth - nextOutWidth, 0);
  const nextY1 = clamp(y1, sourceHeight - nextOutHeight, 0);
  const nextX2 = nextX1 + nextOutWidth;
  const nextY2 = nextY1 + nextOutHeight;
  const left = padValue(-nextX1);
  const top = padValue(-nextY1);
  const right = padValue(nextX2 - sourceWidth);
  const bottom = padValue(nextY2 - sourceHeight);
  setPadOutPadding(node, left, top, right, bottom, notify);
}

export function applyPadOutTargetFormat(node: ComfyNode, targetFormat: string): void {
  if (widgetString(node, "canvas_mode", "legacy_padding") === "fixed") return;
  const ratio = TARGET_RATIO_MAP[normalizeTargetFormat(targetFormat)] ?? null;
  if (ratio == null) return;
  const frame = getPadOutFrame(node);
  const sw = frame.sourceWidth;
  const sh = frame.sourceHeight;
  // Compute the minimum canvas that contains the source at the target ratio,
  // starting fresh from source dimensions (not current padded output) so that
  // switching ratios does not accumulate padding incoherently.
  let outWidth: number;
  let outHeight: number;
  if (sw / Math.max(1, sh) >= ratio) {
    // Source is wider than (or matches) the target ratio → expand height
    outWidth = sw;
    outHeight = sw / ratio;
  } else {
    // Source is taller → expand width
    outHeight = sh;
    outWidth = sh * ratio;
  }
  // Center the source inside the new canvas
  const x1 = (sw - outWidth) / 2;
  const y1 = (sh - outHeight) / 2;
  setPadOutOutputRect(node, sw, sh, x1, y1, outWidth, outHeight);
}

export function hydratePadOutTargetFormat(node: ComfyNode): void {
  if (!isNode(node)) return;
  const st = node.__imageops_state as any;
  if (st?.padOutRatioHydrated) return;
  if (st) st.padOutRatioHydrated = true;
  const targetFormat = widgetString(node, "target_format", "custom");
  const ratio = TARGET_RATIO_MAP[normalizeTargetFormat(targetFormat)] ?? null;
  if (ratio == null) return;
  const frame = getPadOutFrame(node);
  if (Math.abs(frame.outWidth / Math.max(1, frame.outHeight) - ratio) <= 0.015) return;
  applyPadOutTargetFormat(node, targetFormat);
}

export function attachPadOutControls(node: ComfyNode, ctx: NodeInteractionContext): void {
  if (!isNode(node)) return;
  if (node.size && node.size[0] < 360) node.setSize?.([360, node.size[1]]);
  const center = (): void => {
    setWidgetValue(findWidget(node, "position_x"), 0.5);
    setWidgetValue(findWidget(node, "position_y"), 0.5);
    ctx.refreshNode(node);
  };
  addControl(node, { type: "button", name: "fit_image", label: "Fit image" }, () => {
    setWidgetValue(findWidget(node, "image_scale"), 1);
    center();
  });
  addControl(node, { type: "button", name: "center_image", label: "Center" }, center);
  addControl(node, { type: "button", name: "reset_view", label: "Reset view" }, () => {
    const st = node.__imageops_state;
    if (!st) return;
    st.previewZoom = 1;
    st.previewPanX = 0;
    st.previewPanY = 0;
    ctx.refreshNode(node);
  });
}

export function getPadOutInteractionMode(geometry: PadOutPreviewGeometry | null, x: number, y: number): PadOutDragMode | "move" | null {
  if (!geometry) return null;

  const oLeft = geometry.fitDx;
  const oTop = geometry.fitDy;
  const oRight = geometry.fitDx + geometry.fitDrawWidth;
  const oBottom = geometry.fitDy + geometry.fitDrawHeight;
  const oMidX = (oLeft + oRight) / 2;
  const oMidY = (oTop + oBottom) / 2;

  const T = 12;
  const near = (px: number, py: number): boolean => Math.abs(x - px) <= T && Math.abs(y - py) <= T;

  if (near(oLeft, oTop)) return "nw";
  if (near(oRight, oTop)) return "ne";
  if (near(oLeft, oBottom)) return "sw";
  if (near(oRight, oBottom)) return "se";
  if (near(oMidX, oTop) && x >= oLeft && x <= oRight) return "n";
  if (near(oRight, oMidY) && y >= oTop && y <= oBottom) return "e";
  if (near(oMidX, oBottom) && x >= oLeft && x <= oRight) return "s";
  if (near(oLeft, oMidY) && y >= oTop && y <= oBottom) return "w";
  if (Math.abs(y - oTop) <= T && x > oLeft + T && x < oRight - T) return "n";
  if (Math.abs(x - oRight) <= T && y > oTop + T && y < oBottom - T) return "e";
  if (Math.abs(y - oBottom) <= T && x > oLeft + T && x < oRight - T) return "s";
  if (Math.abs(x - oLeft) <= T && y > oTop + T && y < oBottom - T) return "w";
  // Dragging anywhere inside the output frame repositions the source within the
  // fixed output size. Edge and corner handles above still take precedence.
  if (x >= oLeft + T && x <= oRight - T && y >= oTop + T && y <= oBottom - T) return "move";
  return null;
}

export function getPadOutCursor(mode: PadOutDragMode | "move" | null): string {
  switch (mode) {
    case "move": return "move";
    case "n":
    case "s":
      return "ns-resize";
    case "e":
    case "w":
      return "ew-resize";
    case "nw":
    case "se":
      return "nwse-resize";
    case "ne":
    case "sw":
      return "nesw-resize";
    default:
      return "default";
  }
}

export function dragLockedPadOutFrame(
  node: ComfyNode,
  geometry: PadOutPreviewGeometry,
  mode: PadOutDragMode,
  deltaX: number,
  deltaY: number,
  startPadLeft: number,
  startPadTop: number,
  startPadRight: number,
  startPadBottom: number,
  notify: boolean = true,
): void {
  const ratio = getPadOutTargetRatio(node);
  if (ratio == null) return;

  const sourceWidth = geometry.sourceWidth;
  const sourceHeight = geometry.sourceHeight;
  const startX1 = -startPadLeft;
  const startY1 = -startPadTop;
  const startOutWidth = sourceWidth + startPadLeft + startPadRight;
  const startOutHeight = sourceHeight + startPadTop + startPadBottom;
  const startX2 = startX1 + startOutWidth;
  const startY2 = startY1 + startOutHeight;
  const startCenterX = startX1 + startOutWidth / 2;
  const startCenterY = startY1 + startOutHeight / 2;
  const minOutWidth = Math.max(sourceWidth, sourceHeight * ratio);
  const minOutHeight = Math.max(sourceHeight, sourceWidth / ratio);

  let x1 = startX1;
  let y1 = startY1;
  let outWidth = startOutWidth;
  let outHeight = startOutHeight;

  if (mode === "n") {
    outHeight = Math.max(minOutHeight, startY2 - (startY1 + deltaY));
    outWidth = Math.max(minOutWidth, outHeight * ratio);
    x1 = startCenterX - outWidth / 2;
    y1 = startY2 - outHeight;
  } else if (mode === "s") {
    outHeight = Math.max(minOutHeight, startOutHeight + deltaY);
    outWidth = Math.max(minOutWidth, outHeight * ratio);
    x1 = startCenterX - outWidth / 2;
    y1 = startY1;
  } else if (mode === "w") {
    outWidth = Math.max(minOutWidth, startX2 - (startX1 + deltaX));
    outHeight = Math.max(minOutHeight, outWidth / ratio);
    x1 = startX2 - outWidth;
    y1 = startCenterY - outHeight / 2;
  } else if (mode === "e") {
    outWidth = Math.max(minOutWidth, startOutWidth + deltaX);
    outHeight = Math.max(minOutHeight, outWidth / ratio);
    x1 = startX1;
    y1 = startCenterY - outHeight / 2;
  } else if (mode === "nw") {
    outWidth = Math.max(minOutWidth, projectedWidth(startX2 - (startX1 + deltaX), startY2 - (startY1 + deltaY), ratio));
    outHeight = Math.max(minOutHeight, outWidth / ratio);
    x1 = startX2 - outWidth;
    y1 = startY2 - outHeight;
  } else if (mode === "ne") {
    outWidth = Math.max(minOutWidth, projectedWidth((startX2 + deltaX) - startX1, startY2 - (startY1 + deltaY), ratio));
    outHeight = Math.max(minOutHeight, outWidth / ratio);
    x1 = startX1;
    y1 = startY2 - outHeight;
  } else if (mode === "sw") {
    outWidth = Math.max(minOutWidth, projectedWidth(startX2 - (startX1 + deltaX), (startY2 + deltaY) - startY1, ratio));
    outHeight = Math.max(minOutHeight, outWidth / ratio);
    x1 = startX2 - outWidth;
    y1 = startY1;
  } else if (mode === "se") {
    outWidth = Math.max(minOutWidth, projectedWidth((startX2 + deltaX) - startX1, (startY2 + deltaY) - startY1, ratio));
    outHeight = Math.max(minOutHeight, outWidth / ratio);
    x1 = startX1;
    y1 = startY1;
  }

  setPadOutOutputRect(node, sourceWidth, sourceHeight, x1, y1, outWidth, outHeight, notify);
}

export function fixedPadOutGeometry(node: ComfyNode, sw: number, sh: number) {
  if (widgetString(node, "canvas_mode", "legacy_padding") !== "fixed") return null;
  const outWidth = Math.max(1, Math.round(widgetNumber(node, "canvas_width", 1024)));
  const ratio = getPadOutTargetRatio(node);
  const outHeight = Math.max(1, Math.round(ratio ? outWidth / ratio : widgetNumber(node, "canvas_height", 1024)));
  const scale = Math.min(outWidth / sw, outHeight / sh) * clamp(widgetNumber(node, "image_scale", 1), 0.001, 1);
  const sourceWidth = Math.max(1, Math.min(outWidth, Math.round(sw * scale)));
  const sourceHeight = Math.max(1, Math.min(outHeight, Math.round(sh * scale)));
  const padLeft = Math.round((outWidth - sourceWidth) * clamp(widgetNumber(node, "position_x", 0.5), 0, 1));
  const padTop = Math.round((outHeight - sourceHeight) * clamp(widgetNumber(node, "position_y", 0.5), 0, 1));
  return { sourceWidth, sourceHeight, outWidth, outHeight, padLeft, padTop, padRight: outWidth - sourceWidth - padLeft, padBottom: outHeight - sourceHeight - padTop };
}
