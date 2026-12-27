import type { ComfyNode, RotoDraft, RotoEditState, RotoPreviewGeometry } from "../../types.js";
import { resolveImageOpsClassName } from "../shared/classes.js";
import { evalShape, isAnimated, keyIndexAt, parseDoc, type RotoDoc, type RotoPoint, type RotoShape } from "../shared/roto-shapes.js";
import { mediaConnected } from "../shared/video-edit.js";
import { setControl, setControlLabel, showWidgets, widgetNumber, widgetString } from "../shared/widgets.js";

export const NODE_CLASS = "ImageOpsRoto";

/** Shortcuts on the canvas: V, B, E, R, F. */
export const TOOLS: Record<string, string> = { v: "select", b: "bezier", e: "ellipse", r: "rect", f: "free" };

const OP_COLORS: Record<string, string> = {
  add: "98, 224, 255",
  subtract: "255, 168, 76",
  intersect: "190, 140, 255",
};

export function isNode(node: ComfyNode): boolean {
  return resolveImageOpsClassName(node?.comfyClass) === NODE_CLASS;
}

export function getRotoState(node: ComfyNode): RotoEditState {
  const st = node.__imageops_state!;
  st.roto ??= { tool: "select", shapeId: null, pointIndex: null, drag: null, draft: null, hold: null, undo: [], redo: [] };
  return st.roto;
}

// Keyframes are looked up at preview frame index + frame_offset, matching the backend batch index.
export function getRotoKeyFrame(node: ComfyNode): number {
  const st = node?.__imageops_state;
  const index = st?.roto?.hold ?? (Number.isFinite(st?.previewFrameIndex) ? st!.previewFrameIndex! : 0);
  return index + Math.round(widgetNumber(node, "frame_offset", 0));
}

export function getRotoSourceSize(node: ComfyNode, fallbackWidth: number, fallbackHeight: number): { width: number; height: number } {
  const st = node?.__imageops_state;
  const width = Number(st?.previewSourceWidth) || 0;
  const height = Number(st?.previewSourceHeight) || 0;
  return width > 0 && height > 0 ? { width, height } : { width: fallbackWidth, height: fallbackHeight };
}

export function getRotoInfoText(node: ComfyNode, width: number, height: number): string {
  const count = parseDoc(widgetString(node, "shapes", "")).shapes.length;
  const hold = node?.__imageops_state?.roto?.hold;
  return `Roto (${count} shape${count === 1 ? "" : "s"}, ${width}x${height}${hold != null ? `, frame ${hold}` : ""})`;
}

export function rotoToCanvas(geometry: RotoPreviewGeometry, x: number, y: number): { x: number; y: number } {
  return { x: geometry.fitDx + x * geometry.fitDrawWidth, y: geometry.fitDy + y * geometry.fitDrawHeight };
}

export function rotoFromCanvas(geometry: RotoPreviewGeometry, x: number, y: number): number[] {
  return [(x - geometry.fitDx) / Math.max(1, geometry.fitDrawWidth), (y - geometry.fitDy) / Math.max(1, geometry.fitDrawHeight)];
}

export function getSelectedShape(node: ComfyNode, doc: RotoDoc): RotoShape | null {
  const rs = getRotoState(node);
  return doc.shapes.find((s) => s.id === rs.shapeId) ?? null;
}

function tracePath(ctx: CanvasRenderingContext2D, geometry: RotoPreviewGeometry, pts: RotoPoint[], closed: boolean): void {
  const n = pts.length;
  const at = (x: number, y: number) => rotoToCanvas(geometry, x, y);
  const start = at(pts[0][0], pts[0][1]);
  ctx.beginPath();
  ctx.moveTo(start.x, start.y);
  for (let i = 0; i < (closed ? n : n - 1); i++) {
    const a = pts[i];
    const b = pts[(i + 1) % n];
    const c1 = at(a[0] + a[4], a[1] + a[5]);
    const c2 = at(b[0] + b[2], b[1] + b[3]);
    const end = at(b[0], b[1]);
    ctx.bezierCurveTo(c1.x, c1.y, c2.x, c2.y, end.x, end.y);
  }
  if (closed) ctx.closePath();
}

