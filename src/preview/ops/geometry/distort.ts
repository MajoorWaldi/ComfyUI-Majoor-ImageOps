import type { ComfyNode } from "../../../types.js";
import { boolAny, inputConnected, numAny, strAny } from "../../graph.js";
import { gaussianRaster, luma, rasterOf, readRaster, sampleRaster, writeRaster } from "../../shared/raster.js";
import type { Padding } from "../../shared/raster.js";
import { proxyScale } from "../../source.js";
import { alphaMaskCanvas, resolvePreviewMaskCanvas } from "../masks.js";
import { fitCanvas } from "./canvas-basics.js";

function channelReader(name: string): (data: Float32Array, index: number) => number {
    if (name === "Luma") return (data, index) => luma(data[index], data[index + 1], data[index + 2]);
    const channel = Math.max(0, ["Red", "Green", "Blue", "Alpha"].indexOf(name));
    return (data, index) => data[index + channel];
}

/** `matte` warps the mask travelling with the image instead of the image. */
export function distort(ctx: CanvasRenderingContext2D, W: number, node: ComfyNode, inputs: HTMLCanvasElement[], frameIndex: number = 0, matte: boolean = false): HTMLCanvasElement {
    const source = inputs[0] ?? ctx.canvas;
    const displacement = inputConnected(node, "displacement") ? inputs[1] : null;
    const rawMask = inputConnected(node, "mask") ? inputs[displacement ? 2 : 1] : null;
    const mapSource = strAny(node, ["map_source"], "source_channel", frameIndex);
    const mask = resolvePreviewMaskCanvas(node, source, rawMask, frameIndex);
    const picture = !matte ? source : (mapSource === "mask" ? null : mask) ?? alphaMaskCanvas(source);

    const driver = mapSource === "source_channel" ? source : mapSource === "mask" ? mask : displacement;
    if (!driver) return picture;

    const { width, height } = source;
    const pixels = proxyScale(source);
    const guide = readRaster(fitCanvas(driver, width, height), { premultiply: false });
    const readX = channelReader(mapSource === "mask" ? "Alpha" : strAny(node, ["x_channel"], "Red", frameIndex));
    const readY = channelReader(mapSource === "mask" ? "Alpha" : strAny(node, ["y_channel"], "Green", frameIndex));
    let maps = rasterOf(width, height);
    for (let i = 0; i < maps.data.length; i += 4) {
      maps.data[i] = readX(guide.data, i);
      maps.data[i + 1] = readY(guide.data, i);
    }
    maps = gaussianRaster(maps, Math.round(numAny(node, ["blur_map"], 0, frameIndex)) * pixels / 3);

    const inverted = boolAny(node, ["invert_map"], false, frameIndex);
    const centered = boolAny(node, ["centered_map"], true, frameIndex);
    const flipV = boolAny(node, ["flip_v"], false, frameIndex);
    const strengthX = numAny(node, ["strength_x"], 40, frameIndex) * pixels;
    const strengthY = numAny(node, ["strength_y"], 40, frameIndex) * pixels;
    const filter = strAny(node, ["filter"], "bilinear", frameIndex);
    const padding = strAny(node, ["edge_mode"], "border", frameIndex) as Padding;
    const input = readRaster(picture);
    const out = rasterOf(width, height);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const index = (y * width + x) * 4;
        let mapX = maps.data[index];
        let mapY = maps.data[index + 1];
        if (inverted) {
          mapX = 1 - mapX;
          mapY = 1 - mapY;
        }
        if (mapSource === "stmap") {
          sampleRaster(input, mapX * width, (flipV ? 1 - mapY : mapY) * height, filter, padding, out.data, index);
          continue;
        }
        if (centered) {
          mapX = mapX * 2 - 1;
          mapY = mapY * 2 - 1;
        }
        sampleRaster(input, x + 0.5 - mapX * strengthX, y + 0.5 - mapY * strengthY, filter, padding, out.data, index);
      }
    }
    return writeRaster(out);
}
