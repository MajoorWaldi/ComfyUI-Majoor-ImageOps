const IMAGEOPS_NODE_METADATA = [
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
];
const IMAGEOPS_DEFAULT_PREVIEW_MIN_HEIGHT = 320;
const IMAGEOPS_CLASS_ALIASES = /* @__PURE__ */ new Map([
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
export {
  IMAGEOPS_CLASS_ALIASES,
  IMAGEOPS_DEFAULT_PREVIEW_MIN_HEIGHT,
  IMAGEOPS_NODE_METADATA
};
