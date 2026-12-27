// What ImageOps Preview shows. Same steps as render_view in nodes/preview.py.
import type { ComfyNode, Viewed } from "../../types.js";
import { viewRun, viewSettings, type ViewSettings } from "../nodes/preview.js";
import { makeCanvas } from "../renderer.js";
import { runPicture } from "../shared/run-pictures.js";
import { linearToSrgb, srgbToLinear } from "../shared/raster.js";
import { proxyScale, setProxyScale } from "../source.js";
import { fitCanvas } from "./geometry/canvas-basics.js";
import { alphaMaskCanvas, buildMaskAlphaCanvas } from "./masks.js";

const SHEET_HEIGHT = 256;
const SHEET_GAP = 8;

const views = new WeakMap<HTMLCanvasElement, Viewed>();

/** The pictures behind a view drawn by renderPreview. */
export function viewedOf(canvas: HTMLCanvasElement): Viewed | null {
  return views.get(canvas) ?? null;
}

function pixelsOf(canvas: HTMLCanvasElement): ImageData {
  return canvas.getContext("2d", { willReadFrequently: true })!.getImageData(0, 0, canvas.width, canvas.height);
}

function pickChannels(picture: HTMLCanvasElement, mask: HTMLCanvasElement | null, channels: string): ImageData {
  const image = pixelsOf(picture);
  if (channels === "rgb") return image;
  const { data } = image;
  const matte = channels.startsWith("mask") ? pixelsOf(mask ? buildMaskAlphaCanvas(mask, picture.width, picture.height) : alphaMaskCanvas(picture)).data : null;
  const channel = ["red", "green", "blue"].indexOf(channels);
  for (let i = 0; i < data.length; i += 4) {
    if (channels === "mask_overlay") {
      const cover = matte![i + 3] / 510;
      for (let c = 0; c < 3; c++) data[i + c] = data[i + c] * (1 - cover) + (c === 0 ? 255 * cover : 0);
    } else {
      const value = matte ? matte[i + 3] : channel >= 0 ? data[i + channel] : 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
      data.fill(value, i, i + 3);
    }
    data[i + 3] = 255;
  }
  return image;
}

function gradeTable(exposure: number, gamma: number): Uint8ClampedArray {
  return Uint8ClampedArray.from({ length: 256 }, (_, i) => {
    const exposed = exposure === 0 ? i / 255 : linearToSrgb(srgbToLinear(i / 255) * 2 ** exposure);
    return Math.round(255 * Math.min(1, exposed) ** (1 / gamma));
  });
}

export function renderView(a: HTMLCanvasElement, mask: HTMLCanvasElement | null, b: HTMLCanvasElement | null, { view: wanted, channels, wipe, exposure, gamma }: ViewSettings): HTMLCanvasElement {
  const view = b ? wanted : "a";
  const graded = exposure !== 0 || gamma !== 1;
  if (channels === "rgb" && !graded && (view === "a" || view === "b")) return view === "b" ? b! : a;

  const { height } = a;
  let shown: ImageData;
  if (view === "a") shown = pickChannels(a, mask, channels);
  else if (view === "b") shown = pickChannels(b!, null, channels);
  else {
    const sideBySide = view === "side_by_side";
    const first = pickChannels(a, mask, channels);
    const second = pickChannels(fitCanvas(b!, sideBySide ? Math.max(1, b!.width * height / b!.height) : a.width, height), null, channels);
    shown = new ImageData(sideBySide ? first.width + second.width : first.width, height);
    const split = Math.round(wipe * first.width);
    for (let y = 0, i = 0; y < height; y++) {
      for (let x = 0; x < shown.width; x++, i += 4) {
        const at = (y * first.width + x) * 4;
        const fromA = sideBySide ? x < first.width : x < split;
        const other = sideBySide ? (y * second.width + x - first.width) * 4 : at;
        for (let c = 0; c < 3; c++) {
          shown.data[i + c] = view === "difference" ? Math.abs(first.data[at + c] - second.data[at + c]) : fromA ? first.data[at + c] : second.data[other + c];
        }
        shown.data[i + 3] = 255;
      }
    }
  }
  if (graded) {
    const table = gradeTable(exposure, gamma);
    for (let i = 0; i < shown.data.length; i++) if ((i & 3) < 3) shown.data[i] = table[shown.data[i]];
  }
  const canvas = makeCanvas(shown.width, shown.height);
  canvas.getContext("2d", { willReadFrequently: true })!.putImageData(shown, 0, 0);
  return canvas;
}

