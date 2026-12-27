import { findWidget, setWidgetValue, widgetNumber, widgetString } from "../shared/widgets.js";
import type { ComfyNode, NodeInteractionContext, PadOutPreviewGeometry } from "../../types.js";
import { dragLockedPadOutFrame, getPadOutCursor, getPadOutFrame, getPadOutInteractionMode, getPadOutTargetRatio, isNode, setPadOutOutputRect, setPadOutPadding } from "../nodes/pad-out.js";
import { holdPlayback } from "../shared/playback.js";
import { getPreviewWorldPoint } from "../shared/geometry.js";

export function attachInteractions(node: ComfyNode, ctx: NodeInteractionContext): void {
  if (!isNode(node)) return;
  const st = node.__imageops_state ?? null;
  if (!st?.canvas || st.padOutInteractiveHooked) return;
  st.padOutInteractiveHooked = true;
  let moveRafPending = false;
  let initial: (PadOutPreviewGeometry & { scale: number }) | null = null;
  const fixedMode = () => widgetString(node, "canvas_mode", "legacy_padding") === "fixed";
  const hit = (g: PadOutPreviewGeometry | null, x: number, y: number) => {
    if (!fixedMode() || !g) return getPadOutInteractionMode(g, x, y);
    const sx = g.fitDrawWidth / g.outputWidth, sy = g.fitDrawHeight / g.outputHeight;
    const l = g.fitDx + g.padLeft * sx, t = g.fitDy + g.padTop * sy;
    const r = l + g.sourceWidth * sx, b = t + g.sourceHeight * sy;
    for (const [px, py, mode] of [[l,t,"nw"],[r,t,"ne"],[l,b,"sw"],[r,b,"se"]] as const) {
      if (Math.abs(x-px) <= 12 && Math.abs(y-py) <= 12) return mode;
    }
    return x >= l && x <= r && y >= t && y <= b ? "move" : null;
  };
  const canvas = st.canvas;
  const listenerOptions = st._abortController?.signal ? { signal: st._abortController.signal } : undefined;

  const worldPt = (event: PointerEvent) => getPreviewWorldPoint(st, event);

  canvas.addEventListener("pointerdown", (event: PointerEvent) => {
    const geometry = st.padOutGeometry;
    if (!geometry || event.button !== 0 || event.ctrlKey || event.metaKey) return;
    const point = worldPt(event);
    const mode = hit(geometry, point.x, point.y);
    if (!mode) return;
    event.preventDefault();
    canvas.focus();
    canvas.setPointerCapture?.(event.pointerId);
    initial = { ...geometry, scale: widgetNumber(node, "image_scale", 1) };
    st.padOutDrag = {
      pointerId: event.pointerId,
      mode,
      startCanvasX: point.x,
      startCanvasY: point.y,
      startPadLeft: geometry.padLeft,
      startPadTop: geometry.padTop,
      startPadRight: geometry.padRight,
      startPadBottom: geometry.padBottom,
    };
    canvas.style.cursor = getPadOutCursor(mode);
  }, listenerOptions);

  canvas.addEventListener("pointermove", (event: PointerEvent) => {
    const point = worldPt(event);
    const drag = st.padOutDrag;
    const geometry = st.padOutGeometry;
    if (!drag || drag.pointerId !== event.pointerId || !geometry) {
      canvas.style.cursor = getPadOutCursor(hit(geometry, point.x, point.y));
      return;
    }
    event.preventDefault();

    const deltaCanvasX = point.x - drag.startCanvasX;
    const deltaCanvasY = point.y - drag.startCanvasY;
    const deltaX = deltaCanvasX * geometry.outputWidth / Math.max(1, geometry.fitDrawWidth);
    const deltaY = deltaCanvasY * geometry.outputHeight / Math.max(1, geometry.fitDrawHeight);
    const targetRatio = getPadOutTargetRatio(node);
    const sourceWidth = geometry.sourceWidth;
    const sourceHeight = geometry.sourceHeight;
    const startOutWidth = sourceWidth + drag.startPadLeft + drag.startPadRight;
    const startOutHeight = sourceHeight + drag.startPadTop + drag.startPadBottom;
    const startX1 = -drag.startPadLeft;
    const startY1 = -drag.startPadTop;

    let left = drag.startPadLeft;
    let top = drag.startPadTop;
    let right = drag.startPadRight;
    let bottom = drag.startPadBottom;

    if (fixedMode() && initial) {
      const put = (name: string, value: number) => setWidgetValue(findWidget(node, name), Math.max(0, Math.min(1, value)), { notify: false });
      if (drag.mode === "move") {
        const gapX = initial.outputWidth - initial.sourceWidth;
        const gapY = initial.outputHeight - initial.sourceHeight;
        put("position_x", gapX > 0 ? (initial.padLeft + deltaX) / gapX : 0.5);
        put("position_y", gapY > 0 ? (initial.padTop + deltaY) / gapY : 0.5);
      } else {
        const west = drag.mode.includes("w"), north = drag.mode.includes("n");
        const dx = west ? -deltaX : deltaX, dy = north ? -deltaY : deltaY;
        const factor = 1 + (dx * initial.sourceWidth + dy * initial.sourceHeight) / (initial.sourceWidth ** 2 + initial.sourceHeight ** 2);
        const anchorX = west ? initial.padLeft + initial.sourceWidth : initial.padLeft;
        const anchorY = north ? initial.padTop + initial.sourceHeight : initial.padTop;
        const maxW = west ? anchorX : initial.outputWidth - anchorX;
        const maxH = north ? anchorY : initial.outputHeight - anchorY;
        const nextScale = Math.max(0.001, Math.min(1, initial.scale * factor, initial.scale * maxW / initial.sourceWidth, initial.scale * maxH / initial.sourceHeight));
        const width = Math.max(1, Math.round(initial.sourceWidth * nextScale / initial.scale));
        const height = Math.max(1, Math.round(initial.sourceHeight * nextScale / initial.scale));
        put("image_scale", nextScale);
        put("position_x", initial.outputWidth > width ? (west ? anchorX-width : anchorX) / (initial.outputWidth-width) : 0.5);
        put("position_y", initial.outputHeight > height ? (north ? anchorY-height : anchorY) / (initial.outputHeight-height) : 0.5);
      }
    } else if (drag.mode === "move") {
      setPadOutOutputRect(node, sourceWidth, sourceHeight, startX1 - deltaX, startY1 - deltaY, startOutWidth, startOutHeight, false);
    } else if (targetRatio != null) {
      dragLockedPadOutFrame(node, geometry, drag.mode, deltaX, deltaY, drag.startPadLeft, drag.startPadTop, drag.startPadRight, drag.startPadBottom, false);
    } else {
      if (drag.mode === "n" || drag.mode === "nw" || drag.mode === "ne") {
        top = Math.max(0, Math.round(drag.startPadTop - deltaY));
      }
      if (drag.mode === "s" || drag.mode === "sw" || drag.mode === "se") {
        bottom = Math.max(0, Math.round(drag.startPadBottom + deltaY));
      }
      if (drag.mode === "w" || drag.mode === "nw" || drag.mode === "sw") {
        left = Math.max(0, Math.round(drag.startPadLeft - deltaX));
      }
      if (drag.mode === "e" || drag.mode === "ne" || drag.mode === "se") {
        right = Math.max(0, Math.round(drag.startPadRight + deltaX));
      }
      setPadOutPadding(node, left, top, right, bottom, false);
    }

    if (!moveRafPending) {
      moveRafPending = true;
      requestAnimationFrame(() => {
        moveRafPending = false;
        holdPlayback(node);
        ctx.refreshPreviewOnly(node);
        ctx.refreshDependents(node);
      });
    }
    canvas.style.cursor = getPadOutCursor(drag.mode);
  }, listenerOptions);

  const releaseDrag = (event: PointerEvent) => {
    if (!st.padOutDrag || st.padOutDrag.pointerId !== event.pointerId) return;
    st.padOutDrag = null;
    canvas.releasePointerCapture?.(event.pointerId);
    const point = worldPt(event);
    canvas.style.cursor = getPadOutCursor(hit(st.padOutGeometry, point.x, point.y));
    const frame = getPadOutFrame(node, st.padOutGeometry);
    if (!fixedMode()) setPadOutPadding(node, frame.padLeft, frame.padTop, frame.padRight, frame.padBottom, true);
    ctx.refreshNode(node);
  };

  canvas.addEventListener("pointerup", releaseDrag, listenerOptions);
  canvas.addEventListener("pointercancel", releaseDrag, listenerOptions);
  canvas.addEventListener("pointerleave", () => {
    if (!st.padOutDrag) {
      canvas.style.cursor = "default";
    }
  }, listenerOptions);

  canvas.addEventListener("keydown", (event: KeyboardEvent) => {
    if (["INPUT", "SELECT", "TEXTAREA"].includes((event.target as HTMLElement | null)?.tagName ?? "")) return;
    if (!["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(event.key)) return;
    event.preventDefault();
    event.stopPropagation();
    if (fixedMode()) {
      const name = event.key === "ArrowLeft" || event.key === "ArrowRight" ? "position_x" : "position_y";
      const sign = event.key === "ArrowLeft" || event.key === "ArrowUp" ? -1 : 1;
      setWidgetValue(findWidget(node, name), Math.max(0, Math.min(1, widgetNumber(node, name, 0.5) + sign * (event.shiftKey ? 0.04 : 0.01))));
      ctx.refreshNode(node);
      return;
    }
    const frame = getPadOutFrame(node, st.padOutGeometry);
    const step = event.shiftKey ? 4 : 1;
    let x1 = frame.x1;
    let y1 = frame.y1;
    if (event.key === "ArrowUp") y1 -= step;
    if (event.key === "ArrowDown") y1 += step;
    if (event.key === "ArrowLeft") x1 -= step;
    if (event.key === "ArrowRight") x1 += step;
    setPadOutOutputRect(node, frame.sourceWidth, frame.sourceHeight, x1, y1, frame.outWidth, frame.outHeight);
    ctx.refreshNode(node);
  }, listenerOptions);
}
