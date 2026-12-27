import type { ComfyNode, NodeInteractionContext } from "../../types.js";
import { getCanvasPointer } from "../shared/geometry.js";
import { addControl, findWidget, setControlLabel, setWidgetStringValue, showWidgets, widgetNumber, widgetString } from "../shared/widgets.js";

export const NODE_CLASS = "ImageOpsKeyer";

export function isNode(node: ComfyNode): boolean {
  return String(node?.comfyClass ?? "") === NODE_CLASS;
}

function parseKeyColorSelection(node: ComfyNode): string[] {
  try {
    const parsed = JSON.parse(widgetString(node, "key_colors", "") || "[]");
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === "string") : [];
  } catch {
    return [];
  }
}

function writeKeyColorSelection(node: ComfyNode, colors: string[]): void {
  const next = colors
    .map((value) => String(value || "").trim().toLowerCase())
    .filter((value, index, arr) => /^#[0-9a-f]{6}$/i.test(value) && arr.indexOf(value) === index);
  setWidgetStringValue(findWidget(node, "key_colors"), JSON.stringify(next), { notify: false });
  if (next.length > 0) setWidgetStringValue(findWidget(node, "key_color"), next[next.length - 1]);
}

function findClosestSelectionIndex(colors: string[], color: string): number {
  const target = hexToRgb(color);
  let bestIndex = -1;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (let index = 0; index < colors.length; index += 1) {
    const current = hexToRgb(colors[index]);
    const distance = Math.hypot(target[0] - current[0], target[1] - current[1], target[2] - current[2]);
    if (distance < bestDistance) {
      bestDistance = distance;
      bestIndex = index;
    }
  }
  return bestIndex;
}

function hexToRgb(color: string): [number, number, number] {
  const raw = String(color || "#00ff00").replace(/^#/, "");
  const full = raw.length === 3 ? raw.split("").map((ch) => ch + ch).join("") : raw.padEnd(6, "0").slice(0, 6);
  return [
    Number.parseInt(full.slice(0, 2), 16) || 0,
    Number.parseInt(full.slice(2, 4), 16) || 0,
    Number.parseInt(full.slice(4, 6), 16) || 0,
  ];
}

export function syncKeyerWidgets(node: ComfyNode): void {
  if (!isNode(node)) return;
  const st = node.__imageops_state;
  if (!st) return;
  // A color chosen in the native picker replaces the colors sampled on the image.
  let colors = parseKeyColorSelection(node);
  if (colors.length && !colors.includes(widgetString(node, "key_color", "#00ff00").toLowerCase())) {
    colors = [];
    setWidgetStringValue(findWidget(node, "key_colors"), "", { notify: false });
  }
  const colored = widgetString(node, "mode", "color") !== "luma";
  if (!colored) st.keyerPicking = false;
  showWidgets(node, {
    key_colors: false,
    key_color: colored,
    pick: colored,
    despill: colored,
    despill_mode: colored && widgetNumber(node, "despill", 0) > 0,
  });
  const count = colors.length > 1 ? ` (${colors.length} colors)` : "";
  setControlLabel(node, "pick", st.keyerPicking ? `Click the image: Ctrl adds, Alt removes${count}` : `Pick on image${count}`);
  if (st.canvas) st.canvas.style.cursor = st.keyerPicking ? "crosshair" : "";
}

function toHexByte(value: number): string {
  return Math.max(0, Math.min(255, Math.round(value))).toString(16).padStart(2, "0");
}

function sampleCanvasColor(canvas: HTMLCanvasElement, event: PointerEvent): string | null {
  const point = getCanvasPointer(canvas, event);
  const x = Math.max(0, Math.min(canvas.width - 1, Math.floor(point.x)));
  const y = Math.max(0, Math.min(canvas.height - 1, Math.floor(point.y)));
  try {
    const pixel = canvas.getContext("2d", { willReadFrequently: true })?.getImageData(x, y, 1, 1).data;
    if (!pixel) return null;
    return `#${toHexByte(pixel[0])}${toHexByte(pixel[1])}${toHexByte(pixel[2])}`;
  } catch {
    return null;
  }
}

function applyPickedColor(node: ComfyNode, sampledColor: string, event: PointerEvent): void {
  const current = parseKeyColorSelection(node);
  if (event.altKey) {
    if (current.length <= 1) return;
    const removeIndex = findClosestSelectionIndex(current, sampledColor);
    if (removeIndex < 0) return;
    current.splice(removeIndex, 1);
    writeKeyColorSelection(node, current);
    return;
  }

  if (event.ctrlKey || event.metaKey) {
    const next = current.length > 0 ? [...current] : [widgetString(node, "key_color", "#00ff00")];
    const normalized = sampledColor.toLowerCase();
    if (!next.includes(normalized)) next.push(normalized);
    writeKeyColorSelection(node, next);
    return;
  }

  writeKeyColorSelection(node, [sampledColor]);
}

export function attachKeyerControls(node: ComfyNode, ctx: NodeInteractionContext): void {
  if (!isNode(node)) return;
  const st = node.__imageops_state;
  if (!st) return;
  addControl(node, { type: "button", name: "pick", before: "tolerance" }, () => {
    st.keyerPicking = !st.keyerPicking;
    syncKeyerWidgets(node);
    ctx.markCanvasDirty();
  });
  if (st.keyerHooked) return;
  st.keyerHooked = true;

  const canvas = st.canvas;
  canvas?.addEventListener("pointerdown", (event: PointerEvent) => {
    if (!st.keyerPicking || event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    const color = sampleCanvasColor(canvas, event);
    if (color) applyPickedColor(node, color, event);
    st.keyerPicking = event.ctrlKey || event.metaKey || event.altKey;
    syncKeyerWidgets(node);
    ctx.refreshNode(node);
  });
}
