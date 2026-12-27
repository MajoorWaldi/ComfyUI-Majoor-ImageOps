import type { ComfyNode, RampHandle, RampPreviewGeometry } from "../../types.js";
import { resolveImageOpsClassName } from "../shared/classes.js";
import { findWidget, setWidgetValue, widgetNumber, widgetString } from "../shared/widgets.js";

export const NODE_CLASS = "ImageOpsRamp";

export function isNode(node: ComfyNode): boolean {
  return resolveImageOpsClassName(node?.comfyClass) === NODE_CLASS;
}

export function getRampInfoText(node: ComfyNode): string {
  const width = Math.max(1, Math.round(widgetNumber(node, "width", 1024)));
  const height = Math.max(1, Math.round(widgetNumber(node, "height", 1024)));
  const frameCount = Math.max(1, Math.round(widgetNumber(node, "frame_count", 1)));
  const shape = widgetString(node, "ramp_shape", "linear");
  return `Ramp preview (${shape}, ${width}x${height}, frames ${frameCount})`;
}

export function rampCanvasPoint(geometry: RampPreviewGeometry, xNorm: number, yNorm: number): { x: number; y: number } {
  return {
    x: geometry.fitDx + xNorm * geometry.fitDrawWidth,
    y: geometry.fitDy + yNorm * geometry.fitDrawHeight,
  };
}

export function rampControlPoints(node: ComfyNode, geometry: RampPreviewGeometry): Record<RampHandle, { x: number; y: number }> {
  return {
    start: rampCanvasPoint(geometry, widgetNumber(node, "start_x", 0), widgetNumber(node, "start_y", 0.5)),
    end: rampCanvasPoint(geometry, widgetNumber(node, "end_x", 1), widgetNumber(node, "end_y", 0.5)),
  };
}

export function getRampHit(node: ComfyNode, geometry: RampPreviewGeometry | null, x: number, y: number): RampHandle | null {
  if (!geometry) return null;
  const points = rampControlPoints(node, geometry);
  const threshold = 14;
  for (const key of ["start", "end"] as RampHandle[]) {
    const point = points[key];
    const dx = x - point.x;
    const dy = y - point.y;
    if (dx * dx + dy * dy <= threshold * threshold) return key;
  }
  return null;
}

export function rampCanvasToNormalized(geometry: RampPreviewGeometry, x: number, y: number): { xNorm: number; yNorm: number } {
  return {
    xNorm: Math.max(-2, Math.min(3, (x - geometry.fitDx) / Math.max(1, geometry.fitDrawWidth))),
    yNorm: Math.max(-2, Math.min(3, (y - geometry.fitDy) / Math.max(1, geometry.fitDrawHeight))),
  };
}

export function setRampHandle(node: ComfyNode, handle: RampHandle, xNorm: number, yNorm: number, notify: boolean = true): void {
  if (handle === "start") {
    setWidgetValue(findWidget(node, "start_x"), xNorm, { notify });
    setWidgetValue(findWidget(node, "start_y"), yNorm, { notify });
  } else {
    setWidgetValue(findWidget(node, "end_x"), xNorm, { notify });
    setWidgetValue(findWidget(node, "end_y"), yNorm, { notify });
  }
}
