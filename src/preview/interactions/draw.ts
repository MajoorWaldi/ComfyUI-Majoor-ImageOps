import type { ComfyNode, DrawInteractionContext } from "../../types.js";
import { canvasToDrawSourcePoint, syncDrawWidgets } from "../nodes/draw.js";
import { clampPreviewZoom, getPreviewPointer, screenToWorld } from "../shared/geometry.js";
import { ensureState } from "../shared/state.js";
import { mediaConnected } from "../shared/video-edit.js";
import { addControl, widgetNumber } from "../shared/widgets.js";

export function clearDrawing(node: ComfyNode, ctx: DrawInteractionContext): void {
  const st = ensureState(node);
  st.drawCanvas?.getContext("2d", { willReadFrequently: true })?.clearRect(0, 0, st.drawCanvas.width, st.drawCanvas.height);
  st.drawUndoStack = [];
  ctx.updateDrawOverlayWidget(node);
  ctx.refreshNode(node);
}

export function attachDrawControls(node: ComfyNode, ctx: DrawInteractionContext): void {
  addControl(node, { type: "button", name: "clear", label: "Clear strokes" }, () => clearDrawing(node, ctx));
}

/** Keep the painted canvas in step with the widgets that define it. */
export function onDrawWidgetChanged(node: ComfyNode, ctx: DrawInteractionContext, name: string): void {
  syncDrawWidgets(node, name);
  const st = ensureState(node);
  if (!st.drawCanvas) return;
  if ((name === "width" || name === "height") && !mediaConnected(node)) {
    ctx.ensureDrawCanvasSize(node, widgetNumber(node, "width", 1024), widgetNumber(node, "height", 1024), true);
  } else if (name === "overlay_format") {
    ctx.updateDrawOverlayWidget(node);
  }
}

