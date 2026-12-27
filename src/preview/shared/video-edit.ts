import type { ComfyNode } from "../../types.js";
import { findWidget, setWidgetVisible, widgetString } from "./widgets.js";
import { hideVideoSurface } from "./video-surface.js";

export type VideoEditValue = {
  crop?: { x?: number; y?: number; width?: number; height?: number };
  trim?: { start_time?: number; duration?: number };
};

export function readVideoEdit(node: ComfyNode): VideoEditValue {
  const value: unknown = findWidget(node, "video_edit")?.value;
  return value && typeof value === "object" ? value as VideoEditValue : {};
}

export function usesNativeVideoEdit(node: ComfyNode): boolean {
  return node.comfyClass === "ImageOpsFrameRange"
    && !!findWidget(node, "video_edit") && widgetString(node, "editor_mode", "interactive") === "video_edit";
}

export function syncNativeVideoEdit(node: ComfyNode): boolean {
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

/** Slot of the picture input. Widgets own slots too, so it is rarely the first one. */
export function mediaInputIndex(node: ComfyNode): number {
  const inputs = node.inputs ?? [];
  const video = inputs.findIndex(input => input.name === "video" && input.link != null);
  const image = inputs.findIndex(input => input.name === "image");
  return video >= 0 && (usesNativeVideoEdit(node) || image < 0 || inputs[image]?.link == null) ? video : Math.max(0, image);
}

export function mediaConnected(node: ComfyNode): boolean {
  return node.inputs?.[mediaInputIndex(node)]?.link != null;
}
