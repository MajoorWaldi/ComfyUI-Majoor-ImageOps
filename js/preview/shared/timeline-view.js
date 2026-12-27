const PAD = 7;
const RULER = 15;
const HEIGHT = 50;
const STEPS = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1e3, 2e3, 5e3, 1e4, 2e4, 5e4, 1e5];
const TRACK_TOP = RULER + 2;
const TRACK_HEIGHT = HEIGHT - TRACK_TOP - 1;
function createTimelineCanvas() {
  const canvas = document.createElement("canvas");
  canvas.dataset.imageopsTimeline = "true";
  canvas.tabIndex = 0;
  canvas.style.cssText = `display:block;width:100%;height:${HEIGHT}px;margin-top:8px;border-radius:6px;outline-offset:1px;touch-action:none`;
  return canvas;
}
function timelinePoint(canvas, event) {
  const rect = canvas.getBoundingClientRect();
  const scale = canvas.clientWidth / Math.max(1, rect.width);
  return { x: (event.clientX - rect.left) * scale, y: (event.clientY - rect.top) * scale };
}
function timelineX(canvas, count, frame) {
  return PAD + frame / Math.max(1, count) * (canvas.clientWidth - 2 * PAD);
}
function framesPerPixel(canvas, count) {
  return count / Math.max(1, canvas.clientWidth - 2 * PAD);
}
function timelinePosition(canvas, count, x) {
  return (x - PAD) * framesPerPixel(canvas, count);
}
function timelineFrameAt(canvas, count, x) {
  return Math.max(0, Math.min(count - 1, Math.floor(timelinePosition(canvas, count, x))));
}
function beginTimeline(canvas, count) {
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
  const x = (frame) => timelineX(canvas, count, frame);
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
function drawPlayhead({ ctx, x }, frame) {
  const center = (x(frame) + x(frame + 1)) / 2;
  ctx.fillStyle = "#facc15";
  ctx.fillRect(center - 0.75, RULER - 5, 1.5, HEIGHT - RULER + 5);
  ctx.beginPath();
  ctx.moveTo(center - 5, RULER - 9);
  ctx.lineTo(center + 5, RULER - 9);
  ctx.lineTo(center, RULER - 2);
  ctx.fill();
}
function onTimelineDrag(canvas, signal, start) {
  let move = null;
  canvas.addEventListener("pointerdown", (event) => {
    if (event.button !== 0) return;
    event.stopPropagation();
    canvas.focus();
    move = start(timelinePoint(canvas, event), event);
    if (move) try {
      canvas.setPointerCapture(event.pointerId);
    } catch {
    }
  }, { signal });
  canvas.addEventListener("pointermove", (event) => move?.(timelinePoint(canvas, event)), { signal });
  for (const type of ["pointerup", "pointercancel"]) canvas.addEventListener(type, () => {
    move = null;
  }, { signal });
}
function onTimelineKey(canvas, signal, actions) {
  canvas.addEventListener("keydown", (event) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const action = actions(event)[event.key.length === 1 ? event.key.toLowerCase() : event.key];
    if (!action) return;
    event.preventDefault();
    event.stopPropagation();
    action();
  }, { signal });
}
export {
  TRACK_HEIGHT,
  TRACK_TOP,
  beginTimeline,
  createTimelineCanvas,
  drawPlayhead,
  framesPerPixel,
  onTimelineDrag,
  onTimelineKey,
  timelineFrameAt,
  timelinePoint,
  timelinePosition,
  timelineX
};
