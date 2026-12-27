import type { ComfyNode } from "../../types.js";
import { framePlan, type FramePlanSettings } from "../core/timeline.js";
import { clipTiming, type ClipTiming } from "../core/video.js";
import { mediaInputIndex, readVideoEdit, usesNativeVideoEdit } from "../shared/video-edit.js";
import { showWidgets, widgetBoolean, widgetNumber, widgetString } from "../shared/widgets.js";

export const NODE_CLASS = "ImageOpsFrameRange";

export function isNode(node: ComfyNode | null | undefined): boolean {
  return String(node?.comfyClass ?? "") === NODE_CLASS;
}

export interface FrameRangePlan {
  source: ClipTiming;
  fps: number;
  /** Source frame of each output frame. Empty when the settings select nothing. */
  indices: number[];
}

const plans = new WeakMap<ComfyNode, { key: string; plan: FrameRangePlan }>();

export function sourceTiming(node: ComfyNode): ClipTiming {
  return clipTiming(node, mediaInputIndex(node), widgetNumber(node, "image_fps", 24));
}

/** The trim of ComfyUI's video editor in frames, like nodes/core/video_edit.py. */
function nativeTrim(node: ComfyNode, source: ClipTiming): { trim_start: number; trim_end: number } {
  const trim = readVideoEdit(node).trim ?? {};
  const time = trim.start_time ?? 0;
  const start = Math.min(source.count - 1, Math.round(Math.max(0, time < 0 ? source.count / source.fps + time : time) * source.fps));
  const frames = (trim.duration ?? 0) > 0 ? Math.max(1, Math.round(trim.duration! * source.fps)) : source.count;
  return { trim_start: start, trim_end: Math.min(source.count - 1, start + frames - 1) };
}

export function readSettings(node: ComfyNode, source: ClipTiming): FramePlanSettings {
  if (widgetBoolean(node, "bypass", false)) return {};
  const int = (name: string, fallback: number) => Math.round(widgetNumber(node, name, fallback));
  return {
    select: widgetString(node, "select", "range"),
    trim_start: int("trim_start", 0),
    trim_end: int("trim_end", -1),
    ...(usesNativeVideoEdit(node) && source.count > 0 ? nativeTrim(node, source) : {}),
    step: Math.max(1, int("step", 1)),
    frames: widgetString(node, "frames", ""),
    single_frame: int("single_frame", 0),
    direction: widgetString(node, "direction", "forward"),
    speed: widgetNumber(node, "speed", 1),
    hold_start: int("hold_start", 0),
    hold_end: int("hold_end", 0),
    length_mode: widgetString(node, "length_mode", "selection"),
    length: Math.max(1, int("length", 24)),
    fill: widgetString(node, "fill", "loop"),
  };
}

/** What the node plays, or null while the length of its source is unknown. */
export function frameRangePlan(node: ComfyNode): FrameRangePlan | null {
  const source = sourceTiming(node);
  if (source.count <= 0) return null;
  const settings = readSettings(node, source);
  const fps = !widgetBoolean(node, "bypass", false) && widgetNumber(node, "fps", 0) > 0 ? widgetNumber(node, "fps", 0) : source.fps;
  const key = JSON.stringify([source, fps, settings]);
  const cached = plans.get(node);
  if (cached?.key === key) return cached.plan;
  const plan = { source, fps, indices: framePlan(source.count, source.fps, fps, settings) };
  plans.set(node, { key, plan });
  return plan;
}

/** A single picture from the first to the last frame: nothing to play. */
export function isStill(node: ComfyNode): boolean {
  const plan = frameRangePlan(node);
  return !!plan && plan.indices.every((frame) => frame === plan.indices[0]);
}

export function syncFrameRangeWidgets(node: ComfyNode): void {
  const native = usesNativeVideoEdit(node);
  const select = widgetString(node, "select", "range");
  const custom = widgetString(node, "length_mode", "selection") === "custom";
  showWidgets(node, {
    trim_start: select === "range" && !native,
    trim_end: select === "range" && !native,
    step: select === "range",
    frames: select === "frames",
    single_frame: select === "single_frame",
    length: custom,
    fill: widgetString(node, "length_mode", "selection") !== "selection",
    play: !native,
    start_here: select === "range" && !native,
    end_here: select === "range" && !native,
  });
}

export function getInfoText(node: ComfyNode): string {
  const plan = frameRangePlan(node);
  if (!plan) return "Frame Range: connect a clip";
  if (!plan.indices.length) return widgetString(node, "select", "range") === "frames" ? "No frame: check the list" : "No frame: the end precedes the start";
  const seconds = (plan.indices.length / plan.fps).toFixed(2);
  return `${plan.indices.length} frames from ${plan.source.count} | ${seconds} s at ${Number(plan.fps.toFixed(3))} fps`;
}
