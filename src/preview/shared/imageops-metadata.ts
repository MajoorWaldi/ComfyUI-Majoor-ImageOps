export type ImageOpsNodeMeta = {
  className: string;
  minPreviewHeight?: number;
};

export const IMAGEOPS_NODE_METADATA: readonly ImageOpsNodeMeta[] = [
  {
    "className": "ImageOpsColorAjust",
    "minPreviewHeight": 420
  },
  {
    "className": "ImageOpsBlur"
  },
  {
    "className": "ImageOpsCameraShake"
  },
  {
    "className": "ImageOpsChannel"
  },
  {
    "className": "ImageOpsCornerPin"
  },
  {
    "className": "ImageOpsComp"
  },
  {
    "className": "ImageOpsConstant"
  },
  {
    "className": "ImageOpsCrop"
  },
  {
    "className": "ImageOpsCropStitch"
  },
  {
    "className": "ImageOpsDistort"
  },
  {
    "className": "ImageOpsDraw"
  },
  {
    "className": "ImageOpsFrameRange",
    "minPreviewHeight": 380
  },
  {
    "className": "ImageOpsGrain"
  },
  {
    "className": "ImageOpsTransform"
  },
  {
    "className": "ImageOpsInvert"
  },
  {
    "className": "ImageOpsAppend",
    "minPreviewHeight": 380
  },
  {
    "className": "ImageOpsKeyer"
  },
  {
    "className": "ImageOpsClamp"
  },
  {
    "className": "ImageOpsMerge"
  },
  {
    "className": "ImageOpsMaskConvert"
  },
  {
    "className": "ImageOpsNoise"
  },
  {
    "className": "ImageOpsPadOut"
  },
  {
    "className": "ImageOpsPreview"
  },
  {
    "className": "ImageOpsRamp"
  },
  {
    "className": "ImageOpsSpherize"
  },
  {
    "className": "ImageOpsText"
  },
  {
    "className": "ImageOpsVignette"
  },
  {
    "className": "ImageOpsChromaticAberration"
  },
  {
    "className": "ImageOpsBloom"
  },
  {
    "className": "ImageOpsDefocus"
  },
  {
    "className": "ImageOpsRoto"
  }
] as const;

export const IMAGEOPS_DEFAULT_PREVIEW_MIN_HEIGHT = 320;
export const IMAGEOPS_CLASS_ALIASES = new Map<string, string>([
  [
    "checker",
    "ImageOpsConstant"
  ],
  [
    "checkerboard",
    "ImageOpsConstant"
  ],
  [
    "radial",
    "ImageOpsRamp"
  ]
]);
