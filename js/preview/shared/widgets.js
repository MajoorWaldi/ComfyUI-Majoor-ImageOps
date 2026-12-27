import { markCanvasDirty } from "./canvas.js";
function syncWidgetElement(widget, value) {
  const element = widget?.element;
  if (!element) return;
  if (typeof value === "boolean") {
    if ("checked" in element) {
      element.checked = value;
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
function notifyWidgetChanged(widget, value) {
  if (!widget) return;
  try {
    widget.callback?.(value);
  } catch {
  }
}
function findWidget(node, name) {
  return node?.widgets?.find((w) => w?.name === name) ?? null;
}
function widgetNumber(node, name, fallback = 0) {
  const value = findWidget(node, name)?.value;
  const parsed = parseFloat(String(value ?? ""));
  return Number.isFinite(parsed) ? parsed : fallback;
}
function widgetString(node, name, fallback = "") {
  const value = findWidget(node, name)?.value;
  return typeof value === "string" ? value : fallback;
}
function widgetBoolean(node, name, fallback = false) {
  const value = findWidget(node, name)?.value;
  if (typeof value === "boolean") return value;
  if (typeof value === "number") return !!value;
  if (typeof value === "string") return value.toLowerCase() === "true";
  return fallback;
}
function setWidgetValue(widget, value, options = {}) {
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
function setWidgetStringValue(widget, value, options = {}) {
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
function setWidgetBooleanValue(widget, value, options = {}) {
  if (!widget) return;
  const notify = options.notify !== false;
  const dirty = options.dirty !== false;
  const current = typeof widget.value === "boolean" ? widget.value : String(widget.value ?? "false").toLowerCase() === "true";
  const changed = current !== value;
  widget.value = value;
  syncWidgetElement(widget, value);
  if (changed) {
    if (notify) notifyWidgetChanged(widget, value);
    if (dirty) markCanvasDirty();
  }
}
function setWidgetVisible(widget, visible) {
  if (!widget || Boolean(widget.hidden) === !visible && Boolean(widget.options?.hidden) === !visible) return;
  widget.options = { ...widget.options, hidden: !visible };
  widget.hidden = !visible;
  if (widget.element) widget.element.hidden = !visible;
  markCanvasDirty();
}
function showWidgets(node, visibility) {
  const before = node.widgets?.filter((widget) => !widget.hidden).length;
  for (const [name, visible] of Object.entries(visibility)) {
    const linked = node.inputs?.some((input) => input.widget?.name === name && input.link != null);
    setWidgetVisible(findWidget(node, name), visible || Boolean(linked));
  }
  if (node.widgets?.filter((widget) => !widget.hidden).length !== before) fitNodeHeight(node);
}
function fitNodeHeight(node) {
  if (!node.computeSize || !node.setSize || !node.size) return;
  const height = node.computeSize()[1];
  const hasTextBox = node.widgets?.some((widget) => widget.type === "customtext");
  node.setSize([node.size[0], hasTextBox ? Math.max(node.size[1], height) : height]);
}
function addControl(node, spec, onChange) {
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
function setControl(node, name, value, options) {
  const widget = findWidget(node, name);
  if (!widget) return;
  if (options) for (const [key, option] of Object.entries(options)) {
    if (JSON.stringify(widget.options?.[key]) !== JSON.stringify(option)) widget.options = { ...widget.options, [key]: option };
  }
  if (widget.value !== value) widget.value = value;
}
function setControlLabel(node, name, label) {
  const widget = findWidget(node, name);
  if (widget && widget.label !== label) widget.label = label;
}
function cloneDefaultValue(value) {
  if (value == null || typeof value !== "object") return value;
  try {
    return structuredClone(value);
  } catch {
    return JSON.parse(JSON.stringify(value));
  }
}
function getWidgetDefaultValue(node, name) {
  const nodeData = node?.constructor?.nodeData;
  const entry = nodeData?.input?.required?.[name] ?? nodeData?.input?.optional?.[name];
  if (!Array.isArray(entry)) return void 0;
  const options = entry[1];
  return options && typeof options === "object" ? cloneDefaultValue(options.default) : void 0;
}
function resetNodeWidgetsToDefaults(node) {
  const resetNames = [];
  for (const widget of node?.widgets ?? []) {
    const name = widget?.name;
    if (!name) continue;
    const defaultValue = getWidgetDefaultValue(node, name);
    if (defaultValue === void 0) continue;
    if (typeof defaultValue === "boolean") {
      setWidgetBooleanValue(widget, defaultValue);
    } else if (typeof defaultValue === "number") {
      setWidgetValue(widget, defaultValue);
    } else if (typeof defaultValue === "string") {
      setWidgetStringValue(widget, defaultValue);
    } else {
      widget.value = cloneDefaultValue(defaultValue);
    }
    resetNames.push(name);
  }
  return resetNames;
}
export {
  addControl,
  findWidget,
  fitNodeHeight,
  getWidgetDefaultValue,
  resetNodeWidgetsToDefaults,
  setControl,
  setControlLabel,
  setWidgetBooleanValue,
  setWidgetStringValue,
  setWidgetValue,
  setWidgetVisible,
  showWidgets,
  widgetBoolean,
  widgetNumber,
  widgetString
};
