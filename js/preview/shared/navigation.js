import { isNode as isDrawNode } from "../nodes/draw.js";
import { isNode as isRotoNode } from "../nodes/roto.js";
import { isNode as isTextNode } from "../nodes/text.js";
import { blit } from "./bounds.js";
import { clampPreviewZoom } from "./geometry.js";
import { ensureState, markPreviewInteraction } from "./state.js";
function isInteractiveNode(node) {
  return isDrawNode(node) || isTextNode(node);
}
function attachPreviewNavigation(node, canvasSize) {
  const st = ensureState(node);
  const canvas = st.canvas;
  if (!canvas) return;
  if (st.previewNavigationHooked && st.previewNavigationCanvas === canvas) return;
  st.previewNavigationHooked = true;
  st.previewNavigationCanvas = canvas;
  const listenerOptions = st._abortController?.signal ? { signal: st._abortController.signal } : void 0;
  const reblitNow = () => {
    if (!st.previewLastSource) return;
    blit(node, st, st.previewLastSource, canvasSize);
  };
  const safeRect = () => {
    const rect = canvas.getBoundingClientRect();
    if (rect.width < 1 || rect.height < 1) return null;
    return { rect, sx: st.previewSize / rect.width, sy: st.previewSize / rect.height };
  };
  canvas.addEventListener("pointerdown", (event) => {
    if (event.button !== 0 || !(event.ctrlKey || event.metaKey) || isInteractiveNode(node)) return;
    event.preventDefault();
    event.stopPropagation();
    try {
      canvas.setPointerCapture(event.pointerId);
    } catch {
    }
    const r = safeRect();
    if (!r) return;
    st.previewPanDrag = {
      pointerId: event.pointerId,
      startCanvasX: (event.clientX - r.rect.left) * r.sx,
      startCanvasY: (event.clientY - r.rect.top) * r.sy,
      startPanX: st.previewPanX,
      startPanY: st.previewPanY
    };
    canvas.style.cursor = "grabbing";
  }, listenerOptions);
  let panRafPending = false;
  canvas.addEventListener("pointermove", (event) => {
    if (!st.previewPanDrag || st.previewPanDrag.pointerId !== event.pointerId) return;
    const r = safeRect();
    if (!r) return;
    const cx = (event.clientX - r.rect.left) * r.sx;
    const cy = (event.clientY - r.rect.top) * r.sy;
    st.previewPanX = st.previewPanDrag.startPanX + (cx - st.previewPanDrag.startCanvasX);
    st.previewPanY = st.previewPanDrag.startPanY + (cy - st.previewPanDrag.startCanvasY);
    markPreviewInteraction(node);
    if (!panRafPending) {
      panRafPending = true;
      requestAnimationFrame(() => {
        panRafPending = false;
        reblitNow();
      });
    }
  }, listenerOptions);
  const releasePanDrag = (event) => {
    if (st.previewPanDrag?.pointerId === event.pointerId) {
      st.previewPanDrag = null;
      canvas.style.cursor = "";
      try {
        canvas.releasePointerCapture(event.pointerId);
      } catch {
      }
    }
  };
  canvas.addEventListener("pointerup", releasePanDrag, listenerOptions);
  canvas.addEventListener("pointercancel", releasePanDrag, listenerOptions);
  canvas.addEventListener("lostpointercapture", releasePanDrag, listenerOptions);
  const handleWheel = (event) => {
    const target = event.target;
    if (target !== canvas && !canvas.contains(target)) return;
    if (isInteractiveNode(node)) return;
    if (!(event.ctrlKey || event.metaKey)) return;
    event.stopImmediatePropagation();
    event.preventDefault();
    const r = safeRect();
    if (!r) return;
    const mx = (event.clientX - r.rect.left) * r.sx - st.previewSize / 2;
    const my = (event.clientY - r.rect.top) * r.sy - st.previewSize / 2;
    const factor = event.deltaY < 0 ? 1.1 : 1 / 1.1;
    const prevZoom = st.previewZoom ?? 1;
    const newZoom = clampPreviewZoom(prevZoom * factor);
    const ratio = newZoom / Math.max(1e-3, prevZoom);
    st.previewPanX = mx - (mx - (st.previewPanX ?? 0)) * ratio;
    st.previewPanY = my - (my - (st.previewPanY ?? 0)) * ratio;
    st.previewZoom = newZoom;
    markPreviewInteraction(node);
    reblitNow();
  };
  const signal = st?._abortController?.signal;
  document.addEventListener("wheel", handleWheel, { capture: true, passive: false, signal });
  st._navWheelCleanup = () => document.removeEventListener("wheel", handleWheel, { capture: true });
  canvas.addEventListener("dblclick", () => {
    if (isInteractiveNode(node) || isRotoNode(node)) return;
    if (st.previewZoom === 1 && st.previewPanX === 0 && st.previewPanY === 0) return;
    st.previewZoom = 1;
    st.previewPanX = 0;
    st.previewPanY = 0;
    reblitNow();
  }, listenerOptions);
}
export {
  attachPreviewNavigation
};
