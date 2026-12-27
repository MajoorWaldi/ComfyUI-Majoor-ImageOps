export interface CropRect {
  x: number;
  y: number;
  cropWidth: number;
  cropHeight: number;
}

export function clampCropCenter(value: number): number {
  return Math.max(0, Math.min(1, Number.isFinite(value) ? value : 0.5));
}

export function clampCropScale(value: number): number {
  return Math.max(0.05, Math.min(1, Number.isFinite(value) ? value : 1));
}

export function resolveCropAspectRatio(aspectRatio: string, outW: number, outH: number): number {
  switch (String(aspectRatio || "custom").toLowerCase()) {
    case "1:1": return 1;
    case "3:4": return 3 / 4;
    case "4:3": return 4 / 3;
    case "16:9": return 16 / 9;
    case "9:16": return 9 / 16;
    default: return Math.max(1, outW) / Math.max(1, outH);
  }
}

/** round() of Python: halves go to the even neighbor. */
export function roundHalfEven(value: number): number {
  const floor = Math.floor(value);
  return value - floor === 0.5 ? floor + (floor % 2) : Math.round(value);
}

/** crop_box in nodes/core/geometry.py, on the full-size picture. */
export function computeCropRect(
  sourceWidth: number,
  sourceHeight: number,
  targetRatio: number,
  centerX: number,
  centerY: number,
  scale: number,
): CropRect {
  const wide = sourceWidth / sourceHeight > targetRatio;
  const fullWidth = wide ? Math.min(sourceWidth, roundHalfEven(sourceHeight * targetRatio)) : sourceWidth;
  const fullHeight = wide ? sourceHeight : Math.min(sourceHeight, roundHalfEven(sourceWidth / targetRatio));
  const cropWidth = Math.max(1, roundHalfEven(fullWidth * clampCropScale(scale)));
  const cropHeight = Math.max(1, roundHalfEven(fullHeight * clampCropScale(scale)));
  return {
    x: Math.max(0, Math.min(sourceWidth - cropWidth, roundHalfEven(centerX * sourceWidth - cropWidth / 2))),
    y: Math.max(0, Math.min(sourceHeight - cropHeight, roundHalfEven(centerY * sourceHeight - cropHeight / 2))),
    cropWidth,
    cropHeight,
  };
}
