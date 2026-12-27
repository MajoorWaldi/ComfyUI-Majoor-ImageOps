const PAD = 7;
const RULER = 15;
const HEIGHT = 50;
const STEPS = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000, 50000, 100000];

export const TRACK_TOP = RULER + 2;
export const TRACK_HEIGHT = HEIGHT - TRACK_TOP - 1;

export interface TimelineView {
  ctx: CanvasRenderingContext2D;
  /** Left edge of a frame. The frame after the last one is the right edge of the track. */
  x(frame: number): number;
}

export function createTimelineCanvas(): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.dataset.imageopsTimeline = "true";
  canvas.tabIndex = 0;
  canvas.style.cssText = `display:block;width:100%;height:${HEIGHT}px;margin-top:8px;border-radius:6px;outline-offset:1px;touch-action:none`;
  return canvas;
}

/** Pointer position in the canvas, whatever the zoom of the graph. */
export function timelinePoint(canvas: HTMLCanvasElement, event: MouseEvent): { x: number; y: number } {
  const rect = canvas.getBoundingClientRect();
  const scale = canvas.clientWidth / Math.max(1, rect.width);
  return { x: (event.clientX - rect.left) * scale, y: (event.clientY - rect.top) * scale };
}

export function timelineX(canvas: HTMLCanvasElement, count: number, frame: number): number {
  return PAD + frame / Math.max(1, count) * (canvas.clientWidth - 2 * PAD);
}

export function framesPerPixel(canvas: HTMLCanvasElement, count: number): number {
  return count / Math.max(1, canvas.clientWidth - 2 * PAD);
}

/** Position on the track in frames, with decimals. */
export function timelinePosition(canvas: HTMLCanvasElement, count: number, x: number): number {
  return (x - PAD) * framesPerPixel(canvas, count);
}

export function timelineFrameAt(canvas: HTMLCanvasElement, count: number, x: number): number {
  return Math.max(0, Math.min(count - 1, Math.floor(timelinePosition(canvas, count, x))));
}

/** Clear the canvas and draw the ruler and an empty track. Null while the node is off screen. */
export function beginTimeline(canvas: HTMLCanvasElement, count: number): TimelineView | null {
  const width = canvas.clientWidth;
  const ctx = canvas.getContext("2d");
  if (!width || !ctx) return null;
  const ratio = Math.max(1, window.devicePixelRatio || 1);
  if (canvas.width !== Math.round(width * ratio)) canvas.width = Math.round(width * ratio);
  if (canvas.height !== Math.round(HEIGHT * ratio)) canvas.height = Math.round(HEIGHT * ratio);
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  ctx.clearRect(0, 0, width, HEIGHT);
  ctx.font = "10px sans-serif";
  ctx.textBaseline = "middle";
  ctx.fillStyle = "rgba(0,0,0,0.35)";
  ctx.fillRect(PAD, TRACK_TOP, width - 2 * PAD, TRACK_HEIGHT);

  const x = (frame: number) => timelineX(canvas, count, frame);
  const spacing = (width - 2 * PAD) / Math.max(1, count);
  const step = STEPS.find((candidate) => candidate * spacing >= 44) ?? STEPS[STEPS.length - 1];
  for (let frame = 0; frame < count; frame += step) {
    ctx.fillStyle = "rgba(160,160,160,0.6)";
    ctx.fillRect(x(frame), RULER - 4, 1, 4);
    ctx.fillStyle = "rgba(160,160,160,0.95)";
    if (x(frame) + 26 < width) ctx.fillText(String(frame), x(frame) + 3, RULER / 2);
  }
  return { ctx, x };
}

export function drawPlayhead({ ctx, x }: TimelineView, frame: number): void {
  const center = (x(frame) + x(frame + 1)) / 2;
  ctx.fillStyle = "#facc15";
  ctx.fillRect(center - 0.75, RULER - 5, 1.5, HEIGHT - RULER + 5);
  ctx.beginPath();
  ctx.moveTo(center - 5, RULER - 9);
  ctx.lineTo(center + 5, RULER - 9);
  ctx.lineTo(center, RULER - 2);
  ctx.fill();
}

/** Listen to a drag from pointerdown to its end. `start` returns the move handler, or null to ignore the press. */
export function onTimelineDrag(canvas: HTMLCanvasElement, signal: AbortSignal | undefined, start: (point: { x: number; y: number }, event: PointerEvent) => ((point: { x: number; y: number }) => void) | null): void {
  let move: ((point: { x: number; y: number }) => void) | null = null;
  canvas.addEventListener("pointerdown", (event) => {
    if (event.button !== 0) return;
    // The default action is kept: ComfyUI saves an undo step on the mouse events that follow.
    event.stopPropagation();
    canvas.focus();
    move = start(timelinePoint(canvas, event), event);
    if (move) try { canvas.setPointerCapture(event.pointerId); } catch { /* the pointer is already gone */ }
  }, { signal });
  canvas.addEventListener("pointermove", (event) => move?.(timelinePoint(canvas, event)), { signal });
  for (const type of ["pointerup", "pointercancel"] as const) canvas.addEventListener(type, () => { move = null; }, { signal });
}

/** Run the action of a key without letting ComfyUI use it too. */
export function onTimelineKey(canvas: HTMLCanvasElement, signal: AbortSignal | undefined, actions: (event: KeyboardEvent) => Record<string, () => void>): void {
  canvas.addEventListener("keydown", (event) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const action = actions(event)[event.key.length === 1 ? event.key.toLowerCase() : event.key];
    if (!action) return;
    event.preventDefault();
    event.stopPropagation();
    action();
  }, { signal });
}
