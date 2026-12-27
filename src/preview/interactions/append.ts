import type { ComfyNode, NodeInteractionContext } from "../../types.js";
import { clampFrame } from "../core/timeline.js";
import { clipAt, clipFrame, followLinks, isNode, readSequence, selectedClip, slotLabel, syncAppendWidgets, writeEdit, type EditClip, type Sequence, type SequenceClip } from "../nodes/append.js";
import { holdPlayback } from "../shared/playback.js";
import { ensureState } from "../shared/state.js";
import { seekTimeline, setTimelinePlaying, timelineClock, timelineFrame } from "../shared/timeline-clock.js";
import { beginTimeline, drawPlayhead, framesPerPixel, onTimelineDrag, onTimelineKey, timelineFrameAt, timelinePoint, timelinePosition, TRACK_HEIGHT, TRACK_TOP } from "../shared/timeline-view.js";
import { addControl, setControl } from "../shared/widgets.js";

const EDGE = 7;
const COLORS = ["#3b82f6", "#10b981", "#f59e0b", "#ec4899", "#8b5cf6", "#06b6d4", "#ef4444", "#84cc16"];

function toEdit({ slot, in: first, out, gain }: SequenceClip): EditClip {
  return { slot, in: first, out, ...(gain == null ? {} : { gain }) };
}

/** The last frame is written -1, so a clip kept to its end follows a longer source. */
function lastFrame(clip: SequenceClip, frame: number): number {
  return frame >= clip.source.count - 1 ? -1 : frame;
}

function clipName(sequence: Sequence, index: number): string {
  return `${index + 1}: image_${slotLabel(sequence.clips[index].slot)}`;
}

/** Change the edit. The callback returns the clip to select. */
function editClips(node: ComfyNode, change: (clips: EditClip[], index: number, sequence: Sequence) => number | void): void {
  const sequence = readSequence(node);
  if (!sequence.clips.length) return;
  const clips = sequence.clips.map(toEdit);
  const index = selectedClip(node, sequence);
  ensureState(node).selectedClip = change(clips, index, sequence) ?? index;
  writeEdit(node, clips);
}

function moveClip(clips: EditClip[], from: number, to: number): number {
  const target = Math.max(0, Math.min(clips.length - 1, to));
  clips.splice(target, 0, ...clips.splice(from, 1));
  return target;
}

function splitClip(node: ComfyNode): void {
  const frame = timelineFrame(node);
  editClips(node, (clips, _selected, sequence) => {
    const index = clipAt(sequence, frame);
    const clip = sequence.clips[index];
    const cut = clipFrame(clip, frame, sequence.fps);
    if (cut <= clip.first) return index;
    clips.splice(index, 1, { ...clips[index], out: cut - 1 }, { ...clips[index], in: cut });
    return index + 1;
  });
}

export function syncAppendPanel(node: ComfyNode): void {
  followLinks(node);
  syncAppendWidgets(node);
  setControl(node, "play", timelineClock(node).playing);
  const sequence = readSequence(node);
  if (sequence.clips.length) {
    const index = selectedClip(node, sequence);
    const clip = sequence.clips[index];
    const max = clip.source.count - 1;
    setControl(node, "clip", clipName(sequence, index), { values: sequence.clips.map((_, i) => clipName(sequence, i)) });
    setControl(node, "clip_position", index + 1, { min: 1, max: sequence.clips.length });
    setControl(node, "clip_in", clip.first, { min: 0, max });
    setControl(node, "clip_out", clip.last, { min: 0, max });
    setControl(node, "clip_gain", clip.gain ?? 1);
  }
  drawTimeline(node);
}

