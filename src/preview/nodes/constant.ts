import type { ComfyNode } from "../../types.js";
import { resolveImageOpsClassName } from "../shared/classes.js";
import { findWidget, setWidgetValue, showWidgets, widgetNumber, widgetString } from "../shared/widgets.js";

export const NODE_CLASS = "ImageOpsConstant";

const RATIOS: Record<string, number> = { "1:1": 1, "3:4": 3 / 4, "4:3": 4 / 3, "16:9": 16 / 9, "9:16": 9 / 16 };
const MODE_LABELS: Record<string, string> = { constant: "Solid", checkerboard: "Checker", grid: "Grid" };

export function isNode(node: ComfyNode): boolean {
  return resolveImageOpsClassName(node?.comfyClass) === NODE_CLASS;
}

export function getConstantInfoText(node: ComfyNode): string {
  const width = Math.max(1, Math.round(widgetNumber(node, "width", 1024)));
  const height = Math.max(1, Math.round(widgetNumber(node, "height", 1024)));
  const frameCount = Math.max(1, Math.round(widgetNumber(node, "frame_count", 1)));
  return `${MODE_LABELS[widgetString(node, "mode", "constant")]} preview (${width}x${height}, frames ${frameCount})`;
}

export function syncConstantWidgets(node: ComfyNode, changedName?: string, notify: boolean = true): void {
  if (!isNode(node)) return;
  const tiled = widgetString(node, "mode", "constant") !== "constant";
  showWidgets(node, { color_b: tiled, tile_size: tiled, offset_x: tiled, offset_y: tiled });

  const ratio = RATIOS[widgetString(node, "aspect_ratio", "custom")];
  if (!ratio) return;
  if (changedName === "height") {
    setWidgetValue(findWidget(node, "width"), Math.max(1, Math.round(widgetNumber(node, "height", 1024) * ratio)), { notify });
  } else if (changedName === "width" || changedName === "aspect_ratio") {
    setWidgetValue(findWidget(node, "height"), Math.max(1, Math.round(widgetNumber(node, "width", 1024) / ratio)), { notify });
  }
}
