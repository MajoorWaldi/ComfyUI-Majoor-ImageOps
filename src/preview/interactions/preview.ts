import type { ComfyNode, ViewerInteractionContext } from "../../types.js";
import { getPreviewInfoText, wipeLine } from "../nodes/preview.js";
import { getPreviewWorldPoint } from "../shared/geometry.js";
import { holdPlayback, setPlaying } from "../shared/playback.js";
import { setInfo } from "../shared/state.js";
import { findWidget, setWidgetValue } from "../shared/widgets.js";

/** Drag the split of the wipe, read the colors under the pointer, step with the arrow keys. */
export function attachInteractions(node: ComfyNode, ctx: ViewerInteractionContext): void {
  const st = node.__imageops_state;
  const canvas = st?.canvas;
  if (!st || !canvas || st.viewerHooked) return;
  st.viewerHooked = true;
  const options = { signal: st._abortController?.signal };
  let dragging: number | null = null;

  const place = (event: PointerEvent): { u: number; v: number } | null => {
    if (!st.fitGeometry) return null;
    const { dx, dy, drawWidth, drawHeight } = st.fitGeometry;
    const point = getPreviewWorldPoint(st, event);
    return { u: (point.x - dx) / drawWidth, v: (point.y - dy) / drawHeight };
  };
  const inside = (at: { u: number; v: number } | null): boolean => !!at && at.u >= 0 && at.u < 1 && at.v >= 0 && at.v < 1;

  const moveSplit = (event: PointerEvent): void => {
    const at = place(event);
    if (!at) return;
    setWidgetValue(findWidget(node, "wipe_position"), Math.round(Math.max(0, Math.min(1, at.u)) * 1000) / 1000, { notify: false });
    holdPlayback(node);
    ctx.refreshPreviewOnly(node);
  };

  canvas.addEventListener("pointerdown", (event) => {
    canvas.focus();
    if (event.button !== 0 || event.ctrlKey || event.metaKey || wipeLine(node) == null || !inside(place(event))) return;
    event.preventDefault();
    event.stopPropagation();
    dragging = event.pointerId;
    canvas.setPointerCapture(event.pointerId);
    moveSplit(event);
  }, options);

  canvas.addEventListener("pointermove", (event) => {
    if (dragging === event.pointerId) moveSplit(event);
    if (st.previewPanDrag) return;
    canvas.style.cursor = wipeLine(node) == null ? "crosshair" : "ew-resize";
    const at = place(event);
    st.probe = inside(at) ? at : null;
    setInfo(st, getPreviewInfoText(node));
  }, options);

  const release = (event: PointerEvent): void => {
    if (dragging !== event.pointerId) return;
    dragging = null;
    ctx.refreshNode(node);
  };
  canvas.addEventListener("pointerup", release, options);
  canvas.addEventListener("pointercancel", release, options);
  canvas.addEventListener("pointerleave", () => {
    st.probe = null;
    setInfo(st, getPreviewInfoText(node));
  }, options);

  canvas.addEventListener("keydown", (event) => {
    const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
    if (!step || event.ctrlKey || event.metaKey || event.altKey || st.previewFrameCount <= 1) return;
    event.preventDefault();
    event.stopPropagation();
    setPlaying(node, false);
    ctx.seekFrame(node, ((st.previewFrameIndex ?? 0) + step + st.previewFrameCount) % st.previewFrameCount);
  }, options);
}