/** Redraw the timeline, after each preview frame. */
export function drawTimeline(node: ComfyNode): void {
  const canvas = node.__imageops_state?.timelineCanvas;
  const sequence = readSequence(node);
  const view = canvas && beginTimeline(canvas, sequence.total);
  if (!view || !sequence.clips.length) return;
  const { ctx, x } = view;
  const selected = selectedClip(node, sequence);
  sequence.clips.forEach((clip, i) => {
    const left = x(clip.start);
    const width = Math.max(2, x(clip.start + clip.length) - left - 1);
    ctx.globalAlpha = i === selected ? 0.95 : 0.6;
    ctx.fillStyle = COLORS[(Number(slotLabel(clip.slot)) - 1) % COLORS.length];
    ctx.fillRect(left, TRACK_TOP, width, TRACK_HEIGHT);
    ctx.globalAlpha = 1;
    if (i === selected) {
      ctx.strokeStyle = "#fff";
      ctx.lineWidth = 1.5;
      ctx.strokeRect(left + 0.75, TRACK_TOP + 0.75, width - 1.5, TRACK_HEIGHT - 1.5);
    }
    if (width > 16) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(left, TRACK_TOP, width - 3, TRACK_HEIGHT);
      ctx.clip();
      ctx.fillStyle = "#fff";
      ctx.fillText(slotLabel(clip.slot), left + 6, TRACK_TOP + 10);
      if (width > 60) ctx.fillText(`${clip.first}-${clip.last}`, left + 6, TRACK_TOP + 22);
      ctx.restore();
    }
  });
  if (sequence.transition !== "cut") sequence.overlaps.forEach((overlap, i) => {
    if (!overlap) return;
    const after = sequence.clips[i + 1].start;
    const from = sequence.transition === "crossfade" ? after : after - overlap;
    ctx.fillStyle = "rgba(255,255,255,0.35)";
    ctx.beginPath();
    ctx.moveTo(x(from), TRACK_TOP + TRACK_HEIGHT);
    ctx.lineTo(x((from + after + overlap) / 2), TRACK_TOP);
    ctx.lineTo(x(after + overlap), TRACK_TOP + TRACK_HEIGHT);
    ctx.fill();
  });
  drawPlayhead(view, timelineFrame(node));
}