function drawPoint(ctx: CanvasRenderingContext2D, geometry: RotoPreviewGeometry, pt: RotoPoint, unit: number, mode: "normal" | "selected" | "first"): void {
  const p = rotoToCanvas(geometry, pt[0], pt[1]);
  const half = 4.5 * unit;
  ctx.fillStyle = mode === "selected" ? "rgba(255, 214, 80, 1)" : mode === "first" ? "rgba(120, 255, 160, 1)" : "rgba(255,255,255,0.95)";
  ctx.strokeStyle = "rgba(10, 18, 24, 0.95)";
  ctx.lineWidth = 1.25 * unit;
  ctx.fillRect(p.x - half, p.y - half, half * 2, half * 2);
  ctx.strokeRect(p.x - half, p.y - half, half * 2, half * 2);
}

function drawDraft(ctx: CanvasRenderingContext2D, geometry: RotoPreviewGeometry, draft: RotoDraft | null, unit: number): void {
  if (!draft) return;
  ctx.save();
  ctx.strokeStyle = "rgba(255, 230, 120, 0.95)";
  ctx.lineWidth = 1.5 * unit;
  ctx.setLineDash([5 * unit, 4 * unit]);
  if (draft.kind === "bezier" && draft.pts && draft.pts.length) {
    tracePath(ctx, geometry, draft.pts, false);
    ctx.stroke();
    if (draft.cursor) {
      const last = draft.pts[draft.pts.length - 1];
      const a = rotoToCanvas(geometry, last[0] + last[4], last[1] + last[5]);
      const c = rotoToCanvas(geometry, draft.cursor[0], draft.cursor[1]);
      const p = rotoToCanvas(geometry, last[0], last[1]);
      ctx.beginPath();
      ctx.moveTo(p.x, p.y);
      ctx.bezierCurveTo(a.x, a.y, c.x, c.y, c.x, c.y);
      ctx.stroke();
    }
    ctx.setLineDash([]);
    draft.pts.forEach((pt, i) => drawPoint(ctx, geometry, pt, unit, i === 0 ? "first" : "normal"));
  } else if (draft.kind === "free" && draft.stroke && draft.stroke.length > 1) {
    ctx.beginPath();
    draft.stroke.forEach(([x, y], i) => {
      const p = rotoToCanvas(geometry, x, y);
      if (i === 0) ctx.moveTo(p.x, p.y);
      else ctx.lineTo(p.x, p.y);
    });
    ctx.stroke();
  } else if ((draft.kind === "ellipse" || draft.kind === "rect") && draft.pts) {
    tracePath(ctx, geometry, draft.pts, true);
    ctx.stroke();
  }
  ctx.restore();
}

