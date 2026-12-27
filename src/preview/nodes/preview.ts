import type { ComfyAPI, ComfyNode, SavedPictures, ViewerInteractionContext, ViewRun } from "../../types.js";
import { getInputLink, inputConnected } from "../core/graph.js";
import { computeScopes, drawHistogram, drawRgbWaveform, drawVectorscope, drawWaveform } from "../scopes.js";
import { loadRunPictures } from "../shared/run-pictures.js";
import { addControl, findWidget, getWidgetDefaultValue, showWidgets, widgetBoolean, widgetNumber, widgetString } from "../shared/widgets.js";

export const NODE_CLASS = "ImageOpsPreview";

const VIEW_WIDGETS = ["view", "wipe_position", "channels", "exposure", "gamma"];
const SCOPE_SAMPLES = 320;

export function isNode(node: ComfyNode): boolean {
  return String(node?.comfyClass ?? "") === NODE_CLASS;
}

export interface ViewSettings {
  view: string;
  channels: string;
  wipe: number;
  exposure: number;
  gamma: number;
}

export function viewSettings(node: ComfyNode): ViewSettings {
  return {
    view: widgetString(node, "view", "a"),
    channels: widgetString(node, "channels", "rgb"),
    wipe: widgetNumber(node, "wipe_position", 0.5),
    exposure: widgetNumber(node, "exposure", 0),
    gamma: Math.max(0.1, widgetNumber(node, "gamma", 1)),
  };
}

export function isContactSheet(node: ComfyNode): boolean {
  return isNode(node) && widgetString(node, "format", "images") === "contact_sheet";
}

function wiring(node: ComfyNode): string {
  return ["image", "image_b", "mask"].map((name) => getInputLink(node, (node.inputs ?? []).findIndex((input) => input.name === name))?.id ?? "").join("|");
}

export function storeViewRun(node: ComfyNode, api: ComfyAPI, sent: { fps: number; width: number; height: number; a: SavedPictures; b: SavedPictures | null; mask: SavedPictures | null }): void {
  node.__imageops_state!.viewRun = {
    wiring: wiring(node),
    fps: sent.fps,
    width: sent.width,
    a: loadRunPictures(api, sent.a),
    b: sent.b && loadRunPictures(api, sent.b),
    mask: sent.mask && loadRunPictures(api, sent.mask),
  };
}

/** What the last run received, unless another node was connected since. */
export function viewRun(node: ComfyNode): ViewRun | null {
  const run = node.__imageops_state?.viewRun;
  return run && run.wiring === wiring(node) ? run : null;
}

export function attachPreviewControls(node: ComfyNode, ctx: ViewerInteractionContext): void {
  addControl(node, { type: "combo", name: "scope", value: "off", options: { values: ["off", "histogram", "waveform", "rgb waveform", "vectorscope"] }, before: "format" }, () => ctx.refreshPreviewOnly(node, 0));
  addControl(node, { type: "slider", name: "frame", value: 1, options: { min: 1, max: 2, step: 10, step2: 1, precision: 0 }, before: "view" }, (frame: number) => ctx.seekFrame(node, Math.round(frame) - 1));
  for (const name of VIEW_WIDGETS) {
    const widget = findWidget(node, name);
    // A view that is not saved must not make the nodes after this one run again.
    if (widget) widget.serializeValue = () => widgetBoolean(node, "save_view") ? widget.value : getWidgetDefaultValue(node, name) ?? widget.value;
  }
}

export function syncPreviewWidgets(node: ComfyNode): void {
  showWidgets(node, { wipe_position: widgetString(node, "view", "a") === "wipe" });
}

/** Horizontal place of the split in preview units, null when the view has none. */
export function wipeLine(node: ComfyNode): number | null {
  const st = node.__imageops_state;
  if (!st?.fitGeometry || st.viewed?.view !== "wipe") return null;
  return st.fitGeometry.dx + st.fitGeometry.drawWidth * viewSettings(node).wipe;
}

/** Drawn with the zoom and the pan of the picture. */
export function drawWipeLine(node: ComfyNode, ctx: CanvasRenderingContext2D): void {
  const x = wipeLine(node);
  if (x == null) return;
  const { dy, drawHeight } = node.__imageops_state!.fitGeometry!;
  ctx.strokeStyle = ctx.fillStyle = "rgba(255,255,255,0.85)";
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(x, dy);
  ctx.lineTo(x, dy + drawHeight);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(x, dy + drawHeight / 2, 5, 0, Math.PI * 2);
  ctx.fill();
}

