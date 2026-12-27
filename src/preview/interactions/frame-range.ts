import type { ComfyNode, NodeInteractionContext } from "../../types.js";
import { clampFrame } from "../core/timeline.js";
import { frameRangePlan, isNode, isStill, readSettings, sourceTiming, syncFrameRangeWidgets } from "../nodes/frame-range.js";
import { holdPlayback } from "../shared/playback.js";
import { ensureState } from "../shared/state.js";
import { seekTimeline, setTimelinePlaying, timelineClock, timelineFrame } from "../shared/timeline-clock.js";
import { beginTimeline, drawPlayhead, framesPerPixel, onTimelineDrag, onTimelineKey, timelineFrameAt, timelinePoint, timelinePosition, timelineX, TRACK_HEIGHT, TRACK_TOP } from "../shared/timeline-view.js";
import { addControl, findWidget, setControl, setWidgetValue, widgetString } from "../shared/widgets.js";

const HANDLE = 8;

/** Source frame shown now. */
function currentFrame(node: ComfyNode): number {
  return frameRangePlan(node)?.indices[timelineFrame(node)] ?? 0;
}

function setTrim(node: ComfyNode, name: "trim_start" | "trim_end", frame: number): void {
  const { count } = sourceTiming(node);
  // The last frame is written -1, so the range still reaches the end of a longer clip.
  setWidgetValue(findWidget(node, name), name === "trim_end" && frame >= count - 1 ? -1 : Math.max(0, frame));
}

/** Stop on the output frame that shows a source frame, or the closest one. */
function showSourceFrame(node: ComfyNode, frame: number): void {
  const indices = frameRangePlan(node)?.indices ?? [];
  let best = 0;
  indices.forEach((source, i) => { if (Math.abs(source - frame) < Math.abs(indices[best] - frame)) best = i; });
  seekTimeline(node, best);
}

function range(node: ComfyNode, count: number): { first: number; last: number } {
  const settings = readSettings(node, sourceTiming(node));
  return { first: clampFrame(settings.trim_start ?? 0, count), last: clampFrame(settings.trim_end ?? -1, count) };
}

export function syncFrameRangePanel(node: ComfyNode): void {
  syncFrameRangeWidgets(node);
  setControl(node, "play", timelineClock(node).playing);
  drawTimeline(node);
}

/** Redraw the timeline, after each preview frame. */
export function drawTimeline(node: ComfyNode): void {
  const canvas = node.__imageops_state?.timelineCanvas;
  const plan = frameRangePlan(node);
  const count = plan?.source.count ?? 0;
  const view = canvas && beginTimeline(canvas, count);
  if (!view || !plan) return;
  const { ctx, x } = view;
  if (widgetString(node, "select", "range") === "range") {
    const { first, last } = range(node, count);
    ctx.fillStyle = "rgba(59,130,246,0.45)";
    ctx.fillRect(x(first), TRACK_TOP, Math.max(1, x(last + 1) - x(first)), TRACK_HEIGHT);
    ctx.fillStyle = "#93c5fd";
    ctx.fillRect(x(first) - 1, TRACK_TOP, 4, TRACK_HEIGHT);
    ctx.fillRect(x(last + 1) - 3, TRACK_TOP, 4, TRACK_HEIGHT);
  }
  const used = new Set(plan.indices);
  // Marks for the frames kept, once some of them are skipped.
  if (used.size < count) {
    ctx.fillStyle = "rgba(191,219,254,0.85)";
    for (const frame of used) ctx.fillRect(x(frame), TRACK_TOP + TRACK_HEIGHT - 7, Math.max(1, x(frame + 1) - x(frame) - 1), 7);
  }
  if (plan.indices.length) drawPlayhead(view, currentFrame(node));
}

export function attachInteractions(node: ComfyNode, ctx: NodeInteractionContext): void {
  if (!isNode(node)) return;
  const st = ensureState(node);
  addControl(node, { type: "button", name: "start_here", label: "Start at the current frame", before: "step" }, () => setTrim(node, "trim_start", currentFrame(node)));
  addControl(node, { type: "button", name: "end_here", label: "End at the current frame", before: "step" }, () => setTrim(node, "trim_end", currentFrame(node)));

  const canvas = st.timelineCanvas;
  if (!canvas || st.timelineHooked) return;
  st.timelineHooked = true;
  const signal = st._abortController?.signal;
  const refresh = () => {
    syncFrameRangePanel(node);
    ctx.refreshNode(node);
  };
  const handleAt = (x: number, y: number): "trim_start" | "trim_end" | null => {
    const { count } = sourceTiming(node);
    if (y < TRACK_TOP || widgetString(node, "select", "range") !== "range") return null;
    const { first, last } = range(node, count);
    const start = Math.abs(x - timelineX(canvas, count, first));
    const end = Math.abs(x - timelineX(canvas, count, last + 1));
    if (Math.min(start, end) > HANDLE) return null;
    return start < end ? "trim_start" : "trim_end";
  };

  onTimelineDrag(canvas, signal, (point, event) => {
    const { count } = sourceTiming(node);
    if (count <= 0) return null;
    const select = widgetString(node, "select", "range");
    const { first, last } = range(node, count);
    const handle = handleAt(point.x, point.y);
    let move: (at: { x: number }) => void;
    if (handle) {
      holdPlayback(node);
      move = ({ x }) => {
        const frame = Math.round(timelinePosition(canvas, count, x));
        const edge = handle === "trim_start" ? Math.max(0, Math.min(last, frame)) : Math.max(first, Math.min(count - 1, frame - 1));
        setTrim(node, handle, edge);
        showSourceFrame(node, edge);
        refresh();
      };
      return move;
    }
    if (event.altKey && select === "range") {
      holdPlayback(node);
      move = ({ x }) => {
        const shift = Math.max(-first, Math.min(count - 1 - last, Math.round((x - point.x) * framesPerPixel(canvas, count))));
        setTrim(node, "trim_start", first + shift);
        setTrim(node, "trim_end", last + shift);
        showSourceFrame(node, first + shift);
        refresh();
      };
      return move;
    }
    move = ({ x }) => {
      const frame = timelineFrameAt(canvas, count, x);
      if (select === "single_frame") setWidgetValue(findWidget(node, "single_frame"), frame);
      showSourceFrame(node, frame);
      refresh();
    };
    move(point);
    return move;
  });
  canvas.addEventListener("pointermove", (event) => {
    if (event.buttons) return;
    const { x, y } = timelinePoint(canvas, event);
    canvas.style.cursor = handleAt(x, y) ? "ew-resize" : "pointer";
  }, { signal });

  onTimelineKey(canvas, signal, (event) => {
    const step = (frames: number) => () => {
      if (isStill(node)) setWidgetValue(findWidget(node, "single_frame"), Math.max(0, currentFrame(node) + frames));
      else seekTimeline(node, timelineFrame(node) + frames);
      refresh();
    };
    const trim = (name: "trim_start" | "trim_end") => () => {
      const frame = currentFrame(node);
      setTrim(node, name, frame);
      showSourceFrame(node, frame);
      refresh();
    };
    const pace = event.shiftKey ? 10 : 1;
    return {
      ArrowLeft: step(-pace),
      ArrowRight: step(pace),
      Home: () => { seekTimeline(node, 0); refresh(); },
      End: () => { seekTimeline(node, Infinity); refresh(); },
      " ": () => { setTimelinePlaying(node, !timelineClock(node).playing); refresh(); },
      ...(widgetString(node, "select", "range") === "range" ? { i: trim("trim_start"), o: trim("trim_end") } : {}),
    };
  });
}
