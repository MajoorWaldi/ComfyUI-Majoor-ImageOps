/** Public compatibility facade for preview operations. */
import { blendOps } from "./ops/blend.js";
import { colorOps } from "./ops/color.js";
import { geometryOps } from "./ops/geometry.js";
import { renderCompPreview } from "./ops/blend.js";
import { renderDrawNodePreview } from "./ops/procedural.js";
import { roto } from "./ops/roto.js";
import { lensOps } from "./ops/lens.js";
import { maskOps } from "./ops/masks.js";
import { proceduralOps } from "./ops/procedural.js";
import { videoOps } from "./ops/video.js";

export { blendOps } from "./ops/blend.js";
export { colorOps } from "./ops/color.js";
export { geometryOps } from "./ops/geometry.js";
export { lensOps } from "./ops/lens.js";
export { maskOps } from "./ops/masks.js";
export { proceduralOps } from "./ops/procedural.js";
export { videoOps } from "./ops/video.js";
export { renderCompPreview, renderDrawNodePreview };

export const ops = {
  ...colorOps,
  ...geometryOps,
  ...blendOps,
  ...maskOps,
  ...proceduralOps,
  ...lensOps,
  ...videoOps,
  roto,
};
