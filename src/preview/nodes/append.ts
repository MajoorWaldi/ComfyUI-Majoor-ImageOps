import type { ComfyNode } from "../../types.js";
import { clampFrame, conformIndices, joinOverlaps } from "../core/timeline.js";
import { clipTiming, isVideoLink, type ClipTiming } from "../core/video.js";
import { findWidget, setWidgetStringValue, showWidgets, widgetBoolean, widgetNumber, widgetString } from "../shared/widgets.js";

export const NODE_CLASS = "ImageOpsAppend";

export function isNode(node: ComfyNode | null | undefined): boolean {
  return String(node?.comfyClass ?? "") === NODE_CLASS;
}

/** One clip of the edit. `in` and `out` are source frames, both kept; -1 is the last one. */
export interface EditClip {
  slot: string;
  in: number;
  out: number;
  gain?: number;
}

export interface SequenceClip extends EditClip {
  inputIndex: number;
  source: ClipTiming;
  /** Resolved source frames. */
  first: number;
  last: number;
  /** Place in the edit, in output frames. */
  start: number;
  length: number;
}

export interface Sequence {
  clips: SequenceClip[];
  fps: number;
  total: number;
  transition: string;
  overlaps: number[];
}

export interface ConnectedSlot {
  slot: string;
  inputIndex: number;
  link: string;
}

export function connectedSlots(node: ComfyNode): ConnectedSlot[] {
  return (node.inputs ?? []).flatMap((input, inputIndex) => {
    const match = /^clips\.(image_\d+)$/.exec(String(input?.name ?? ""));
    return match && input.link != null ? [{ slot: match[1], inputIndex, link: String(input.link) }] : [];
  });
}

function savedClips(node: ComfyNode): EditClip[] {
  try {
    const clips = JSON.parse(widgetString(node, "edit", "{}")).clips;
    return Array.isArray(clips)
      ? clips.map((clip) => ({ slot: String(clip.slot), in: Math.round(Number(clip.in ?? 0)), out: Math.round(Number(clip.out ?? -1)), ...(clip.gain == null ? {} : { gain: Number(clip.gain) }) }))
      : [];
  } catch {
    return [];
  }
}

/** The saved edit, or every connected clip once while nothing was edited. */
export function readEdit(node: ComfyNode): EditClip[] {
  const saved = savedClips(node);
  return saved.length ? saved : connectedSlots(node).map(({ slot }) => ({ slot, in: 0, out: -1 }));
}

export function writeEdit(node: ComfyNode, clips: EditClip[]): void {
  setWidgetStringValue(findWidget(node, "edit"), JSON.stringify({ version: 2, clips }));
}

/** ComfyUI renames the slots when a clip is unplugged: the edit follows the links, and takes in the new ones. */
export function followLinks(node: ComfyNode): void {
  const st = node.__imageops_state;
  if (!st) return;
  const known = st.clipLinks;
  const current = new Map(connectedSlots(node).map(({ slot, link }) => [link, slot]));
  st.clipLinks = current;
  const saved = savedClips(node);
  if (!known || !saved.length) return;
  const added = [...current].filter(([link]) => !known.has(link)).map(([, slot]) => slot);
  const moved = new Map([...known].filter(([link]) => current.has(link)).map(([link, slot]) => [slot, current.get(link)!]));
  const taken = new Set(moved.values());
  const clips = saved.flatMap((clip) => {
    const slot = moved.get(clip.slot) ?? clip.slot;
    // An unplugged clip keeps its place until another one takes its slot.
    return moved.has(clip.slot) || !taken.has(slot) ? [{ ...clip, slot }] : [];
  });
  const placed = new Set(clips.map((clip) => clip.slot));
  for (const slot of added) if (!placed.has(slot)) clips.push({ slot, in: 0, out: -1 });
  const next = JSON.stringify(clips);
  if (next !== JSON.stringify(saved)) writeEdit(node, clips);
}

