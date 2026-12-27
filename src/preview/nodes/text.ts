import type { ComfyNode } from "../../types.js";
import { widgetBoolean, widgetNumber, widgetString } from "../shared/widgets.js";

export const NODE_CLASS = "ImageOpsText";

export function isNode(node: ComfyNode): boolean {
  return String(node?.comfyClass ?? "") === NODE_CLASS;
}

export function getTextInfoText(node: ComfyNode): string {
  const text = String(widgetString(node, "text", "ImageOps Text") || "");
  const lineCount = Math.max(1, text.split(/\r?\n/).length);
  const fontSize = Math.max(1, Math.round(widgetNumber(node, "font_size", 64)));
  const align = widgetString(node, "align", "center");
  const opacity = Math.round(Math.max(0, Math.min(1, widgetNumber(node, "opacity", 1))) * 100);
  const bypass = widgetBoolean(node, "bypass", false) ? ", bypass" : "";
  return `Text preview (${lineCount} line${lineCount === 1 ? "" : "s"}, ${fontSize}px, ${align}, ${opacity}%${bypass})`;
}
