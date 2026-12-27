import { colorWheelPointToValues } from "../color.js";
import { attachColorControls, colorWidgetNameForZone, isNode, syncColorCorrectWidgets } from "../nodes/color-correct.js";
import { getCanvasPointer } from "../shared/geometry.js";
import { findWidget, resetNodeWidgetsToDefaults, setWidgetValue } from "../shared/widgets.js";
function markDirty(node, ctx) {
  const st = node.__imageops_state ?? null;
  if (!st) return;
  st.nativeDirty = true;
  ctx.markCanvasDirty();
  ctx.schedule(node, () => {
    ctx.startLoopIfVideo(node);
    ctx.refreshDependents(node);
  }, 0);
}
function refreshDirty(node, ctx) {
  const st = node.__imageops_state ?? null;
  if (!st) return;
  st.nativeDirty = true;
  ctx.markCanvasDirty();
  ctx.refreshNode(node);
}
function bindZoneWheel(node, ctx, canvas) {
  if (!canvas) return;
  const st0 = node.__imageops_state ?? null;
  const listenerOptions = st0?._abortController?.signal ? { signal: st0._abortController.signal } : void 0;
  let activePointerId = null;
  let moveRafPending = false;
  const commitWheelPoint = (event, notify) => {
    const st = node.__imageops_state ?? null;
    const zone = st?.colorActiveZone ?? "global";
    const point = getCanvasPointer(canvas, event);
    const values = colorWheelPointToValues(point.x, point.y, canvas);
    setWidgetValue(findWidget(node, colorWidgetNameForZone("hue", zone)), values.hueDeg, { notify });
    setWidgetValue(findWidget(node, colorWidgetNameForZone("amount", zone)), values.saturation, { notify });
    syncColorCorrectWidgets(node);
    if (notify) {
      markDirty(node, ctx);
    } else if (!moveRafPending) {
      moveRafPending = true;
      requestAnimationFrame(() => {
        moveRafPending = false;
        refreshDirty(node, ctx);
      });
    }
  };
  canvas.addEventListener("pointerdown", (event) => {
    activePointerId = event.pointerId;
    canvas.setPointerCapture?.(event.pointerId);
    commitWheelPoint(event, false);
  }, listenerOptions);
  canvas.addEventListener("pointermove", (event) => {
    if (activePointerId !== event.pointerId) return;
    commitWheelPoint(event, false);
  }, listenerOptions);
  const release = (event) => {
    if (activePointerId !== event.pointerId) return;
    activePointerId = null;
    canvas.releasePointerCapture?.(event.pointerId);
    commitWheelPoint(event, true);
  };
  canvas.addEventListener("pointerup", release, listenerOptions);
  canvas.addEventListener("pointercancel", release, listenerOptions);
}
function attachInteractions(node, ctx) {
  if (!isNode(node)) return;
  attachColorControls(node, ctx);
  const st = node.__imageops_state ?? null;
  if (!st || st.colorInteractiveHooked) return;
  st.colorInteractiveHooked = true;
  bindZoneWheel(node, ctx, st.colorWheelCanvas);
  st.colorWheelCanvas?.addEventListener("dblclick", () => {
    resetNodeWidgetsToDefaults(node);
    syncColorCorrectWidgets(node);
    markDirty(node, ctx);
  }, { signal: st._abortController?.signal });
}
export {
  attachInteractions
};