/** Layout of the edit, like ImageOpsAppend.execute. */
export function readSequence(node: ComfyNode): Sequence {
  const connected = new Map(connectedSlots(node).map((entry) => [entry.slot, entry]));
  const imageFps = widgetNumber(node, "image_fps", 24);
  const bypass = widgetBoolean(node, "bypass", false);
  const timing = ({ inputIndex }: ConnectedSlot): ClipTiming => {
    const source = clipTiming(node, inputIndex, imageFps);
    const still = !bypass && source.count <= 1 && !isVideoLink(node, inputIndex);
    return { ...source, count: Math.max(1, still ? widgetNumber(node, "still_frames", 1) : source.count) };
  };
  const entries: EditClip[] = bypass ? [...connected.keys()].slice(0, 1).map((slot) => ({ slot, in: 0, out: -1 })) : readEdit(node);
  const clips: SequenceClip[] = entries.filter((clip) => connected.has(clip.slot)).map((clip) => {
    const entry = connected.get(clip.slot)!;
    const source = timing(entry);
    const first = clampFrame(clip.in, source.count);
    return { ...clip, inputIndex: entry.inputIndex, source, first, last: Math.max(first, clampFrame(clip.out, source.count)), start: 0, length: 0 };
  });
  const reference = clips.find((clip) => isVideoLink(node, clip.inputIndex)) ?? clips[0];
  const fps = (bypass ? 0 : widgetNumber(node, "fps", 0)) || reference?.source.fps || imageFps;
  for (const clip of clips) clip.length = conformIndices(clip.last - clip.first + 1, clip.source.fps, fps).length;
  const transition = widgetString(node, "transition", "cut");
  const overlaps = joinOverlaps(clips.map((clip) => clip.length), transition === "cut" ? 0 : widgetNumber(node, "transition_frames", 12));
  let total = 0;
  clips.forEach((clip, i) => {
    clip.start = total - (transition === "crossfade" && i ? overlaps[i - 1] : 0);
    total = clip.start + clip.length;
  });
  return { clips, fps, total, transition, overlaps };
}

/** Source frame a clip shows at an output frame. */
export function clipFrame(clip: SequenceClip, frame: number, fps: number): number {
  return clip.first + Math.min(clip.last - clip.first, Math.floor((frame - clip.start) * clip.source.fps / fps + 1e-6));
}

export function clipAt(sequence: Sequence, frame: number): number {
  for (let i = sequence.clips.length - 1; i >= 0; i--) if (frame >= sequence.clips[i].start) return i;
  return -1;
}

export function selectedClip(node: ComfyNode, sequence: Sequence): number {
  return Math.max(0, Math.min(sequence.clips.length - 1, node.__imageops_state?.selectedClip ?? 0));
}

export function slotLabel(slot: string): string {
  return slot.replace("image_", "");
}

export function syncAppendWidgets(node: ComfyNode): void {
  const margins = ["contain", "center"].includes(widgetString(node, "fit", "contain"));
  const soundtrack = (node.inputs ?? []).some((input) => input.name === "audio" && input.link != null);
  const clips = readSequence(node).clips.length;
  showWidgets(node, {
    edit: false,
    margins,
    margin_color: margins && widgetString(node, "margins", "color") === "color",
    transition_frames: widgetString(node, "transition", "cut") !== "cut",
    audio_mode: soundtrack,
    audio_gain: soundtrack,
    clip: clips > 0,
    clip_position: clips > 1,
    clip_in: clips > 0,
    clip_out: clips > 0,
    clip_gain: clips > 0,
    split_clip: clips > 0,
    duplicate_clip: clips > 0,
    delete_clip: clips > 1,
  });
}

export function getInfoText(node: ComfyNode): string {
  const { clips, fps, total } = readSequence(node);
  if (!clips.length) return "Append: connect a clip";
  const estimated = clips.every((clip) => clip.source.known) ? "" : " | lengths known after a run";
  return `${clips.length} clip${clips.length > 1 ? "s" : ""} | ${total} frames | ${(total / fps).toFixed(2)} s at ${Number(fps.toFixed(3))} fps${estimated}`;
}
