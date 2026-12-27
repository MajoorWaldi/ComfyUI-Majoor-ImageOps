import type { ComfyNode } from "../../types.js";
import { addControl, findWidget, setControl, setWidgetBooleanValue, setWidgetStringValue, setWidgetValue, widgetBoolean, widgetNumber, widgetString } from "../shared/widgets.js";

export const NODE_CLASS = "ImageOpsGrain";

const PRESETS: Record<string, { amount: number; blend: string; mono: boolean }> = {
  clean: { amount: 0.02, blend: "add", mono: false },
  subtle: { amount: 0.06, blend: "overlay", mono: false },
  cinema: { amount: 0.12, blend: "soft_light", mono: false },
  "b&w": { amount: 0.18, blend: "overlay", mono: true },
  heavy: { amount: 0.35, blend: "soft_light", mono: false },
};

export function isNode(node: ComfyNode): boolean {
  return String(node?.comfyClass ?? "") === NODE_CLASS;
}

export function attachGrainControls(node: ComfyNode): void {
  addControl(node, { type: "combo", name: "preset", value: "custom", options: { values: ["custom", ...Object.keys(PRESETS)] }, before: "amount" }, (name: string) => {
    const preset = PRESETS[name];
    if (!preset) return;
    setWidgetValue(findWidget(node, "amount"), preset.amount);
    setWidgetStringValue(findWidget(node, "blend_mode"), preset.blend);
    setWidgetBooleanValue(findWidget(node, "monochrome"), preset.mono);
  });
}

export function getGrainInfoText(node: ComfyNode): string {
  const amount = Math.round(Math.max(0, Math.min(1, widgetNumber(node, "amount", 0.08))) * 100);
  const blendMode = widgetString(node, "blend_mode", "add").replace(/_/g, " ");
  const monochrome = widgetBoolean(node, "monochrome", true) ? "mono" : "rgb";
  const animated = widgetBoolean(node, "animated", true) ? "animated" : "static";
  const frames = Math.max(1, Math.round(widgetNumber(node, "frame_length", 1)));
  const bypass = widgetBoolean(node, "bypass", false) ? ", bypass" : "";
  return `Grain preview (${blendMode}, ${amount}%, ${monochrome}, ${animated}, ${frames}f${bypass})`;
}

export function syncGrainWidgets(node: ComfyNode): void {
  if (!isNode(node)) return;
  const amount = widgetNumber(node, "amount", 0.08);
  const blend = widgetString(node, "blend_mode", "add");
  const mono = widgetBoolean(node, "monochrome", true);
  const match = Object.entries(PRESETS).find(([, preset]) => Math.abs(preset.amount - amount) < 1e-6 && preset.blend === blend && preset.mono === mono);
  setControl(node, "preset", match?.[0] ?? "custom");
}
