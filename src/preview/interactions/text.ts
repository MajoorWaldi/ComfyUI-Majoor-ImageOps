import type { ComfyNode, NodeInteractionContext } from "../../types.js";
import { isNode as isTextNode } from "../nodes/text.js";
import { findWidget, setWidgetValue, widgetNumber } from "../shared/widgets.js";

function clampFloat(value: number, fallback: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(max, value));
}

export function attachInteractions(node: ComfyNode, ctx: NodeInteractionContext): void {
  if (!isTextNode(node)) return;
  const st = node.__imageops_state ?? null;
  const canvas = st?.canvas;
  if (!st || !canvas || canvas.dataset.textInteractiveHooked === "1") return;
  canvas.dataset.textInteractiveHooked = "1";

  // Default cursor: indicate draggable
  canvas.style.cursor = "grab";

  // Drag left-button → move text (x / y normalized)
  type TextDrag = { pointerId: number; startClientX: number; startClientY: number; startWX: number; startWY: number };
  let drag: TextDrag | null = null;

  canvas.addEventListener("pointerdown", (event: PointerEvent) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    try { canvas.setPointerCapture(event.pointerId); } catch { /* ignore */ }
    drag = {
      pointerId: event.pointerId,
      startClientX: event.clientX,
      startClientY: event.clientY,
      startWX: widgetNumber(node, "x", 0.5),
      startWY: widgetNumber(node, "y", 0.5),
    };
    canvas.style.cursor = "grabbing";
  });

  canvas.addEventListener("pointermove", (event: PointerEvent) => {
    if (!drag || drag.pointerId !== event.pointerId) return;
    event.preventDefault();
    event.stopPropagation();
    const rect = canvas.getBoundingClientRect();
    if (rect.width < 1 || rect.height < 1) return;
    const fit = (st as any).fitGeometry;
    const zoom = Math.max(0.35, (st as any).previewZoom ?? 1);
    const scaleX = fit ? (fit.drawWidth / st.previewSize) : 1;
    const scaleY = fit ? (fit.drawHeight / st.previewSize) : 1;
    const effWidth = Math.max(1, rect.width * scaleX * zoom);
    const effHeight = Math.max(1, rect.height * scaleY * zoom);
    const dx = (event.clientX - drag.startClientX) / effWidth;
    const dy = (event.clientY - drag.startClientY) / effHeight;
    const newX = clampFloat(drag.startWX + dx, 0.5, -2, 3);
    const newY = clampFloat(drag.startWY + dy, 0.5, -2, 3);
    setWidgetValue(findWidget(node, "x"), Math.round(newX * 1000) / 1000);
    setWidgetValue(findWidget(node, "y"), Math.round(newY * 1000) / 1000);
    ctx.refreshNode(node);
  });

  const endDrag = (event: PointerEvent): void => {
    if (!drag || drag.pointerId !== event.pointerId) return;
    drag = null;
    canvas.style.cursor = "grab";
    ctx.refreshDependents(node);
  };
  canvas.addEventListener("pointerup", endDrag);
  canvas.addEventListener("pointercancel", endDrag);

  canvas.addEventListener("wheel", (event: WheelEvent) => {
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
