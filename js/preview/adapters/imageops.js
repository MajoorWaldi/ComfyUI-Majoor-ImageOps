import { mediaInputIndex, mediaConnected } from "../shared/video-edit.js";
import { getCompSlots } from "../comp.js";
import { clampDrawDimension, makeSolidBackgroundCanvas } from "../draw.js";
import { connectedSlots } from "../nodes/append.js";
import { ops } from "../ops.js";
import { renderCropStitch } from "../ops/geometry/stitch.js";
import { alphaToMask, renderAppend, renderFrameRange } from "../ops/timeline.js";
import { isImageOpsClass, resolveImageOpsClassName } from "../shared/classes.js";
import { renderPreview } from "../ops/viewer.js";
function getConnectedCompInputIndexes(node) {
  const indexes = [];
  for (const slot of getCompSlots(node)) {
    if ((node.inputs?.[slot.inputIndex]?.link ?? null) == null) continue;
    indexes.push(slot.inputIndex);
    if (slot.maskInputIndex != null && (node.inputs?.[slot.maskInputIndex]?.link ?? null) != null) {
      indexes.push(slot.maskInputIndex);
    }
  }
  return indexes;
}
function inputIndex(node, name) {
  return (node.inputs ?? []).findIndex((input) => String(input?.name ?? "").toLowerCase() === name.toLowerCase());
}
function connectedInput(node, name) {
  const index = inputIndex(node, name);
  return index >= 0 && (node.inputs?.[index]?.link ?? null) != null;
}
function namedInputIndexes(node, names) {
  return names.map((name) => inputIndex(node, name)).filter((index) => index >= 0 && (node.inputs?.[index]?.link ?? null) != null);
}
const HANDLED_CLASSES = /* @__PURE__ */ new Set([
  "ImageOpsMaskConvert",
  "ImageOpsDraw",
  "ImageOpsColorAjust",
  "ImageOpsCameraShake",
  "ImageOpsChannel",
  "ImageOpsCrop",
  "ImageOpsCropStitch",
  "ImageOpsPadOut",
  "ImageOpsCornerPin",
  "ImageOpsBlur",
  "ImageOpsTransform",
  "ImageOpsInvert",
  "ImageOpsClamp",
  "ImageOpsGrain",
  "ImageOpsText",
  "ImageOpsKeyer",
  "ImageOpsMerge",
  "ImageOpsAppend",
  "ImageOpsComp",
  "ImageOpsDistort",
  "ImageOpsSpherize",
  "ImageOpsNoise",
  "ImageOpsConstant",
  "ImageOpsRamp",
  "ImageOpsFrameRange",
  "ImageOpsPreview",
  "ImageOpsVignette",
  "ImageOpsChromaticAberration",
  "ImageOpsBloom",
  "ImageOpsDefocus",
  "ImageOpsRoto"
]);
function imageOpsAdapter() {
  return {
    match(node) {
      return isImageOpsClass(node?.comfyClass);
    },
    previewSupport(node) {
      return HANDLED_CLASSES.has(resolveImageOpsClassName(node?.comfyClass)) ? "approximate" : "unsupported";
    },
    inputs: (node) => {
      const cls = resolveImageOpsClassName(node?.comfyClass);
      const bypass = !!(node?.widgets ?? []).find((w) => w?.name === "bypass")?.value;
      const maskConnected = (node.inputs ?? []).some((input, index) => String(input?.name ?? "").toLowerCase() === "mask" && (node.inputs?.[index]?.link ?? null) != null);
      if (cls === "ImageOpsNoise" || cls === "ImageOpsConstant" || cls === "ImageOpsRamp") return 0;
      if (cls === "ImageOpsFrameRange") return 1;
      if (cls === "ImageOpsMaskConvert") {
        const reverse = !!(node?.widgets ?? []).find((widget) => widget?.name === "reverse")?.value;
        const imageConnected = connectedInput(node, "image");
        const maskConnected2 = connectedInput(node, "mask");
        return reverse ? Number(imageConnected) : Number(maskConnected2);
      }
      if (cls === "ImageOpsDistort") {
        const displacementConnected = connectedInput(node, "displacement");
        const effectMaskConnected = connectedInput(node, "mask");
        return 1 + Number(displacementConnected) + Number(effectMaskConnected);
      }
      if (cls === "ImageOpsMerge") return bypass ? 1 : maskConnected ? 3 : 2;
      if (cls === "ImageOpsDefocus") {
        const depthConnected = connectedInput(node, "depth");
        const shapeConnected = connectedInput(node, "shape_texture");
        return 1 + Number(depthConnected) + Number(shapeConnected) + Number(maskConnected);
      }
      if (cls === "ImageOpsCropStitch") {
        const cropMaskConnected = (node.inputs ?? []).some((input) => String(input?.name ?? "").toLowerCase() === "crop_mask" && (input?.link ?? null) != null);
        return 2 + Number(cropMaskConnected);
      }
      if (cls === "ImageOpsAppend") return connectedSlots(node).length;
      if (cls === "ImageOpsComp") return getConnectedCompInputIndexes(node).length;
      if (cls === "ImageOpsDraw") return Number(mediaConnected(node));
      if (cls === "ImageOpsRoto") return Number(connectedInput(node, "image"));
      if (cls === "ImageOpsPreview") {
        const imageConnected = connectedInput(node, "image");
        const imageBConnected = connectedInput(node, "image_b");
        const maskConnected2 = connectedInput(node, "mask");
        return Number(imageConnected) + Number(imageBConnected) + Number(maskConnected2);
      }
      return maskConnected ? 2 : 1;
    },
    inputIndexes: (node) => {
      const cls = resolveImageOpsClassName(node?.comfyClass);
      if (cls === "ImageOpsMaskConvert") {
        const reverse = !!(node?.widgets ?? []).find((widget) => widget?.name === "reverse")?.value;
        return reverse ? namedInputIndexes(node, ["image"]) : namedInputIndexes(node, ["mask"]);
      }
      if (cls === "ImageOpsFrameRange") {
        const media = mediaInputIndex(node);
        const mask = namedInputIndexes(node, ["mask"]);
        return [media, ...mask.filter((index) => index !== media)];
      }
      if (cls === "ImageOpsComp") {
        return getConnectedCompInputIndexes(node);
      }
      if (cls === "ImageOpsMerge") {
        const bypass = !!(node?.widgets ?? []).find((widget) => widget?.name === "bypass")?.value;
        return namedInputIndexes(node, bypass ? ["A"] : ["A", "B", "mask"]);
      }
      if (cls === "ImageOpsDistort") {
        return namedInputIndexes(node, ["image", "displacement", "mask"]);
      }
      if (cls === "ImageOpsDefocus") {
        return namedInputIndexes(node, ["image", "depth", "shape_texture", "mask"]);
      }
      if (cls === "ImageOpsPreview") {
        return namedInputIndexes(node, ["image", "image_b", "mask"]);
      }
      if (cls === "ImageOpsCropStitch") {
        const indexes = namedInputIndexes(node, ["original", "crop"]);
        const cropMaskIndex = (node.inputs ?? []).findIndex((input) => String(input?.name ?? "").toLowerCase() === "crop_mask");
        if (cropMaskIndex >= 0 && (node.inputs?.[cropMaskIndex]?.link ?? null) != null) indexes.push(cropMaskIndex);
        return indexes;
      }
      if (cls === "ImageOpsAppend") return connectedSlots(node).map((slot) => slot.inputIndex);
      if (cls === "ImageOpsRoto") return namedInputIndexes(node, ["image"]);
      return namedInputIndexes(node, ["image", "mask"]);
    },
    rendersInputs: (node) => ["ImageOpsAppend", "ImageOpsFrameRange"].includes(resolveImageOpsClassName(node?.comfyClass)),
    acceptsMissing: (node) => resolveImageOpsClassName(node?.comfyClass) === "ImageOpsPreview",
    async apply({ node, ctx, canvasSize, inputs, outputSlot, tick, isLive, renderInputAt }) {
      const cls = resolveImageOpsClassName(node?.comfyClass);
      const bypass = !!(node?.widgets ?? []).find((w) => w?.name === "bypass")?.value;
      if (cls === "ImageOpsFrameRange") {
        const picture = await renderFrameRange(node, tick ?? 0, outputSlot ?? null, renderInputAt);
        return picture && outputSlot === 3 && !connectedInput(node, "mask") ? alphaToMask(picture) : picture ?? void 0;
      }
      if (cls === "ImageOpsAppend") return await renderAppend(node, tick ?? 0, canvasSize, renderInputAt) ?? void 0;
      if (cls === "ImageOpsMaskConvert") {
        return ops.imageOpsMask(ctx, canvasSize, node, cls, inputs, tick ?? 0) ?? inputs[0];
      }
      if (cls === "ImageOpsDraw" && outputSlot === 2) {
        const outs = node.outputs;
        if (Array.isArray(outs) && outs.length >= 3) {
          return await ops.drawMask(ctx, canvasSize, node, inputs);
        }
        return inputs[0] ?? null;
      }
      if (cls === "ImageOpsDraw" && outputSlot === 1) {
        const width = clampDrawDimension(Number((node?.widgets ?? []).find((widget) => widget?.name === "width")?.value ?? 1024), 1024);
        const height = clampDrawDimension(Number((node?.widgets ?? []).find((widget) => widget?.name === "height")?.value ?? 1024), 1024);
        const bgColor = String((node?.widgets ?? []).find((widget) => widget?.name === "bg_color")?.value ?? "#000000");
        return inputs[0] ?? makeSolidBackgroundCanvas(width, height, bgColor);
      }
      if (cls === "ImageOpsRoto") {
        if (bypass) return;
        return ops.roto(ctx, canvasSize, node, inputs, tick ?? 0, outputSlot);
      }
      if (cls === "ImageOpsCropStitch" && !bypass) return await renderCropStitch(node, inputs, tick ?? 0, outputSlot ?? 0, isLive);
      if (outputSlot === 1 && cls !== "ImageOpsPreview" && cls !== "ImageOpsDraw") {
        return ops.imageOpsMask(ctx, canvasSize, node, cls, inputs, tick ?? 0) ?? inputs[0];
      }
      if (bypass && cls !== "ImageOpsDraw") return;
      if (cls === "ImageOpsColorAjust") {
        return ops.colorAjust(ctx, canvasSize, node, inputs, tick ?? 0);
      } else if (cls === "ImageOpsCameraShake") {
        return ops.cameraShake(ctx, canvasSize, node, inputs, tick ?? 0);
      } else if (cls === "ImageOpsChannel") {
        return ops.channel(ctx, canvasSize, node, outputSlot, inputs, tick ?? 0);
      } else if (cls === "ImageOpsCrop") {
        return ops.crop(ctx, canvasSize, node, inputs, tick ?? 0);
      } else if (cls === "ImageOpsPadOut") {
        return ops.padOut(ctx, canvasSize, node, inputs, tick ?? 0);
      } else if (cls === "ImageOpsCornerPin") {
        return ops.cornerPin(ctx, canvasSize, node, inputs, tick ?? 0);
      } else if (cls === "ImageOpsBlur") {
        return ops.blur(ctx, canvasSize, node, inputs, tick ?? 0);
      } else if (cls === "ImageOpsTransform") {
        return ops.transform(ctx, canvasSize, node, inputs, tick ?? 0);
      } else if (cls === "ImageOpsInvert") {
        return ops.invert(ctx, canvasSize, node, inputs, tick ?? 0);
      } else if (cls === "ImageOpsClamp") {
        return ops.clamp(ctx, canvasSize, node, inputs, tick ?? 0);
      } else if (cls === "ImageOpsGrain") {
        return ops.grain(ctx, canvasSize, node, inputs, tick ?? 0);
      } else if (cls === "ImageOpsText") {
        return ops.text(ctx, canvasSize, node, inputs, tick ?? 0);
      } else if (cls === "ImageOpsKeyer") {
        return ops.keyer(ctx, canvasSize, node, inputs, tick ?? 0);
      } else if (cls === "ImageOpsMerge") {
        return ops.merge(ctx, canvasSize, node, inputs, tick ?? 0);
      } else if (cls === "ImageOpsVignette") {
        return ops.vignette(ctx, canvasSize, node, inputs, tick ?? 0);
      } else if (cls === "ImageOpsChromaticAberration") {
        return ops.chromaticAberration(ctx, canvasSize, node, inputs, tick ?? 0);
      } else if (cls === "ImageOpsBloom") {
        return ops.bloom(ctx, canvasSize, node, inputs, tick ?? 0);
      } else if (cls === "ImageOpsDefocus") {
        return ops.defocus(ctx, canvasSize, node, inputs, tick ?? 0);
      } else if (cls === "ImageOpsComp") {
        return ops.comp(ctx, canvasSize, node, inputs);
      } else if (cls === "ImageOpsDistort") {
        return ops.distort(ctx, canvasSize, node, inputs, tick ?? 0);
      } else if (cls === "ImageOpsSpherize") {
        return ops.spherize(ctx, canvasSize, node, inputs, tick ?? 0);
      } else if (cls === "ImageOpsNoise") {
        return ops.noise(ctx, canvasSize, node, tick ?? 0);
      } else if (cls === "ImageOpsConstant") {
        return ops.constant(ctx, canvasSize, node);
      } else if (cls === "ImageOpsRamp") {
        return ops.ramp(ctx, canvasSize, node);
      } else if (cls === "ImageOpsDraw") {
        return await ops.draw(ctx, canvasSize, node, inputs);
      } else if (cls === "ImageOpsPreview") {
        return await renderPreview(node, inputs, tick ?? 0, outputSlot ?? null, canvasSize, isLive);
      } else {
      }
    }
  };
}
export {
  imageOpsAdapter
};
