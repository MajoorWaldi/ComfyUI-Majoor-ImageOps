import type { ComfyNode } from "../../types.js";
import { getUpstreamNodes } from "../core/graph.js";
import { getNodeVideoTiming } from "../core/video.js";
import { isNode as isAppendNode } from "../nodes/append.js";
import { isNode as isFrameRangeNode } from "../nodes/frame-range.js";
import { ensureState } from "./state.js";

export interface TimelineClock {
  playing: boolean;
  /** Output frame at the time `at`. */
  frame: number;
  at: number;
}

/** Frame Range and Append choose the frames they show. The nodes after them follow their clock. */
export function isTimelineNode(node: ComfyNode): boolean {
  return isAppendNode(node) || isFrameRangeNode(node);
}

/** The node itself or the closest one upstream that owns a clock. */
export function findTimeline(node: ComfyNode): ComfyNode | null {
  const seen = new Set<ComfyNode>();
  const queue = [node];
  while (queue.length && seen.size < 64) {
    const candidate = queue.shift()!;
    if (seen.has(candidate)) continue;
    seen.add(candidate);
    if (isTimelineNode(candidate)) return candidate;
    queue.push(...getUpstreamNodes(candidate));
  }
  return null;
}

export function timelineClock(node: ComfyNode): TimelineClock {
  return ensureState(node).clock ??= { playing: true, frame: 0, at: performance.now() };
}

/** Output frame shown now. */
export function timelineFrame(node: ComfyNode): number {
  const clock = timelineClock(node);
  const { frameCount, fps } = getNodeVideoTiming(node);
  const elapsed = clock.playing ? Math.floor((performance.now() - clock.at) * (fps || 24) / 1000) : 0;
  return frameCount > 0 ? (clock.frame + elapsed) % frameCount : 0;
}

export function setTimelinePlaying(node: ComfyNode, playing: boolean): void {
  ensureState(node).clock = { playing, frame: timelineFrame(node), at: performance.now() };
}

/** Stop on a frame. */
export function seekTimeline(node: ComfyNode, frame: number): void {
  const last = Math.max(0, getNodeVideoTiming(node).frameCount - 1);
  ensureState(node).clock = { playing: false, frame: Math.max(0, Math.min(last, Math.round(frame))), at: performance.now() };
}