export function attachInteractions(node: ComfyNode, ctx: NodeInteractionContext): void {
  if (!isNode(node)) return;
  const st = ensureState(node);
  const refresh = () => {
    syncAppendPanel(node);
    ctx.refreshNode(node);
  };
  const edit = (change: Parameters<typeof editClips>[1]) => {
    editClips(node, change);
    refresh();
  };
  /** Stop on the first or last frame of the selected clip, the one being trimmed. */
  const showEdge = (edge: "in" | "out") => {
    const sequence = readSequence(node);
    const clip = sequence.clips[selectedClip(node, sequence)];
    if (clip) seekTimeline(node, edge === "in" ? clip.start : clip.start + clip.length - 1);
  };
  const setEdge = (edge: "in" | "out", value: number) => {
    editClips(node, (clips, index, { clips: laid }) => {
      const clip = laid[index];
      if (edge === "in") clips[index].in = Math.max(0, Math.min(clip.last, Math.round(value)));
      else clips[index].out = lastFrame(clip, Math.max(clip.first, clampFrame(Math.max(0, Math.round(value)), clip.source.count)));
    });
    showEdge(edge);
    refresh();
  };
  const duplicate = () => edit((clips, index) => {
    clips.splice(index + 1, 0, { ...clips[index] });
    return index + 1;
  });
  const remove = () => edit((clips, index) => {
    // An empty list means every connected clip: the last one stays.
    if (clips.length > 1) clips.splice(index, 1);
    return Math.min(index, clips.length - 1);
  });
  const split = () => { splitClip(node); refresh(); };
  const togglePlay = (playing: boolean) => { setTimelinePlaying(node, playing); refresh(); };

  const before = "size";
  addControl(node, { type: "combo", name: "clip", value: "", options: { values: [] }, before }, (name) => {
    st.selectedClip = parseInt(name, 10) - 1;
    showEdge("in");
    refresh();
  });
  addControl(node, { type: "number", name: "clip_position", label: "position", value: 1, options: { min: 1, max: 1, step: 10, step2: 1, precision: 0 }, before }, (position) => edit((clips, index) => moveClip(clips, index, Math.round(position) - 1)));
  addControl(node, { type: "number", name: "clip_in", label: "first frame", value: 0, options: { min: 0, max: 0, step: 10, step2: 1, precision: 0 }, before }, (frame) => setEdge("in", frame));
  addControl(node, { type: "number", name: "clip_out", label: "last frame", value: 0, options: { min: 0, max: 0, step: 10, step2: 1, precision: 0 }, before }, (frame) => setEdge("out", frame));
  addControl(node, { type: "number", name: "clip_gain", label: "clip volume", value: 1, options: { min: 0, max: 4, step: 0.5, step2: 0.05, precision: 2 }, before }, (gain) => edit((clips, index) => { clips[index].gain = Number(gain); }));
  addControl(node, { type: "button", name: "split_clip", label: "Split at the current frame", before }, split);
  addControl(node, { type: "button", name: "duplicate_clip", label: "Duplicate clip", before }, duplicate);
  addControl(node, { type: "button", name: "delete_clip", label: "Delete clip", before }, remove);

  const canvas = st.timelineCanvas;
  if (!canvas || st.timelineHooked) return;
  st.timelineHooked = true;
  const signal = st._abortController?.signal;
  const hit = (sequence: Sequence, x: number, y: number): { index: number; edge: "in" | "out" | null } | null => {
    if (y < TRACK_TOP || !sequence.total) return null;
    const scale = framesPerPixel(canvas, sequence.total);
    const index = clipAt(sequence, timelineFrameAt(canvas, sequence.total, x));
    const clip = sequence.clips[index];
    const position = timelinePosition(canvas, sequence.total, x);
    const reach = Math.min(EDGE * scale, clip.length / 3);
    const edge = position - clip.start < reach ? "in" : clip.start + clip.length - position < reach ? "out" : null;
    return { index, edge };
  };

  onTimelineDrag(canvas, signal, (point, event) => {
    const sequence = readSequence(node);
    if (!sequence.total) return null;
    const scale = framesPerPixel(canvas, sequence.total);
    const scrub = ({ x }: { x: number }) => {
      seekTimeline(node, timelineFrameAt(canvas, sequence.total, x));
      refresh();
    };
    const target = hit(sequence, point.x, point.y);
    if (!target) {
      scrub(point);
      return scrub;
    }
    st.selectedClip = target.index;
    const clip = sequence.clips[target.index];
    const sourceFrames = (x: number) => Math.round((x - point.x) * scale * clip.source.fps / sequence.fps);
    if (target.edge) {
      const edge = target.edge;
      holdPlayback(node);
      showEdge(edge);
      refresh();
      return ({ x }) => setEdge(edge, (edge === "in" ? clip.first : clip.last) + sourceFrames(x));
    }
    if (event.altKey) holdPlayback(node);
    scrub(point);
    if (event.altKey) return ({ x }) => {
      const shift = Math.max(-clip.first, Math.min(clip.source.count - 1 - clip.last, -sourceFrames(x)));
      editClips(node, (clips, index) => {
        clips[index].in = clip.first + shift;
        clips[index].out = lastFrame(clip, clip.last + shift);
      });
      showEdge("in");
      refresh();
    };
    return ({ x }) => {
      if (Math.abs(x - point.x) < 5) return;
      const now = readSequence(node);
      const over = clipAt(now, timelineFrameAt(canvas, now.total, x));
      const index = selectedClip(node, now);
      if (over === index) return;
      // Swap only past the middle of the neighbour, so clips of different lengths do not flicker.
      const middle = now.clips[over].start + now.clips[over].length / 2;
      const position = timelinePosition(canvas, now.total, x);
      if (over > index ? position < middle : position > middle) return;
      edit((clips, from) => moveClip(clips, from, over));
      showEdge("in");
      refresh();
    };
  });
  canvas.addEventListener("pointermove", (event) => {
    if (event.buttons) return;
    const { x, y } = timelinePoint(canvas, event);
    const target = hit(readSequence(node), x, y);
    canvas.style.cursor = target?.edge ? "ew-resize" : target ? "grab" : "pointer";
  }, { signal });

  onTimelineKey(canvas, signal, (event) => {
    const step = (frames: number) => () => { seekTimeline(node, timelineFrame(node) + frames); refresh(); };
    const trim = (edge: "in" | "out") => () => {
      const frame = timelineFrame(node);
      const sequence = readSequence(node);
      st.selectedClip = clipAt(sequence, frame);
      const clip = sequence.clips[st.selectedClip];
      if (clip) setEdge(edge, clipFrame(clip, frame, sequence.fps));
    };
    const pace = event.shiftKey ? 10 : 1;
    return {
      ArrowLeft: step(-pace),
      ArrowRight: step(pace),
      Home: () => { seekTimeline(node, 0); refresh(); },
      End: () => { seekTimeline(node, Infinity); refresh(); },
      " ": () => togglePlay(!timelineClock(node).playing),
      i: trim("in"),
      o: trim("out"),
      s: split,
      d: duplicate,
      Delete: remove,
      Backspace: remove,
    };
  });
}