function maskPicture(mask: HTMLCanvasElement): HTMLCanvasElement {
  const canvas = makeCanvas(mask.width, mask.height);
  canvas.getContext("2d", { willReadFrequently: true })!.putImageData(pickChannels(mask, mask, "mask"), 0, 0);
  setProxyScale(canvas, proxyScale(mask));
  return canvas;
}

/**
 * The view, or the picture and the mask for the nodes after this one. An input the browser cannot compute,
 * like the result of a sampler, comes from the last run.
 */
export async function renderPreview(node: ComfyNode, inputs: HTMLCanvasElement[], frame: number, outputSlot: number | null, largest: number, isLive: (inputIndex: number) => boolean = () => true): Promise<HTMLCanvasElement> {
  const connected = ["image", "image_b", "mask"].map((name) => (node.inputs ?? []).findIndex((input) => input.name === name && input.link != null)).filter((index) => index >= 0);
  const run = viewRun(node);
  const saved = async (side: "a" | "b" | "mask") => {
    const pictures = run?.[side];
    if (!pictures) return null;
    const canvas = await runPicture(pictures, frame % pictures.count, largest);
    if (canvas && side === "a") setProxyScale(canvas, canvas.width / run.width);
    return canvas;
  };
  const input = async (name: string, side: "a" | "b" | "mask") => {
    const position = connected.findIndex((index) => node.inputs![index].name === name);
    if (position < 0) return null;
    const live = isLive(connected[position]);
    return { live, canvas: live ? inputs[position] : await saved(side), stand: inputs[position] };
  };

  const mask = await input("mask", "mask");
  const image = await input("image", "a") ?? { ...mask!, canvas: mask!.canvas && maskPicture(mask!.canvas) };
  const a = image.canvas ?? image.stand;
  if (outputSlot === 1) return mask?.canvas ? buildMaskAlphaCanvas(mask.canvas, mask.canvas.width, mask.canvas.height) : alphaMaskCanvas(a);
  if (outputSlot != null) return a;

  const second = await input("image_b", "b");
  const b = second ? second.canvas : await saved("a");
  const settings = viewSettings(node);
  const canvas = renderView(a, mask?.canvas ?? null, b, settings);
  setProxyScale(canvas, proxyScale(b && settings.view === "b" ? b : a));
  views.set(canvas, { a, b, source: image.canvas ? (image.live ? "live" : "run") : "missing", sourceB: !b ? "missing" : second ? "input" : "run", view: b ? settings.view : "a" });
  return canvas;
}

/** contact_sheet in nodes/preview.py */
export function contactSheet(frames: HTMLCanvasElement[]): HTMLCanvasElement {
  const width = Math.max(1, Math.round(frames[0].width * SHEET_HEIGHT / frames[0].height));
  const columns = Math.ceil(Math.sqrt(frames.length));
  const rows = Math.ceil(frames.length / columns);
  const sheet = makeCanvas(columns * (width + SHEET_GAP) - SHEET_GAP, rows * (SHEET_HEIGHT + SHEET_GAP) - SHEET_GAP);
  const ctx = sheet.getContext("2d", { willReadFrequently: true })!;
  ctx.fillStyle = "#000000";
  ctx.fillRect(0, 0, sheet.width, sheet.height);
  frames.forEach((frame, i) => ctx.drawImage(frame, i % columns * (width + SHEET_GAP), Math.floor(i / columns) * (SHEET_HEIGHT + SHEET_GAP), width, SHEET_HEIGHT));
  return sheet;
}
