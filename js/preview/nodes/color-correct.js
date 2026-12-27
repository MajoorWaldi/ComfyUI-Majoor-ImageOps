import { drawColorWheel, getColorWheelSwatchCss } from "../color.js";
import { clampDrawOpacity } from "../draw.js";
import { getUiState, setUiState } from "../shared/ui-persist.js";
import { addControl, findWidget, setControl, setControlLabel, setWidgetVisible, showWidgets, widgetNumber } from "../shared/widgets.js";
const NODE_CLASS = "ImageOpsColorAjust";
const CURVE_COLLAPSED_KEY = "curveCollapsed";
const ZONES = ["global", "shadows", "midtones", "highlights"];
const ZONE_PARAMS = ["hue", "amount", "temperature", "tint", "contrast", "saturation", "vibrance", "gamma", "brightness"];
const GLOBAL_WIDGETS = [
  "temperature",
  "tint",
  "hue",
  "brightness",
  "contrast",
  "saturation",
  "vibrance",
  "gamma",
  "exposure",
  "blackpoint",
  "whitepoint",
  "lift",
  "gain",
  "multiply",
  "offset"
];
function isNode(node) {
  return String(node?.comfyClass ?? "") === NODE_CLASS;
}
function createColorWheelUi() {
  const wheelCanvas = document.createElement("canvas");
  wheelCanvas.width = 152;
  wheelCanvas.height = 152;
  wheelCanvas.style.width = "100%";
  wheelCanvas.style.aspectRatio = "1";
  wheelCanvas.style.borderRadius = "999px";
  wheelCanvas.style.cursor = "crosshair";
  wheelCanvas.style.background = "radial-gradient(circle at center, rgba(255,255,255,0.08), rgba(255,255,255,0.02) 55%, rgba(0,0,0,0.18) 100%)";
  wheelCanvas.style.border = "1px solid rgba(255,255,255,0.1)";
  wheelCanvas.style.boxSizing = "border-box";
  const colorMeta = document.createElement("div");
  colorMeta.style.display = "grid";
  colorMeta.style.gap = "6px";
  colorMeta.style.alignContent = "start";
  const colorTitle = document.createElement("div");
  colorTitle.textContent = "Color wheel";
  colorTitle.style.fontSize = "12px";
  colorTitle.style.fontWeight = "600";
  colorTitle.style.letterSpacing = "0.02em";
  const colorHint = document.createElement("div");
  colorHint.textContent = "Drag for hue and amount in the chosen zone. Double-click resets the whole grade.";
  colorHint.style.fontSize = "11px";
  colorHint.style.opacity = "0.72";
  colorHint.style.lineHeight = "1.35";
  const swatch = document.createElement("div");
  swatch.style.height = "34px";
  swatch.style.borderRadius = "10px";
  swatch.style.border = "1px solid rgba(255,255,255,0.12)";
  swatch.style.background = "linear-gradient(135deg, rgba(255,255,255,0.18), rgba(255,255,255,0.02))";
  const readoutRow = document.createElement("div");
  readoutRow.style.display = "grid";
  readoutRow.style.gridTemplateColumns = "minmax(0,1fr) minmax(0,1fr)";
  readoutRow.style.gap = "6px";
  const hueLabel = document.createElement("div");
  hueLabel.style.fontSize = "11px";
  hueLabel.style.opacity = "0.86";
  hueLabel.textContent = "Hue 0 deg";
  const satLabel = document.createElement("div");
  satLabel.style.fontSize = "11px";
  satLabel.style.opacity = "0.86";
  satLabel.style.textAlign = "right";
  satLabel.textContent = "Sat 0%";
  readoutRow.appendChild(hueLabel);
  readoutRow.appendChild(satLabel);
  colorMeta.appendChild(colorTitle);
  colorMeta.appendChild(colorHint);
  colorMeta.appendChild(swatch);
  colorMeta.appendChild(readoutRow);
  const controls = document.createElement("div");
  controls.style.marginTop = "8px";
  controls.style.display = "grid";
  controls.style.gridTemplateColumns = "minmax(132px, 152px) minmax(0,1fr)";
  controls.style.gap = "10px";
  controls.appendChild(wheelCanvas);
  controls.appendChild(colorMeta);
  return { controls, wheelCanvas, hueLabel, satLabel, swatch };
}
function colorWidgetNameForZone(param, zone) {
  if (zone === "global") return param === "amount" ? "saturation" : param;
  return `${zone}_${param}`;
}
function attachColorControls(node, ctx) {
  const st = node.__imageops_state;
  if (!st) return;
  addControl(node, { type: "combo", name: "zone", value: "global", options: { values: ZONES }, before: "temperature" }, (zone) => {
    st.colorActiveZone = zone;
    syncColorCorrectWidgets(node);
    ctx.markCanvasDirty();
  });
  addControl(node, { type: "button", name: "curve_toggle", before: "curve" }, () => {
    setUiState(NODE_CLASS, CURVE_COLLAPSED_KEY, !getUiState(NODE_CLASS, CURVE_COLLAPSED_KEY, true));
    syncColorCorrectWidgets(node);
  });
}
function syncColorCorrectWidgets(node) {
  if (!isNode(node)) return;
  const st = node.__imageops_state ?? null;
  if (!st) return;
  const zone = st.colorActiveZone ?? "global";
  setControl(node, "zone", zone);
  const visibility = {};
  for (const name of GLOBAL_WIDGETS) visibility[name] = zone === "global";
  for (const other of ZONES.slice(1)) {
    for (const param of ZONE_PARAMS) visibility[`${other}_${param}`] = zone === other;
  }
  showWidgets(node, visibility);
  const collapsed = getUiState(NODE_CLASS, CURVE_COLLAPSED_KEY, true);
  setControlLabel(node, "curve_toggle", collapsed ? "\u25B8 Curve" : "\u25BE Curve");
  setWidgetVisible(findWidget(node, "curve"), !collapsed);
  const hue = widgetNumber(node, colorWidgetNameForZone("hue", zone), 0);
  const amount = widgetNumber(node, colorWidgetNameForZone("amount", zone), 0);
  if (st.colorWheelCanvas) drawColorWheel(st.colorWheelCanvas, hue, Math.max(0, amount));
  if (st.colorHueLabel) st.colorHueLabel.textContent = `Hue ${Math.round(hue)} deg`;
  if (st.colorSatLabel) st.colorSatLabel.textContent = `Sat ${Math.round(amount)}%`;
  if (st.colorSwatch) {
    const tintCss = getColorWheelSwatchCss(hue, Math.max(0, amount));
    const desat = clampDrawOpacity(1 + amount / 100, 0);
    st.colorSwatch.style.background = amount < 0 ? `linear-gradient(135deg, rgba(255,255,255,${0.12 + desat * 0.18}), rgba(255,255,255,0.04))` : `linear-gradient(135deg, ${tintCss}, rgba(12,12,16,0.22))`;
  }
}
export {
  NODE_CLASS,
  attachColorControls,
  colorWidgetNameForZone,
  createColorWheelUi,
  isNode,
  syncColorCorrectWidgets
};
