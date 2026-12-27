import { canvasToOverlayData, clampDrawDimension, normalizeDrawOverlayFormat } from "../draw.js";
import { ensureState } from "../shared/state.js";
import { mediaConnected } from "../shared/video-edit.js";
import { findWidget, setWidgetStringValue, setWidgetValue, showWidgets, widgetBoolean, widgetNumber, widgetString } from "../shared/widgets.js";
const NODE_CLASS = "ImageOpsDraw";
function isNode(node) {
  return String(node?.comfyClass ?? "") === NODE_CLASS;
}
function canvasToDrawSourcePoint(geometry, x, y) {
  if (!geometry) return { x: 0, y: 0, inside: false };
  const localX = (x - geometry.fitDx) / Math.max(1, geometry.fitDrawWidth);
  const localY = (y - geometry.fitDy) / Math.max(1, geometry.fitDrawHeight);
  const inside = localX >= 0 && localX <= 1 && localY >= 0 && localY <= 1;
  return {
    x: Math.max(0, Math.min(geometry.sourceWidth, localX * geometry.sourceWidth)),
    y: Math.max(0, Math.min(geometry.sourceHeight, localY * geometry.sourceHeight)),
    inside
  };
}
function getDrawInfoText(node, width, height) {
  const inputConnected = mediaConnected(node);
  return inputConnected ? `Paint preview (paint over input, ${width}x${height})` : `Paint preview (${width}x${height})`;
}
function updateDrawOverlayWidget(node) {
  const st = ensureState(node);
  const value = canvasToOverlayData(st.drawCanvas, normalizeDrawOverlayFormat(widgetString(node, "overlay_format", "png")));
  const layers = value ? JSON.stringify({ version: 1, active: 0, layers: [{ name: "Layer 1", enabled: true, opacity: 1, data: value }] }) : "";
  st.drawOverlayKey = `${layers}
${value}`;
  setWidgetStringValue(findWidget(node, "overlay_data"), value);
  setWidgetStringValue(findWidget(node, "overlay_layers"), layers);
}
function syncDrawWidgets(node, changedName) {
  if (!isNode(node)) return;
  const freeCanvas = !mediaConnected(node);
  showWidgets(node, {
    overlay_data: false,
    overlay_layers: false,
    width: freeCanvas,
    height: freeCanvas,
    sync_dimensions: freeCanvas,
    bg_color: freeCanvas,
    brush_softness: widgetString(node, "brush_edge", "hard") === "soft"
  });
  const st = ensureState(node);
  const width = clampDrawDimension(widgetNumber(node, "width", 1024));
  const height = clampDrawDimension(widgetNumber(node, "height", 1024));
  const linked = widgetBoolean(node, "sync_dimensions", true);
  if (!linked || st.drawAspectRatio == null || changedName === "sync_dimensions") st.drawAspectRatio = width / height;
  if (linked && changedName === "width") {
    setWidgetValue(findWidget(node, "height"), clampDrawDimension(Math.round(width / st.drawAspectRatio), height), { notify: false });
  } else if (linked && changedName === "height") {
    setWidgetValue(findWidget(node, "width"), clampDrawDimension(Math.round(height * st.drawAspectRatio), width), { notify: false });
  }
}
export {
  NODE_CLASS,
  canvasToDrawSourcePoint,
  getDrawInfoText,
  isNode,
  syncDrawWidgets,
  updateDrawOverlayWidget
};
