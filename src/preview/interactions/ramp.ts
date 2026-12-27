import type { ComfyNode, NodeInteractionContext } from "../../types.js";
import { getRampHit, isNode as isRampNode, rampCanvasToNormalized, setRampHandle } from "../nodes/ramp.js";
import { holdPlayback } from "../shared/playback.js";
import { getPreviewWorldPoint } from "../shared/geometry.js";

export function attachInteractions(node: ComfyNode, ctx: NodeInteractionContext): void {
  if (!isRampNode(node)) return;
  const st = node.__imageops_state ?? null;
  const canvas = st?.canvas as HTMLCanvasElement | null;
  if (!st || !canvas || st.rampInteractiveHooked) return;
  st.rampInteractiveHooked = true;
  const listenerOptions = st._abortController?.signal ? { signal: st._abortController.signal } : undefined;

  let moveRafPending = false;

  const worldPt = (event: PointerEvent) => getPreviewWorldPoint(st, event);

  canvas.addEventListener("pointerdown", (event: PointerEvent) => {
    const geometry = st.rampGeometry;
    if (!geometry) return;
    const point = worldPt(event);
    const hit = getRampHit(node, geometry, point.x, point.y);
    if (!hit) return;
    event.preventDefault();
    event.stopPropagation();
    canvas.focus();
    try { canvas.setPointerCapture?.(event.pointerId); } catch {}
    st.rampDrag = { pointerId: event.pointerId, handle: hit };
    canvas.style.cursor = "grabbing";
  }, listenerOptions);

  canvas.addEventListener("pointermove", (event: PointerEvent) => {
    const point = worldPt(event);
    const drag = st.rampDrag;
    const geometry = st.rampGeometry;

    if (!drag || drag.pointerId !== event.pointerId || !geometry) {
      canvas.style.cursor = getRampHit(node, geometry, point.x, point.y) ? "grab" : "default";
      return;
    }

    event.preventDefault();
    const mapped = rampCanvasToNormalized(geometry, point.x, point.y);
    setRampHandle(node, drag.handle, mapped.xNorm, mapped.yNorm, false);
    canvas.style.cursor = "grabbing";
    if (!moveRafPending) {
      moveRafPending = true;
      requestAnimationFrame(() => {
        moveRafPending = false;
        holdPlayback(node);
        ctx.refreshPreviewOnly(node);
        ctx.refreshDependents(node);
      });
    }
  }, listenerOptions);

  const releaseDrag = (event: PointerEvent) => {
    if (!st.rampDrag || st.rampDrag.pointerId !== event.pointerId) return;
    const drag = st.rampDrag;
    st.rampDrag = null;
    try { canvas.releasePointerCapture?.(event.pointerId); } catch {}
    const point = worldPt(event);
    canvas.style.cursor = getRampHit(node, st.rampGeometry, point.x, point.y) ? "grab" : "default";
    if (st.rampGeometry) {
      const mapped = rampCanvasToNormalized(st.rampGeometry, point.x, point.y);
      setRampHandle(node, drag.handle, mapped.xNorm, mapped.yNorm, true);
    }
    ctx.refreshNode(node);
  };

  canvas.addEventListener("pointerup", releaseDrag, listenerOptions);
  canvas.addEventListener("pointercancel", releaseDrag, listenerOptions);
  canvas.addEventListener("pointerleave", () => {
    if (!st.rampDrag) canvas.style.cursor = "default";
  }, listenerOptions);
}
