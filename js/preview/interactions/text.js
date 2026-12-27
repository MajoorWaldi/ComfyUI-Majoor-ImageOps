import { isNode as isTextNode } from "../nodes/text.js";
import { findWidget, setWidgetValue, widgetNumber } from "../shared/widgets.js";
function clampFloat(value, fallback, min, max) {
  if (!Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(max, value));
}
function attachInteractions(node, ctx) {
  if (!isTextNode(node)) return;
  const st = node.__imageops_state ?? null;
  const canvas = st?.canvas;
  if (!st || !canvas || canvas.dataset.textInteractiveHooked === "1") return;
  canvas.dataset.textInteractiveHooked = "1";
  canvas.style.cursor = "grab";
  let drag = null;
  canvas.addEventListener("pointerdown", (event) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    try {
      canvas.setPointerCapture(event.pointerId);
    } catch {
    }
    drag = {
      pointerId: event.pointerId,
      startClientX: event.clientX,
      startClientY: event.clientY,
      startWX: widgetNumber(node, "x", 0.5),
      startWY: widgetNumber(node, "y", 0.5)
    };
    canvas.style.cursor = "grabbing";
  });
  canvas.addEventListener("pointermove", (event) => {
    if (!drag || drag.pointerId !== event.pointerId) return;
    event.preventDefault();
    event.stopPropagation();
    const rect = canvas.getBoundingClientRect();
    if (rect.width < 1 || rect.height < 1) return;
    const fit = st.fitGeometry;
    const zoom = Math.max(0.35, st.previewZoom ?? 1);
    const scaleX = fit ? fit.drawWidth / st.previewSize : 1;
    const scaleY = fit ? fit.drawHeight / st.previewSize : 1;
    const effWidth = Math.max(1, rect.width * scaleX * zoom);
    const effHeight = Math.max(1, rect.height * scaleY * zoom);
    const dx = (event.clientX - drag.startClientX) / effWidth;
    const dy = (event.clientY - drag.startClientY) / effHeight;
    const newX = clampFloat(drag.startWX + dx, 0.5, -2, 3);
    const newY = clampFloat(drag.startWY + dy, 0.5, -2, 3);
    setWidgetValue(findWidget(node, "x"), Math.round(newX * 1e3) / 1e3);
    setWidgetValue(findWidget(node, "y"), Math.round(newY * 1e3) / 1e3);
    ctx.refreshNode(node);
  });
  const endDrag = (event) => {
    if (!drag || drag.pointerId !== event.pointerId) return;
    drag = null;
    canvas.style.cursor = "grab";
    ctx.refreshDependents(node);
  };
  canvas.addEventListener("pointerup", endDrag);
  canvas.addEventListener("pointercancel", endDrag);
  canvas.addEventListener("wheel", (event) => {
    event.preventDefault();
    event.stopPropagation();
    const step = event.shiftKey ? 10 : 2;
    const delta = event.deltaY > 0 ? -step : step;
    const current = Math.max(1, Math.round(widgetNumber(node, "font_size", 64)));
    const next = Math.max(1, Math.min(512, current + delta));
    setWidgetValue(findWidget(node, "font_size"), next);
    ctx.refreshNode(node);
  }, { passive: false });
}
export {
  attachInteractions
};
