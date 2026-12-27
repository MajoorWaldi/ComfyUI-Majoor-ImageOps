import type { ComfyNode, ComfyWidget } from "../../types.js";
import { markCanvasDirty } from "./canvas.js";

function syncWidgetElement(widget: ComfyWidget | null, value: string | number | boolean): void {
  const element = widget?.element as (HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement | null | undefined);
  if (!element) return;

  if (typeof value === "boolean") {
    if ("checked" in element) {
      (element as HTMLInputElement).checked = value;
    }
    if ("value" in element) {
      element.value = value ? "true" : "false";
    }
    return;
  }

  if ("value" in element) {
    element.value = String(value);
  }
}

type WidgetSetOptions = {
  notify?: boolean;
  dirty?: boolean;
};

function notifyWidgetChanged(widget: ComfyWidget | null, value: string | number | boolean): void {
  if (!widget) return;
  try {
    widget.callback?.(value);
  } catch {}
}

export function findWidget(node: ComfyNode, name: string) {
  return node?.widgets?.find((w) => w?.name === name) ?? null;
}

export function widgetNumber(node: ComfyNode, name: string, fallback: number = 0): number {
  const value = findWidget(node, name)?.value;
  const parsed = parseFloat(String(value ?? ""));
  return Number.isFinite(parsed) ? parsed : fallback;
}

export function widgetString(node: ComfyNode, name: string, fallback: string = ""): string {
  const value = findWidget(node, name)?.value;
  return typeof value === "string" ? value : fallback;
}

export function widgetBoolean(node: ComfyNode, name: string, fallback: boolean = false): boolean {
  const value = findWidget(node, name)?.value;
  if (typeof value === "boolean") return value;
  if (typeof value === "number") return !!value;
  if (typeof value === "string") return value.toLowerCase() === "true";
  return fallback;
}

export function setWidgetValue(widget: ComfyWidget | null, value: number, options: WidgetSetOptions = {}): void {
  if (!widget) return;
  const notify = options.notify !== false;
  const dirty = options.dirty !== false;
  const changed = Number(widget.value) !== Number(value);
  widget.value = value;
  syncWidgetElement(widget, value);
  if (changed) {
    if (notify) notifyWidgetChanged(widget, value);
    if (dirty) markCanvasDirty();
  }
}

export function setWidgetStringValue(widget: ComfyWidget | null, value: string, options: WidgetSetOptions = {}): void {
  if (!widget) return;
  const notify = options.notify !== false;
  const dirty = options.dirty !== false;
  const changed = String(widget.value ?? "") !== String(value);
  widget.value = value;
  syncWidgetElement(widget, value);
  if (changed) {
    if (notify) notifyWidgetChanged(widget, value);
    if (dirty) markCanvasDirty();
  }
}

export function setWidgetBooleanValue(widget: ComfyWidget | null, value: boolean, options: WidgetSetOptions = {}): void {
  if (!widget) return;
  const notify = options.notify !== false;
  const dirty = options.dirty !== false;
  const current = typeof widget.value === "boolean"
    ? widget.value
    : String(widget.value ?? "false").toLowerCase() === "true";
  const changed = current !== value;
  widget.value = value;
  syncWidgetElement(widget, value);
  if (changed) {
    if (notify) notifyWidgetChanged(widget, value);
    if (dirty) markCanvasDirty();
  }
}

/** Hide a widget for now. Its value is kept and still sent to the backend. */
export function setWidgetVisible(widget: ComfyWidget | null, visible: boolean): void {
  if (!widget || (Boolean(widget.hidden) === !visible && Boolean(widget.options?.hidden) === !visible)) return;
  // The classic canvas reads widget.hidden, older Nodes 2.0 read options.hidden.
  widget.options = { ...widget.options, hidden: !visible };
  widget.hidden = !visible;
  if (widget.element) widget.element.hidden = !visible;
  markCanvasDirty();
}

