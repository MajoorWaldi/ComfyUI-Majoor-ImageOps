// Color Correct maths, port of grade() in nodes/core/color.py: linear RGB in, linear RGB out.
import { luma, srgbToLinear } from "./raster.js";

const ZONES = ["shadows", "midtones", "highlights"] as const;

/** Values of the Color Correct widgets, by widget name. Missing ones are neutral. */
export type GradeParams = Record<string, number | undefined>;

/** Global value then shadows, midtones and highlights, as deltas from neutral. */
export type ZonedValue = [number, number, number, number];

export interface Grade {
  black: number;
  scale: number;
  lift: number;
  slope: number;
  exposure: number;
  hue: number;
  brightness: ZonedValue;
  temperature: ZonedValue;
  tint: ZonedValue;
  contrast: ZonedValue;
  saturation: ZonedValue;
  vibrance: ZonedValue;
  gamma: ZonedValue;
  wheels: Array<[number, number, number]>;
}

export function resolveGrade(params: GradeParams): Grade {
  const value = (name: string, neutral = 0) => params[name] ?? neutral;
  const zoned = (name: string, divisor = 100, neutral = 0) => ["", ...ZONES.map((zone) => `${zone}_`)].map((prefix) => (value(prefix + name, neutral) - neutral) / divisor) as ZonedValue;
  const span = value("whitepoint", 1) - value("blackpoint");
  const multiply = value("multiply", 1);
  return {
    black: value("blackpoint"),
    scale: 1 / (Math.abs(span) < 1e-6 ? 1e-6 : span),
    lift: value("lift") * multiply + value("offset"),
    slope: (value("gain", 1) - value("lift")) * multiply,
    exposure: 2 ** value("exposure"),
    hue: value("hue") / 360,
    brightness: zoned("brightness"),
    temperature: zoned("temperature"),
    tint: zoned("tint"),
    contrast: zoned("contrast"),
    saturation: zoned("saturation"),
    vibrance: zoned("vibrance"),
    gamma: zoned("gamma", 1, 1),
    wheels: ZONES.map((zone) => {
      const amount = Math.min(1, Math.abs(value(`${zone}_amount`)) / 100);
      return hsvToRgb(value(`${zone}_hue`) / 360, amount, 1).map((channel) => (srgbToLinear(channel) - 0.5) * amount * 0.85) as [number, number, number];
    }),
  };
}

function hsvToRgb(hue: number, saturation: number, value: number): [number, number, number] {
  return [5, 3, 1].map((offset) => {
    const k = (((offset + hue * 6) % 6) + 6) % 6;
    return value - value * saturation * Math.max(0, Math.min(k, 4 - k, 1));
  }) as [number, number, number];
}

function rotateHue(rgb: [number, number, number], turns: number): [number, number, number] {
  const [r, g, b] = rgb;
  const max = Math.max(r, g, b);
  const delta = max - Math.min(r, g, b);
  if (delta <= 1e-6 || max <= 1e-6) return rgb;
  const hue = max === r ? (g - b) / delta : max === g ? 2 + (b - r) / delta : 4 + (r - g) / delta;
  return hsvToRgb(hue / 6 + turns, delta / max, max);
}

export function gradePixel(grade: Grade, rgb: [number, number, number]): [number, number, number] {
  let out = rgb.map((channel) => (channel - grade.black) * grade.scale * grade.slope + grade.lift) as [number, number, number];
  const y = luma(...out);
  const shadows = Math.min(1, Math.max(0, (0.5 - y) / 0.5)) ** 2;
  const highlights = Math.min(1, Math.max(0, (y - 0.5) / 0.5)) ** 2;
  const midtones = 1 - shadows - highlights;
  const at = (value: ZonedValue) => value[0] + value[1] * shadows + value[2] * midtones + value[3] * highlights;
  const aroundLuma = (amount: number) => {
    const level = luma(...out);
    for (let c = 0; c < 3; c++) out[c] = level + (out[c] - level) * amount;
  };

  const exposure = grade.exposure * (1 + at(grade.brightness));
  const temperature = at(grade.temperature);
  const tint = at(grade.tint);
  const magenta = 1 + Math.max(0, -tint) * 0.5;
  out[0] *= exposure * (1 + Math.max(0, temperature)) * magenta;
  out[1] *= exposure * (1 + Math.max(0, temperature) * 0.4) * (1 + Math.max(0, tint));
  out[2] *= exposure * (1 + Math.max(0, -temperature)) * magenta;
  const contrast = 1 + at(grade.contrast);
  for (let c = 0; c < 3; c++) out[c] = 0.18 + (out[c] - 0.18) * contrast;
  aroundLuma(1 + at(grade.saturation));
  const chroma = Math.min(1, Math.max(...out) - Math.min(...out));
  aroundLuma(1 + Math.min(1, Math.max(-1, at(grade.vibrance))) * (1 - chroma));
  if (grade.hue !== 0) out = rotateHue(out, grade.hue);
  const exponent = 1 / Math.min(10, Math.max(0.01, 1 + at(grade.gamma)));
  const masks = [shadows, midtones, highlights];
  for (let c = 0; c < 3; c++) {
    for (let zone = 0; zone < 3; zone++) out[c] *= 1 + grade.wheels[zone][c] * masks[zone];
    if (out[c] > 0) out[c] **= exponent;
  }
  return out;
}
