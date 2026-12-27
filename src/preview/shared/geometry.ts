import type { NodeState } from "../../types.js";

export interface FitPlacement {
  dx: number;
  dy: number;
  drawWidth: number;
  drawHeight: number;
}

export function clampPreviewZoom(zoom: number): number {
  return Math.max(0.35, Math.min(6, zoom));
}

/**
 * Converts a screen-space canvas pixel position (from getCanvasPointer) to world-space
 * (the pre-zoom/pan coordinate space in which geometry objects store their positions).
 *
 * Inverse of the blit transform:
 *   screen = zoom * (world - half) + half + pan
 *   world  = (screen - pan - half) / zoom + half
 */
export function screenToWorld(
  x: number,
  y: number,
  zoom: number,
  panX: number,
  panY: number,
  canvasSize: number,
): { x: number; y: number } {
  const half = canvasSize / 2;
  return {
    x: (x - panX - half) / zoom + half,
    y: (y - panY - half) / zoom + half,
  };
}

export function getFitPlacement(width: number, height: number, sourceWidth: number, sourceHeight: number): FitPlacement {
  const safeWidth = Math.max(1, sourceWidth);
  const safeHeight = Math.max(1, sourceHeight);
  const scale = Math.min(width / safeWidth, height / safeHeight);
  const drawWidth = Math.max(1, Math.floor(safeWidth * scale));
  const drawHeight = Math.max(1, Math.floor(safeHeight * scale));
  const dx = Math.floor((width - drawWidth) / 2);
  const dy = Math.floor((height - drawHeight) / 2);
  return { dx, dy, drawWidth, drawHeight };
}

/**
 * Traces the output canvas bounds. Only meaningful when those bounds differ
 * from the plain source fit (e.g. PadOut's padding) — the caller is
 * responsible for only drawing this when that's actually the case, since for
 * most nodes it would just retrace the image's own edge.
 */
export function drawOutputBounds(ctx: CanvasRenderingContext2D, fit: FitPlacement): void {
  ctx.save();
  ctx.strokeStyle = "rgba(251,191,36,0.55)";
  ctx.lineWidth = 1;
  ctx.setLineDash([6, 4]);
  ctx.strokeRect(fit.dx + 0.5, fit.dy + 0.5, fit.drawWidth, fit.drawHeight);
  ctx.setLineDash([]);
  ctx.restore();
}

/** Pointer position in preview units (see NodeState.previewSize), before zoom and pan. */
export function getPreviewPointer(st: NodeState, event: MouseEvent): { x: number; y: number } {
  const rect = st.canvas!.getBoundingClientRect();
  if (rect.width < 1 || rect.height < 1) return { x: 0, y: 0 };
  return {
    x: (event.clientX - rect.left) * st.previewSize / rect.width,
    y: (event.clientY - rect.top) * st.previewSize / rect.height,
  };
}

/** Pointer position in the coordinates of the drawn picture and its handles. */
export function getPreviewWorldPoint(st: NodeState, event: MouseEvent): { x: number; y: number } {
  const point = getPreviewPointer(st, event);
  return screenToWorld(point.x, point.y, st.previewZoom ?? 1, st.previewPanX ?? 0, st.previewPanY ?? 0, st.previewSize);
}

export function getCanvasPointer(canvas: HTMLCanvasElement, event: PointerEvent): { x: number; y: number } {
  const rect = canvas.getBoundingClientRect();
  // Guard against detached or zero-size canvas (Node 2.0 deferred DOM insertion).
  if (rect.width < 1 || rect.height < 1) return { x: 0, y: 0 };
  const scaleX = canvas.width / rect.width;
  const scaleY = canvas.height / rect.height;
  return {
    x: (event.clientX - rect.left) * scaleX,
    y: (event.clientY - rect.top) * scaleY,
  };
}