export function attachInteractions(node: ComfyNode, ctx: DrawInteractionContext): void {
  const st = (node as any).__imageops_state as any;
  if (!st?.canvas || st.drawInteractiveHooked) return;
  st.drawInteractiveHooked = true;

  const canvas: HTMLCanvasElement = st.canvas;
  const listenerOptions = st._abortController?.signal ? { signal: st._abortController.signal } : undefined;

  // ── Viewport helpers ──────────────────────────────────────────────────────
  // Map a screen-space canvas position to world-space (pre-zoom/pan coords that
  // canvasToDrawSourcePoint expects).
  const worldPointer = (x: number, y: number): { x: number; y: number } => {
    const zoom = (st.previewZoom as number) ?? 1;
    const panX  = (st.previewPanX  as number) ?? 0;
    const panY  = (st.previewPanY  as number) ?? 0;
    if (zoom === 1 && panX === 0 && panY === 0) return { x, y };
    return screenToWorld(x, y, zoom, panX, panY, st.previewSize);
  };

  // Zoom-aware hit-test + source-pixel mapping.
  const canvasToSource = (x: number, y: number) => {
    const w = worldPointer(x, y);
    return canvasToDrawSourcePoint(st.drawGeometry, w.x, w.y);
  };

  // RAF handle to coalesce hover renders.
  let hoverRafPending = false;
  let panRafPending = false;

  const startPreviewPan = (event: PointerEvent): boolean => {
    const rect = canvas.getBoundingClientRect();
    if (rect.width < 1 || rect.height < 1) return false;
    const sx = st.previewSize / rect.width;
    const sy = st.previewSize / rect.height;
    st.previewPanDrag = {
      pointerId: event.pointerId,
      startCanvasX: (event.clientX - rect.left) * sx,
      startCanvasY: (event.clientY - rect.top) * sy,
      startPanX: (st.previewPanX as number) ?? 0,
      startPanY: (st.previewPanY as number) ?? 0,
    };
    try {
      canvas.setPointerCapture?.(event.pointerId);
    } catch {
      // Some environments may reject pointer capture for synthetic pointers.
    }
    canvas.style.cursor = "grabbing";
    return true;
  };

  const updatePreviewPan = (event: PointerEvent): boolean => {
    const drag = st.previewPanDrag;
    if (!drag || drag.pointerId !== event.pointerId) return false;
    const rect = canvas.getBoundingClientRect();
    if (rect.width < 1 || rect.height < 1) return true;
    const sx = st.previewSize / rect.width;
    const sy = st.previewSize / rect.height;
    const cx = (event.clientX - rect.left) * sx;
    const cy = (event.clientY - rect.top) * sy;
    st.previewPanX = drag.startPanX + (cx - drag.startCanvasX);
    st.previewPanY = drag.startPanY + (cy - drag.startCanvasY);
    ctx.markPreviewInteraction(node);
    if (!panRafPending) {
      panRafPending = true;
      requestAnimationFrame(() => {
        panRafPending = false;
        void ctx.renderDrawNode(node, 0);
      });
    }
    return true;
  };

  const releasePreviewPan = (event: PointerEvent): boolean => {
    if (!st.previewPanDrag || st.previewPanDrag.pointerId !== event.pointerId) return false;
    st.previewPanDrag = null;
    canvas.style.cursor = event.ctrlKey || event.metaKey ? "grab" : "";
    try {
      canvas.releasePointerCapture?.(event.pointerId);
    } catch {
      // Ignore missing capture state.
    }
    return true;
  };

  if (!st.drawGeometry || !st.drawCanvas) {
    void ctx.renderDrawNode(node, 0);
  }

  // ── Wheel: zoom (Ctrl+scroll) and brush size (scroll) ──
  // Use document capture phase to intercept before Node 2.0 graph container.
  const handleDrawWheel = (event: WheelEvent): void => {
    const target = event.target as Node | null;
    if (target !== canvas && !canvas.contains(target)) return;
    if (!st.drawGeometry) return;

    // ── Ctrl+scroll: zoom the preview viewport ──────────────────────────────
    if (event.ctrlKey || event.metaKey) {
      event.stopImmediatePropagation();
      event.preventDefault();
      const rect = canvas.getBoundingClientRect();
      if (rect.width < 1 || rect.height < 1) return;
      const sx = st.previewSize / rect.width;
      const sy = st.previewSize / rect.height;
      // Cursor position relative to canvas centre — zoom toward the cursor.
      const mx = (event.clientX - rect.left) * sx - st.previewSize  / 2;
      const my = (event.clientY - rect.top)  * sy - st.previewSize / 2;
      const factor   = event.deltaY < 0 ? 1.15 : 1 / 1.15;
      const prevZoom = (st.previewZoom as number) ?? 1;
      const newZoom  = clampPreviewZoom(prevZoom * factor);
      const ratio    = newZoom / Math.max(0.001, prevZoom);
      st.previewPanX  = mx - (mx - ((st.previewPanX  as number) ?? 0)) * ratio;
      st.previewPanY  = my - (my - ((st.previewPanY  as number) ?? 0)) * ratio;
      st.previewZoom  = newZoom;
      void ctx.renderDrawNode(node, 0);
      return;
    }

    // ── Regular scroll: adjust brush size ───────────────────────────────────
    const point = getPreviewPointer(st, event);
    const hover = canvasToSource(point.x, point.y);
    if (!hover.inside) return;
    event.stopImmediatePropagation();
    event.preventDefault();
    const current = widgetNumber(node, "brush_size", 10);
    const step = event.shiftKey ? 8 : 2;
    const direction = event.deltaY > 0 ? -step : step;
    ctx.setDrawBrushSize(node, current + direction);
    void ctx.renderDrawNode(node, 0);
  };
  const signal = st?._abortController?.signal;
  document.addEventListener("wheel", handleDrawWheel, { capture: true, passive: false, signal } as any);
  // Store cleanup ref so onRemoved can deregister the document-level listener.
  // Use idempotent removal so multiple onRemoved calls (or replays during reconfigure)
  // never leak duplicate listeners on the document.
  let _drawWheelRemoved = false;
  (st as any)._drawWheelCleanup = () => {
    if (_drawWheelRemoved) return;
    _drawWheelRemoved = true;
    try {
      document.removeEventListener("wheel", handleDrawWheel, { capture: true } as EventListenerOptions);
    } catch {}
  };

  canvas.addEventListener("keydown", (event: KeyboardEvent) => {
    if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== "z") return;
    event.preventDefault();
    const snapshot = ctx.popDrawUndoSnapshot(node);
    if (!snapshot) return;
    ctx.ensureDrawCanvasSize(node, snapshot.width, snapshot.height, false);
    ctx.restoreCanvas(st.drawCanvas, snapshot);
    ctx.updateDrawOverlayWidget(node);
    ctx.refreshNode(node);
  }, listenerOptions);

  // ── Double-click: reset zoom/pan ─────────────────────────────────────────
  canvas.addEventListener("dblclick", () => {
    if (((st.previewZoom as number) ?? 1) === 1 && ((st.previewPanX as number) ?? 0) === 0 && ((st.previewPanY as number) ?? 0) === 0) return;
    st.previewZoom = 1;
    st.previewPanX = 0;
    st.previewPanY = 0;
    void ctx.renderDrawNode(node, 0);
  }, listenerOptions);

  canvas.addEventListener("pointerdown", async (event: PointerEvent) => {
    if ((event.ctrlKey || event.metaKey) && event.button === 0) {
      event.preventDefault();
      event.stopPropagation();
      canvas.focus();
      startPreviewPan(event);
      return;
    }

    // If geometry is already available, validate inside synchronously so we can call
    // preventDefault and focus before any await (browsers require these in the same event tick).
    if (st.drawGeometry) {
      const point0 = getPreviewPointer(st, event);
      if (!canvasToSource(point0.x, point0.y).inside) return;
    }
    event.preventDefault();
    event.stopPropagation();
    canvas.focus();

    const ready = await ctx.ensureDrawInteractionReady(node);
    if (!ready || !st.drawGeometry) return;
    const point = getPreviewPointer(st, event);
    const mapped = canvasToSource(point.x, point.y);
    if (!mapped.inside) return;
    try {
      canvas.setPointerCapture?.(event.pointerId);
    } catch {
      // Some environments may reject pointer capture for synthetic or already-lost pointers.
    }
    if (!st.drawCanvas) {
      await ctx.renderDrawNode(node, 0);
    }
    const snapshot = ctx.cloneCanvas(st.drawCanvas);
    ctx.pushDrawUndoSnapshot(node, snapshot);
    st.drawStroke = {
      pointerId: event.pointerId,
      startX: mapped.x,
      startY: mapped.y,
      lastX: mapped.x,
      lastY: mapped.y,
      snapshot,
    };
    st.drawHover = { canvasX: point.x, canvasY: point.y, inside: true };
    ctx.paintDrawSegment(node, mapped.x, mapped.y, mapped.x, mapped.y, ctx.drawPointerDynamics(node, event));
    ctx.markPreviewInteraction(node);
    ctx.markCanvasDirty();
    void ctx.renderDrawNode(node, 0);
  }, listenerOptions);

  canvas.addEventListener("pointermove", (event: PointerEvent) => {
    if (updatePreviewPan(event)) {
      event.preventDefault();
      event.stopPropagation();
      return;
    }

    // Update cursor style when Ctrl is held (but not panning yet).
    canvas.style.cursor = (event.ctrlKey || event.metaKey) ? "grab" : "";

    const point = getPreviewPointer(st, event);
    if (st.drawGeometry) {
      const hoverMapped = canvasToSource(point.x, point.y);
      st.drawHover = { canvasX: point.x, canvasY: point.y, inside: hoverMapped.inside };
    } else {
      st.drawHover = null;
    }
    const drag = st.drawStroke;
    if (!drag || drag.pointerId !== event.pointerId) {
      // Hover only — coalesce to one render per animation frame.
      if (!hoverRafPending) {
        hoverRafPending = true;
        requestAnimationFrame(() => {
          hoverRafPending = false;
          void ctx.renderDrawNode(node, 0);
        });
      }
      return;
    }
    if (!st.drawGeometry) return;
    const mapped = canvasToSource(point.x, point.y);
    event.preventDefault();
    if (event.shiftKey) {
      ctx.restoreCanvas(st.drawCanvas, drag.snapshot);
      ctx.paintDrawSegment(node, drag.startX, drag.startY, mapped.x, mapped.y, ctx.drawPointerDynamics(node, event));
    } else {
      ctx.paintDrawSegment(node, drag.lastX, drag.lastY, mapped.x, mapped.y, ctx.drawPointerDynamics(node, event));
    }
    drag.lastX = mapped.x;
    drag.lastY = mapped.y;
    ctx.markPreviewInteraction(node);
    void ctx.renderDrawNode(node, 0);
  }, listenerOptions);

  const releaseStroke = (event: PointerEvent) => {
    if (!st.drawStroke || st.drawStroke.pointerId !== event.pointerId) return;
    st.drawStroke = null;
    try {
      canvas.releasePointerCapture?.(event.pointerId);
    } catch {
      // Ignore missing capture state.
    }
    ctx.updateDrawOverlayWidget(node);
    ctx.refreshNode(node);
  };

  canvas.addEventListener("pointerup", (event: PointerEvent) => {
    if (releasePreviewPan(event)) return;
    releaseStroke(event);
  }, listenerOptions);
  canvas.addEventListener("pointercancel", (event: PointerEvent) => {
    if (releasePreviewPan(event)) return;
    releaseStroke(event);
  }, listenerOptions);
  canvas.addEventListener("lostpointercapture", (event: PointerEvent) => {
    if (releasePreviewPan(event)) return;
    releaseStroke(event);
  }, listenerOptions);
  canvas.addEventListener("pointerleave", () => {
    if (!st.drawStroke && !st.previewPanDrag) {
      st.drawHover = null;
      canvas.style.cursor = "";
      void ctx.renderDrawNode(node, 0);
    }
  }, listenerOptions);

  canvas.addEventListener("pointerenter", () => {
    canvas.focus();
  }, listenerOptions);
}
