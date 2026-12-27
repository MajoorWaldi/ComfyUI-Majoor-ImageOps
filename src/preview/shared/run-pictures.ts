import type { ComfyAPI, RunPictures, SavedPictures } from "../../types.js";
import { makeCanvas } from "../renderer.js";
import { makeViewUrl } from "../source.js";

let version = 0;

/** Changes with each run, for the renders kept from before it. */
export function runVersion(): number {
  return version;
}

/** Pictures a run saved for the preview, see nodes/core/run_pictures.py. */
export function loadRunPictures(api: ComfyAPI, { count, files }: SavedPictures): RunPictures {
  version += 1;
  return {
    count,
    images: files.map(({ filename, subfolder, type }) => {
      const image = new Image();
      image.src = makeViewUrl(api, `${subfolder ? `${subfolder}/` : ""}${filename} [${type}]`)!;
      return image;
    }),
  };
}

/** Closest picture to a frame, no side longer than `largest`. null when the temp folder was emptied since the run. */
export async function runPicture({ count, images }: RunPictures, frame: number, largest = Infinity): Promise<HTMLCanvasElement | null> {
  const image = images[Math.floor(Math.min(frame, count - 1) * images.length / count)];
  try {
    await image.decode();
  } catch {
    return null;
  }
  const shrink = Math.min(1, largest / Math.max(image.naturalWidth, image.naturalHeight));
  const canvas = makeCanvas(image.naturalWidth * shrink, image.naturalHeight * shrink);
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
  return canvas;
}