export function getViewLabel(node: ComfyNode): string | null {
  const viewed = node.__imageops_state?.viewed;
  if (!viewed || viewed.view === "a") return null;
  const b = viewed.sourceB === "run" ? "LAST RUN" : "B";
  return ({ b, wipe: `A | ${b}`, side_by_side: `A | ${b}`, difference: `A - ${b}` } as Record<string, string>)[viewed.view] ?? null;
}

/** Measure the whole picture, whatever the zoom, and draw the chosen scope in the lower right corner. */
export function drawPreviewScope(node: ComfyNode, ctx: CanvasRenderingContext2D, size: number): void {
  const scope = widgetString(node, "scope", "off");
  const source = node.__imageops_state?.previewLastSource;
  if (scope === "off" || !(source instanceof HTMLCanvasElement)) return;
  const shrink = Math.min(1, SCOPE_SAMPLES / Math.max(source.width, source.height));
  const measured = document.createElement("canvas");
  measured.width = Math.max(1, Math.round(source.width * shrink));
  measured.height = Math.max(1, Math.round(source.height * shrink));
  const measuredCtx = measured.getContext("2d", { willReadFrequently: true })!;
  // Averaged pixels would narrow the scope.
  measuredCtx.imageSmoothingEnabled = false;
  measuredCtx.drawImage(source, 0, 0, measured.width, measured.height);
  const data = computeScopes(measuredCtx.getImageData(0, 0, measured.width, measured.height), { sampleStep: 1 });

  const square = scope === "vectorscope";
  const width = size * (square ? 0.3 : 0.42);
  const height = size * (square ? 0.3 : 0.24);
  const ratio = ctx.canvas.width / size;
  const panel = document.createElement("canvas");
  panel.width = Math.round(width * ratio);
  panel.height = Math.round(height * ratio);
  const panelCtx = panel.getContext("2d")!;
  if (scope === "histogram") drawHistogram(panelCtx, panel.width, panel.height, data);
  else if (scope === "waveform") drawWaveform(panelCtx, panel.width, panel.height, data.waveform, data.waveW, data.waveH);
  else if (scope === "rgb waveform") drawRgbWaveform(panelCtx, panel.width, panel.height, data.waveformR, data.waveformG, data.waveformB, data.waveW, data.waveH);
  else drawVectorscope(panelCtx, panel.width, data.vectorscope, data.vecSize);
  ctx.fillStyle = "rgba(0,0,0,0.7)";
  ctx.fillRect(size - width - 8, size - height - 8, width, height);
  ctx.drawImage(panel, size - width - 8, size - height - 8, width, height);
}

function colorAt(canvas: HTMLCanvasElement, u: number, v: number): string {
  const x = Math.min(canvas.width - 1, Math.floor(u * canvas.width));
  const y = Math.min(canvas.height - 1, Math.floor(v * canvas.height));
  return [...canvas.getContext("2d", { willReadFrequently: true })!.getImageData(x, y, 1, 1).data.slice(0, 3)].join(" ");
}

export function getPreviewInfoText(node: ComfyNode): string {
  const st = node.__imageops_state;
  const viewed = st?.viewed;
  if (!st || !viewed) return "Connect an image or a mask";
  if (viewed.source === "missing") return "Run the queue once to see this picture: the node before has no live preview";
  const [width, height] = [st.previewSourceWidth, st.previewSourceHeight];
  if (st.probe && viewed.view !== "side_by_side") {
    const { u, v } = st.probe;
    const b = viewed.b && viewed.view !== "a" ? ` | ${viewed.sourceB === "run" ? "Last run" : "B"} ${colorAt(viewed.b, u, v)}` : "";
    return `x ${Math.floor(u * width)}, y ${Math.floor(v * height)} | A ${colorAt(viewed.a, u, v)}${b}`;
  }
  const parts = [`${width}x${height}`];
  if (st.previewFrameCount > 1) parts.push(`${st.previewFrameCount} frames`);
  if (viewed.source === "run") parts.push("picture of the last run");
  if (viewed.sourceB === "missing" && widgetString(node, "view", "a") !== "a") parts.push(inputConnected(node, "image_b") ? "run the queue once to compare" : "connect Images/Video B, or run the queue, to compare");
  return parts.join(" | ");
}
