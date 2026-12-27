import { luma, srgbToLinear } from "./raster.js";
const ZONES = ["shadows", "midtones", "highlights"];
function resolveGrade(params) {
  const value = (name, neutral = 0) => params[name] ?? neutral;
  const zoned = (name, divisor = 100, neutral = 0) => ["", ...ZONES.map((zone) => `${zone}_`)].map((prefix) => (value(prefix + name, neutral) - neutral) / divisor);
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
      return hsvToRgb(value(`${zone}_hue`) / 360, amount, 1).map((channel) => (srgbToLinear(channel) - 0.5) * amount * 0.85);
    })
  };
}
function hsvToRgb(hue, saturation, value) {
  return [5, 3, 1].map((offset) => {
    const k = ((offset + hue * 6) % 6 + 6) % 6;
    return value - value * saturation * Math.max(0, Math.min(k, 4 - k, 1));
  });
}
function rotateHue(rgb, turns) {
  const [r, g, b] = rgb;
  const max = Math.max(r, g, b);
  const delta = max - Math.min(r, g, b);
  if (delta <= 1e-6 || max <= 1e-6) return rgb;
  const hue = max === r ? (g - b) / delta : max === g ? 2 + (b - r) / delta : 4 + (r - g) / delta;
  return hsvToRgb(hue / 6 + turns, delta / max, max);
}
function gradePixel(grade, rgb) {
  let out = rgb.map((channel) => (channel - grade.black) * grade.scale * grade.slope + grade.lift);
  const y = luma(...out);
  const shadows = Math.min(1, Math.max(0, (0.5 - y) / 0.5)) ** 2;
  const highlights = Math.min(1, Math.max(0, (y - 0.5) / 0.5)) ** 2;
  const midtones = 1 - shadows - highlights;
  const at = (value) => value[0] + value[1] * shadows + value[2] * midtones + value[3] * highlights;
  const aroundLuma = (amount) => {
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
export {
  gradePixel,
  resolveGrade
};
