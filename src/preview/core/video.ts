import type { ComfyNode } from "../../types.js";
import { detectSourceUpstream, getInputLink, getInputOriginSlot, getUpstreamNode, getUpstreamNodes } from "./graph.js";
import { isNode as isAppendNode, readSequence } from "../nodes/append.js";
import { frameRangePlan, isNode as isFrameRangeNode } from "../nodes/frame-range.js";
import { videoFileInfo } from "../shared/video-info.js";
import { mediaInputIndex } from "../shared/video-edit.js";

export type VideoTimingInfo = {
  frameCount: number;
  fps: number;
  source: "imgs" | "vhs" | "video" | "cap" | "metadata" | "generated" | "timeline" | "run" | "none";
};

function widgetNumber(node: ComfyNode | null, name: string, fallback: number): number {
  const value = (node?.widgets ?? []).find((widget) => widget?.name === name)?.value;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

export function getVhsVideoInfo(node: ComfyNode | null): { fps: number; frames: number } | null {
  const query = (node as any)?.video_query as any;
  const loaded = query?.loaded as any;
  const source = query?.source as any;
  const frames = Number(loaded?.frames ?? source?.frames ?? 0);
  const fps = Number(loaded?.fps ?? source?.fps ?? 0);
  if (!Number.isFinite(frames) || frames <= 0) return null;
  return {
    frames: Math.round(frames),
    fps: Number.isFinite(fps) && fps > 0 ? fps : 0,
  };
}

export function getNodeVideoTiming(node: ComfyNode | null, options: { allowSingleImagePreview?: boolean } = {}): VideoTimingInfo {
  if (!node) return { frameCount: 0, fps: 0, source: "none" };

  if (isFrameRangeNode(node)) {
    const plan = frameRangePlan(node);
    return { frameCount: plan?.indices.length ?? 0, fps: plan?.fps ?? 0, source: "timeline" };
  }
  if (isAppendNode(node)) {
    const { total, fps } = readSequence(node);
    return { frameCount: total, fps, source: "timeline" };
  }

  const videoInfo = getVhsVideoInfo(node);
  if (videoInfo?.frames) {
    const selectEveryNth = Math.max(1, widgetNumber(node, "select_every_nth", 1));
    const capWidget = Math.max(0, widgetNumber(node, "frame_load_cap", 0));
    let frameCount = Math.max(1, Math.round(videoInfo.frames / selectEveryNth));
    if (capWidget > 0) frameCount = Math.min(frameCount, Math.round(capWidget));
    return { frameCount, fps: videoInfo.fps, source: "vhs" };
  }

  const file = videoFileInfo(node);
  if (file) {
    const fps = widgetNumber(node, "force_rate", 0) || file.fps;
    const selectEveryNth = Math.max(1, widgetNumber(node, "select_every_nth", 1));
    const capWidget = Math.max(0, widgetNumber(node, "frame_load_cap", 0));
    const loaded = Math.max(1, Math.round(file.frames * fps / file.fps / selectEveryNth));
    return { frameCount: capWidget > 0 ? Math.min(loaded, Math.round(capWidget)) : loaded, fps, source: "video" };
  }

  const capWidget = Math.max(0, widgetNumber(node, "frame_load_cap", 0));
  if (capWidget > 0) return { frameCount: Math.round(capWidget), fps: 0, source: "cap" };

  // ImageOps generators and still-to-clip effects state their length in a widget.
  if (String(node.comfyClass ?? "").startsWith("ImageOps")) {
    const length = Math.round(Math.max(widgetNumber(node, "frame_length", 0), widgetNumber(node, "frame_count", 0)));
    const frameCount = node.comfyClass === "ImageOpsGrain" ? Math.max(length, getUpstreamVideoTiming(node, mediaInputIndex(node)).frameCount) : length;
    if (frameCount > 1) return { frameCount, fps: Math.max(0, widgetNumber(node, "fps", 0)), source: "generated" };
  }

  if (node.comfyClass === "ImageOpsPreview") {
    // Its images are what it saved, not the length of the clip.
    const upstream = getUpstreamVideoTiming(node, mediaInputIndex(node));
    const run = node.__imageops_state?.viewRun;
    return upstream.frameCount > 0 || !run ? upstream : { frameCount: run.a.count, fps: run.fps, source: "run" };
  }

  const imgs = (node as any).imgs;
  if (Array.isArray(imgs) && (imgs.length > 1 || options.allowSingleImagePreview)) {
    return { frameCount: imgs.length, fps: 0, source: "imgs" };
  }

  return { frameCount: 0, fps: 0, source: "none" };
}

export function getUpstreamVideoTiming(node: ComfyNode, inputIndex = 0, maxHops = 8): VideoTimingInfo {
  const seen = new Set<number>();
  const queue: ComfyNode[] = [];
  const up0 = getUpstreamNode(node, inputIndex);
  if (up0) queue.push(up0);
  let hops = 0;

  while (queue.length > 0 && hops < maxHops) {
    const cur = queue.shift()!;
    if (!cur || seen.has(cur.id)) continue;
    seen.add(cur.id);
    hops++;

    const info = getNodeVideoTiming(cur, { allowSingleImagePreview: false });
    if (info.frameCount > 0 || info.fps > 0) return info;

    for (const upNode of getUpstreamNodes(cur)) {
      if (!seen.has(upNode.id)) queue.push(upNode);
    }
  }

  return { frameCount: 0, fps: 0, source: "none" };
}

export function getUpstreamVideoFps(node: ComfyNode, inputIndex = 0): number {
  const direct = getNodeVideoTiming(getUpstreamNode(node, inputIndex), { allowSingleImagePreview: false });
  if (direct.fps > 0) return direct.fps;
  return getUpstreamVideoTiming(node, inputIndex).fps;
}

export interface ClipTiming {
  count: number;
  fps: number;
  /** False while the length is a guess. */
  known: boolean;
}

/** True for a VIDEO, false for an IMAGE, which carries no frame rate. */
export function isVideoLink(node: ComfyNode, inputIndex: number): boolean {
  const upstream = getUpstreamNode(node, inputIndex);
  return String(upstream?.outputs?.[getInputOriginSlot(node, inputIndex, 0) ?? 0]?.type ?? "") === "VIDEO";
}

/** The nodes and settings a clip comes from. A measured length is only good for the same ones. */
function sourceStamp(node: ComfyNode, inputIndex: number): string {
  const queue = [getUpstreamNode(node, inputIndex)];
  const stamp: unknown[] = [getInputLink(node, inputIndex)?.id];
  for (let i = 0; i < queue.length && i < 64; i++) {
    const upstream = queue[i];
    if (!upstream || queue.indexOf(upstream) < i) continue;
    stamp.push(upstream.id, (upstream.widgets ?? []).filter((widget) => widget.serialize !== false).map((widget) => widget.value));
    queue.push(...getUpstreamNodes(upstream));
  }
  return JSON.stringify(stamp);
}

/** Length and rate of the clip on an input: as measured by the last run, else read from the media upstream. */
export function clipTiming(node: ComfyNode, inputIndex: number, imageFps: number): ClipTiming {
  const upstream = getUpstreamNode(node, inputIndex);
  if (!upstream) return { count: 0, fps: imageFps, known: false };
  const video = isVideoLink(node, inputIndex);
  const measured = node.__imageops_state?.clipTimings?.get(String(getInputLink(node, inputIndex)?.id));
  if (measured && measured.stamp === sourceStamp(node, inputIndex)) return { count: measured.count, fps: video ? measured.fps : imageFps, known: true };
  let timing = getNodeVideoTiming(upstream);
  if (timing.frameCount <= 0) timing = getUpstreamVideoTiming(node, inputIndex);
  if (timing.frameCount <= 0) timing = getNodeVideoTiming(upstream, { allowSingleImagePreview: true });
  const source = timing.frameCount <= 0 ? detectSourceUpstream(upstream) : null;
  const count = source?.kind === "image" && !source.animated ? 1 : timing.frameCount;
  return { count, fps: video ? timing.fps || 24 : imageFps, known: count > 0 };
}

/** Keep the lengths sent by a run. */
export function storeClipTimings(node: ComfyNode, clips: { slot: string | number; count: number; fps: number }[]): void {
  const st = node.__imageops_state;
  if (!st) return;
  st.clipTimings = new Map(clips.map(({ slot, count, fps }) => {
    const inputIndex = slot === 0 ? mediaInputIndex(node) : (node.inputs ?? []).findIndex((input) => input.name === `clips.${slot}`);
    return [String(getInputLink(node, inputIndex)?.id), { stamp: sourceStamp(node, inputIndex), count, fps }];
  }));
}