/** Show the widgets marked true and hide the others. A widget driven by a link stays visible with its socket. */
export function showWidgets(node: ComfyNode, visibility: Record<string, boolean>): void {
  const before = node.widgets?.filter((widget) => !widget.hidden).length;
  for (const [name, visible] of Object.entries(visibility)) {
    const linked = node.inputs?.some((input) => input.widget?.name === name && input.link != null);
    setWidgetVisible(findWidget(node, name), visible || Boolean(linked));
  }
  if (node.widgets?.filter((widget) => !widget.hidden).length !== before) fitNodeHeight(node);
}

/** Close the gap left by hidden widgets. A text box keeps the height it was given. */
export function fitNodeHeight(node: ComfyNode): void {
  if (!node.computeSize || !node.setSize || !node.size) return;
  const height = node.computeSize()[1];
  const hasTextBox = node.widgets?.some((widget) => widget.type === "customtext");
  node.setSize([node.size[0], hasTextBox ? Math.max(node.size[1], height) : height]);
}

type ControlSpec = {
  type: "button" | "combo" | "number" | "slider" | "toggle";
  name: string;
  label?: string;
  value?: string | number | boolean;
  options?: Record<string, unknown>;
  /** Widget to sit above. Without it, the control goes last. */
  before?: string;
};

/** Add a native widget that drives the live preview only: it is not an input, and is not saved. */
export function addControl(node: ComfyNode, spec: ControlSpec, onChange: (value: any) => void): ComfyWidget | null {
  const existing = findWidget(node, spec.name);
  if (existing || !node.addWidget || !node.widgets) return existing;
  const widget = node.addWidget(spec.type, spec.name, spec.value ?? "", onChange, { ...spec.options, serialize: false });
  widget.serialize = false;
  widget.label = spec.label ?? spec.name;
  const target = spec.before ? node.widgets.findIndex((other) => other.name === spec.before) : -1;
  if (target >= 0) {
    node.widgets.splice(node.widgets.indexOf(widget), 1);
    node.widgets.splice(target, 0, widget);
  }
  return widget;
}

/** Refresh what a control displays, without calling it. */
export function setControl(node: ComfyNode, name: string, value: string | number | boolean, options?: Record<string, unknown>): void {
  const widget = findWidget(node, name);
  if (!widget) return;
  if (options) for (const [key, option] of Object.entries(options)) {
    if (JSON.stringify(widget.options?.[key]) !== JSON.stringify(option)) widget.options = { ...widget.options, [key]: option };
  }
  if (widget.value !== value) widget.value = value;
}

export function setControlLabel(node: ComfyNode, name: string, label: string): void {
  const widget = findWidget(node, name);
  if (widget && widget.label !== label) widget.label = label;
}

function cloneDefaultValue<T>(value: T): T {
  if (value == null || typeof value !== "object") return value;
  try {
    return structuredClone(value);
  } catch {
    return JSON.parse(JSON.stringify(value)) as T;
  }
}

export function getWidgetDefaultValue(node: ComfyNode, name: string): unknown {
  const nodeData = (node as any)?.constructor?.nodeData;
  const entry = nodeData?.input?.required?.[name] ?? nodeData?.input?.optional?.[name];
  if (!Array.isArray(entry)) return undefined;
  const options = entry[1];
  return options && typeof options === "object" ? cloneDefaultValue(options.default) : undefined;
}

export function resetNodeWidgetsToDefaults(node: ComfyNode): string[] {
  const resetNames: string[] = [];

  for (const widget of node?.widgets ?? []) {
    const name = widget?.name;
    if (!name) continue;

    const defaultValue = getWidgetDefaultValue(node, name);
    if (defaultValue === undefined) continue;

    if (typeof defaultValue === "boolean") {
      setWidgetBooleanValue(widget, defaultValue);
    } else if (typeof defaultValue === "number") {
      setWidgetValue(widget, defaultValue);
    } else if (typeof defaultValue === "string") {
      setWidgetStringValue(widget, defaultValue);
    } else {
      (widget as any).value = cloneDefaultValue(defaultValue);
    }
    resetNames.push(name);
  }

  return resetNames;
}
