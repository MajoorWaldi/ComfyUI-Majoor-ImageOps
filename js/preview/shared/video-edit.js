import { findWidget, setWidgetVisible, widgetString } from "./widgets.js";
import { hideVideoSurface } from "./video-surface.js";
function readVideoEdit(node) {
  const value = findWidget(node, "video_edit")?.value;
  return value && typeof value === "object" ? value : {};
}
function usesNativeVideoEdit(node) {
  return node.comfyClass === "ImageOpsFrameRange" && !!findWidget(node, "video_edit") && widgetString(node, "editor_mode", "interactive") === "video_edit";
}
function syncNativeVideoEdit(node) {
  if (node.comfyClass !== "ImageOpsFrameRange") return false;
  const edit = findWidget(node, "video_edit");
  if (!edit) return false;
  const native = usesNativeVideoEdit(node);
  if (native) hideVideoSurface(node);
  setWidgetVisible(edit, native);
  if (native && node.size && node.size[0] < 480) node.setSize?.([480, node.size[1]]);
  setWidgetVisible(findWidget(node, "preview"), !native);
  const root = node.__imageops_state?.previewRoot;
  if (root) root.style.display = native ? "none" : "";
  return native;
}
function mediaInputIndex(node) {
  const inputs = node.inputs ?? [];
  const video = inputs.findIndex((input) => input.name === "video" && input.link != null);
  const image = inputs.findIndex((input) => input.name === "image");
  return video >= 0 && (usesNativeVideoEdit(node) || image < 0 || inputs[image]?.link == null) ? video : Math.max(0, image);
}
function mediaConnected(node) {
  return node.inputs?.[mediaInputIndex(node)]?.link != null;
}
export {
  mediaConnected,
  mediaInputIndex,
  readVideoEdit,
  syncNativeVideoEdit,
  usesNativeVideoEdit
};
