import type { ComfyAPI, ComfyNode, NodeInteractionContext, SourceRect, SavedPictures } from "../../types.js";
import { cropBoxOf, isNode as isCropNode } from "./crop.js";
import { boolAny, getInputLink, getUpstreamNode, inputConnected, strAny } from "../core/graph.js";
import { makeCanvas } from "../renderer.js";
import { loadRunPictures, runPicture } from "../shared/run-pictures.js";
import { ensureState } from "../shared/state.js";
import { addControl, showWidgets, widgetString } from "../shared/widgets.js";

export const NODE_CLASS = "ImageOpsCropStitch";

export function isNode(node: ComfyNode): boolean {
  return String(node?.comfyClass ?? "") === NODE_CLASS;
}

function inputIndex(node: ComfyNode, name: string): number {
  return (node.inputs ?? []).findIndex((input) => input.name === name);
}

/** Links of the inputs whose content only a run can tell. */
function wiring(node: ComfyNode): string {
  return ["crop", "crop_mask", "crop_bbox", "bounding_box"].map((name) => getInputLink(node, inputIndex(node, name))?.id ?? "").join("|");
}

/** Keep what the last run stitched, and where. */
export function storeStitchRun(node: ComfyNode, api: ComfyAPI, sent: { crop: SavedPictures; mask: SavedPictures | null; boxes: number[][] }): void {
  ensureState(node).stitchRun = {
    wiring: wiring(node),
    crop: loadRunPictures(api, sent.crop),
    mask: sent.mask && loadRunPictures(api, sent.mask),
    boxes: sent.boxes.map(([x, y, width, height]) => ({ x, y, width, height })),
  };
}

function lastRun(node: ComfyNode) {
  const run = node.__imageops_state?.stitchRun;
  return run && run.wiring === wiring(node) ? run : null;
}

/** Picture of the last run for an input the browser cannot compute. */
export async function stitchRunPicture(node: ComfyNode, input: "crop" | "mask", frame: number): Promise<HTMLCanvasElement | null> {
  const pictures = lastRun(node)?.[input];
  if (!pictures) return null;
  return runPicture(pictures, frame);
}

function originOf(node: ComfyNode, name: string): ComfyNode | null {
  let origin = getUpstreamNode(node, inputIndex(node, name));
  while (origin && String(origin.type ?? origin.comfyClass) === "Reroute") origin = getUpstreamNode(origin, 0);
  return origin;
}

/**
 * Place of the patch in full-size pixels: from the Crop it is wired to, else as the last run used it.
 * null when only a run can tell, undefined when no box is connected.
 */
export function stitchBox(node: ComfyNode, width: number, height: number, frame: number, fromRun: boolean): SourceRect | null | undefined {
  const input = ["crop_bbox", "bounding_box"].find((name) => inputConnected(node, name));
  const boxes = lastRun(node)?.boxes;
  const ran = boxes?.[Math.min(frame, boxes.length - 1)] ?? null;
  if (!input) return undefined;
  if (fromRun && ran) return ran;
  const origin = originOf(node, input);
  if (origin && isCropNode(origin)) return cropBoxOf(origin, width, height, input === "crop_bbox" ? frame : 0);
  return ran;
}

export function stitchMaskInCrop(node: ComfyNode, frame: number): boolean {
  return strAny(node, ["mask_space"], "crop", frame) === "crop" && ["crop_bbox", "bounding_box"].some((name) => inputConnected(node, name));
}

export function attachCropStitchControls(node: ComfyNode, ctx: NodeInteractionContext): void {
  addControl(node, { type: "combo", name: "view", value: "stitched", options: { values: ["stitched", "original", "edited crop", "matte"] }, before: "bypass" }, () => ctx.refreshPreviewOnly(node, 0));
}

export function syncCropStitchWidgets(node: ComfyNode): void {
  showWidgets(node, { mask_space: inputConnected(node, "crop_mask") && ["crop_bbox", "bounding_box"].some((name) => inputConnected(node, name)) });
}

/** Picture chosen by the view control, null for the result itself. */
export function stitchView(node: ComfyNode): HTMLCanvasElement | null {
  const shown = node.__imageops_state?.stitch;
  if (!shown || boolAny(node, ["bypass"])) return null;
  switch (widgetString(node, "view", "stitched")) {
    case "original": return shown.original;
    case "edited crop": return shown.crop;
    case "matte": {
      const canvas = makeCanvas(shown.mask.width, shown.mask.height);
      const ctx = canvas.getContext("2d")!;
      ctx.fillStyle = "#000000";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(shown.mask, 0, 0);
      return canvas;
    }
    default: return null;
  }
}

export function getCropStitchInfoText(node: ComfyNode): string {
  if (boolAny(node, ["bypass"])) return "Bypassed: the original is unchanged";
  const shown = node.__imageops_state?.stitch;
  if (!shown) return "Connect the original and the edited crop";
  if (!shown.box) return "Run the queue once to know where the crop goes";
  const { x, y, width, height } = shown.box;
  const place = `${width}x${height} at ${x}, ${y}`;
  if (shown.source === "missing") return `Run the queue once to see the edited crop (${place})`;
  if (shown.source === "live") return `Stitched ${place}`;
  return shown.moved ? `Crop of the last run, ${place}. The Crop has moved since: run the queue again` : `Crop of the last run, ${place}`;
}
