import { clampFrame, conformIndices, joinOverlaps } from "../core/timeline.js";
import { clipTiming, isVideoLink } from "../core/video.js";
import { findWidget, setWidgetStringValue, showWidgets, widgetBoolean, widgetNumber, widgetString } from "../shared/widgets.js";
const NODE_CLASS = "ImageOpsAppend";
function isNode(node) {
  return String(node?.comfyClass ?? "") === NODE_CLASS;
}
function connectedSlots(node) {
  return (node.inputs ?? []).flatMap((input, inputIndex) => {
    const match = /^clips\.(image_\d+)$/.exec(String(input?.name ?? ""));
    return match && input.link != null ? [{ slot: match[1], inputIndex, link: String(input.link) }] : [];
  });
}
function savedClips(node) {
  try {
    const clips = JSON.parse(widgetString(node, "edit", "{}")).clips;
    return Array.isArray(clips) ? clips.map((clip) => ({ slot: String(clip.slot), in: Math.round(Number(clip.in ?? 0)), out: Math.round(Number(clip.out ?? -1)), ...clip.gain == null ? {} : { gain: Number(clip.gain) } })) : [];
  } catch {
    return [];
  }
}
function readEdit(node) {
  const saved = savedClips(node);
  return saved.length ? saved : connectedSlots(node).map(({ slot }) => ({ slot, in: 0, out: -1 }));
}
function writeEdit(node, clips) {
  setWidgetStringValue(findWidget(node, "edit"), JSON.stringify({ version: 2, clips }));
}
function followLinks(node) {
  const st = node.__imageops_state;
  if (!st) return;
  const known = st.clipLinks;
  const current = new Map(connectedSlots(node).map(({ slot, link }) => [link, slot]));
  st.clipLinks = current;
  const saved = savedClips(node);
  if (!known || !saved.length) return;
  const added = [...current].filter(([link]) => !known.has(link)).map(([, slot]) => slot);
  const moved = new Map([...known].filter(([link]) => current.has(link)).map(([link, slot]) => [slot, current.get(link)]));
  const taken = new Set(moved.values());
  const clips = saved.flatMap((clip) => {
    const slot = moved.get(clip.slot) ?? clip.slot;
    return moved.has(clip.slot) || !taken.has(slot) ? [{ ...clip, slot }] : [];
  });
  const placed = new Set(clips.map((clip) => clip.slot));
  for (const slot of added) if (!placed.has(slot)) clips.push({ slot, in: 0, out: -1 });
  const next = JSON.stringify(clips);
  if (next !== JSON.stringify(saved)) writeEdit(node, clips);
}
function readSequence(node) {
  const connected = new Map(connectedSlots(node).map((entry) => [entry.slot, entry]));
  const imageFps = widgetNumber(node, "image_fps", 24);
  const bypass = widgetBoolean(node, "bypass", false);
  const timing = ({ inputIndex }) => {
    const source = clipTiming(node, inputIndex, imageFps);
    const still = !bypass && source.count <= 1 && !isVideoLink(node, inputIndex);
    return { ...source, count: Math.max(1, still ? widgetNumber(node, "still_frames", 1) : source.count) };
  };
  const entries = bypass ? [...connected.keys()].slice(0, 1).map((slot) => ({ slot, in: 0, out: -1 })) : readEdit(node);
  const clips = entries.filter((clip) => connected.has(clip.slot)).map((clip) => {
    const entry = connected.get(clip.slot);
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
function clipFrame(clip, frame, fps) {
  return clip.first + Math.min(clip.last - clip.first, Math.floor((frame - clip.start) * clip.source.fps / fps + 1e-6));
}
function clipAt(sequence, frame) {
  for (let i = sequence.clips.length - 1; i >= 0; i--) if (frame >= sequence.clips[i].start) return i;
  return -1;
}
function selectedClip(node, sequence) {
  return Math.max(0, Math.min(sequence.clips.length - 1, node.__imageops_state?.selectedClip ?? 0));
}
function slotLabel(slot) {
  return slot.replace("image_", "");
}
function syncAppendWidgets(node) {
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
    delete_clip: clips > 1
  });
}
function getInfoText(node) {
  const { clips, fps, total } = readSequence(node);
  if (!clips.length) return "Append: connect a clip";
  const estimated = clips.every((clip) => clip.source.known) ? "" : " | lengths known after a run";
  return `${clips.length} clip${clips.length > 1 ? "s" : ""} | ${total} frames | ${(total / fps).toFixed(2)} s at ${Number(fps.toFixed(3))} fps${estimated}`;
}
export {
  NODE_CLASS,
  clipAt,
  clipFrame,
  connectedSlots,
  followLinks,
  getInfoText,
  isNode,
  readEdit,
  readSequence,
  selectedClip,
  slotLabel,
  syncAppendWidgets,
  writeEdit
};