export function drawRotoBounds(
  node: ComfyNode,
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  sourceWidth: number,
  sourceHeight: number,
  fit: { dx: number; dy: number; drawWidth: number; drawHeight: number },
): RotoPreviewGeometry | null {
  if (!isNode(node)) return null;
  const geometry: RotoPreviewGeometry = { sourceWidth, sourceHeight, fitDx: fit.dx, fitDy: fit.dy, fitDrawWidth: fit.drawWidth, fitDrawHeight: fit.drawHeight };
  const st = node.__imageops_state;
  const rs = getRotoState(node);
  const doc = parseDoc(widgetString(node, "shapes", ""));
  const frame = getRotoKeyFrame(node);
  const unit = 1 / Math.max(0.35, st?.previewZoom ?? 1);
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, width, height);
  ctx.clip();
  for (const shape of doc.shapes) {
    const pts = evalShape(shape, frame);
    if (pts.length < 2) continue;
    const selected = shape.id === rs.shapeId;
    const color = OP_COLORS[shape.op] ?? OP_COLORS.add;
    tracePath(ctx, geometry, pts, shape.closed);
    ctx.lineWidth = (selected ? 2 : 1.25) * unit;
    ctx.strokeStyle = `rgba(${color}, ${shape.visible ? selected ? 1 : 0.7 : 0.25})`;
    ctx.stroke();
    if (!selected) continue;
    ctx.lineWidth = 1 * unit;
    for (const pt of pts) {
      const p = rotoToCanvas(geometry, pt[0], pt[1]);
      for (const [dx, dy] of [[pt[2], pt[3]], [pt[4], pt[5]]]) {
        if (dx === 0 && dy === 0) continue;
        const h = rotoToCanvas(geometry, pt[0] + dx, pt[1] + dy);
        ctx.strokeStyle = "rgba(255, 255, 255, 0.45)";
        ctx.beginPath();
        ctx.moveTo(p.x, p.y);
        ctx.lineTo(h.x, h.y);
        ctx.stroke();
        ctx.fillStyle = `rgba(${color}, 1)`;
        ctx.beginPath();
        ctx.arc(h.x, h.y, 3.5 * unit, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    pts.forEach((pt, i) => drawPoint(ctx, geometry, pt, unit, i === rs.pointIndex ? "selected" : "normal"));
  }
  drawDraft(ctx, geometry, rs.draft, unit);
  ctx.restore();
  return geometry;
}

/** Shapes can share a name, so the list numbers them in drawing order. */
export function rotoShapeLabel(doc: RotoDoc, shape: RotoShape): string {
  return `${doc.shapes.indexOf(shape) + 1}. ${shape.name || shape.id}`;
}

/** Show the selected shape in the native widgets, and hide the actions that have nothing to act on. */
export function syncRotoControls(node: ComfyNode, frameCountHint = 0): void {
  const st = node?.__imageops_state;
  if (!st) return;
  const rs = getRotoState(node);
  const doc = parseDoc(widgetString(node, "shapes", ""));
  if (rs.shapeId && !doc.shapes.some((s) => s.id === rs.shapeId)) {
    rs.shapeId = null;
    rs.pointIndex = null;
  }
  const shape = getSelectedShape(node, doc);
  const position = shape ? doc.shapes.indexOf(shape) : -1;
  const onKey = !!shape && keyIndexAt(shape, getRotoKeyFrame(node)) >= 0;
  const freeCanvas = !mediaConnected(node);
  showWidgets(node, {
    shapes: false,
    width: freeCanvas,
    height: freeCanvas,
    shape: doc.shapes.length > 0,
    shape_operation: !!shape,
    shape_visible: !!shape,
    shape_feather: !!shape,
    shape_opacity: !!shape,
    shape_up: !!shape && position < doc.shapes.length - 1,
    shape_down: position > 0,
    delete_shape: !!shape,
    set_key: !!shape && !onKey,
    delete_key: !!shape && onKey && shape.keys.length > 1,
    previous_key: !!shape && isAnimated(shape),
    next_key: !!shape && isAnimated(shape),
    smooth_point: !!shape && rs.pointIndex != null,
    corner_point: !!shape && rs.pointIndex != null,
    undo: rs.undo.length > 0,
    redo: rs.redo.length > 0,
  });
  setControl(node, "tool", rs.tool);
  setControl(node, "shape", shape ? rotoShapeLabel(doc, shape) : "none", { values: ["none", ...doc.shapes.map((entry) => rotoShapeLabel(doc, entry))] });
  if (shape) {
    setControl(node, "shape_operation", shape.op);
    setControl(node, "shape_visible", shape.visible);
    setControl(node, "shape_feather", shape.feather);
    setControl(node, "shape_opacity", shape.opacity);
    setControlLabel(node, "set_key", isAnimated(shape) ? `Set key (${shape.keys.length} keys)` : "Set key");
  }
  const frame = rs.hold ?? (Number.isFinite(st.previewFrameIndex) ? st.previewFrameIndex! : 0);
  const lastKey = shape ? shape.keys[shape.keys.length - 1].f : 0;
  const count = Math.max(frameCountHint, Number(st.previewFrameCount) || 0, 1);
  setControl(node, "hold_frame", rs.hold != null);
  setControl(node, "frame", frame, { max: Math.max(count - 1, lastKey, frame, 1) });
}
