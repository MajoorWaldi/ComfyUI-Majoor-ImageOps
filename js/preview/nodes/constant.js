import { resolveImageOpsClassName } from "../shared/classes.js";
import { findWidget, setWidgetValue, showWidgets, widgetNumber, widgetString } from "../shared/widgets.js";
const NODE_CLASS = "ImageOpsConstant";
const RATIOS = { "1:1": 1, "3:4": 3 / 4, "4:3": 4 / 3, "16:9": 16 / 9, "9:16": 9 / 16 };
const MODE_LABELS = { constant: "Solid", checkerboard: "Checker", grid: "Grid" };
function isNode(node) {
  return resolveImageOpsClassName(node?.comfyClass) === NODE_CLASS;
}
function getConstantInfoText(node) {
  const width = Math.max(1, Math.round(widgetNumber(node, "width", 1024)));
  const height = Math.max(1, Math.round(widgetNumber(node, "height", 1024)));
  const frameCount = Math.max(1, Math.round(widgetNumber(node, "frame_count", 1)));
  return `${MODE_LABELS[widgetString(node, "mode", "constant")]} preview (${width}x${height}, frames ${frameCount})`;
}
function syncConstantWidgets(node, changedName, notify = true) {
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
export {
  NODE_CLASS,
  getConstantInfoText,
  isNode,
  syncConstantWidgets
};
