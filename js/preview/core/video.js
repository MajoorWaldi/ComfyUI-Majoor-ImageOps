import { detectSourceUpstream, getInputLink, getInputOriginSlot, getUpstreamNode, getUpstreamNodes } from "./graph.js";
import { isNode as isAppendNode, readSequence } from "../nodes/append.js";
import { frameRangePlan, isNode as isFrameRangeNode } from "../nodes/frame-range.js";
import { videoFileInfo } from "../shared/video-info.js";
import { mediaInputIndex } from "../shared/video-edit.js";
function widgetNumber(node, name, fallback) {
  const value = (node?.widgets ?? []).find((widget) => widget?.name === name)?.value;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}
function getVhsVideoInfo(node) {
  const query = node?.video_query;
  const loaded = query?.loaded;
  const source = query?.source;
  const frames = Number(loaded?.frames ?? source?.frames ?? 0);
  const fps = Number(loaded?.fps ?? source?.fps ?? 0);
  if (!Number.isFinite(frames) || frames <= 0) return null;
  return {
    frames: Math.round(frames),
    fps: Number.isFinite(fps) && fps > 0 ? fps : 0
  };
}
function getNodeVideoTiming(node, options = {}) {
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
    const capWidget2 = Math.max(0, widgetNumber(node, "frame_load_cap", 0));
    let frameCount = Math.max(1, Math.round(videoInfo.frames / selectEveryNth));
    if (capWidget2 > 0) frameCount = Math.min(frameCount, Math.round(capWidget2));
    return { frameCount, fps: videoInfo.fps, source: "vhs" };
  }
  const file = videoFileInfo(node);
  if (file) {
    const fps = widgetNumber(node, "force_rate", 0) || file.fps;
    const selectEveryNth = Math.max(1, widgetNumber(node, "select_every_nth", 1));
    const capWidget2 = Math.max(0, widgetNumber(node, "frame_load_cap", 0));
    const loaded = Math.max(1, Math.round(file.frames * fps / file.fps / selectEveryNth));
    return { frameCount: capWidget2 > 0 ? Math.min(loaded, Math.round(capWidget2)) : loaded, fps, source: "video" };
  }
  const capWidget = Math.max(0, widgetNumber(node, "frame_load_cap", 0));
  if (capWidget > 0) return { frameCount: Math.round(capWidget), fps: 0, source: "cap" };
  if (String(node.comfyClass ?? "").startsWith("ImageOps")) {
    const length = Math.round(Math.max(widgetNumber(node, "frame_length", 0), widgetNumber(node, "frame_count", 0)));
    const frameCount = node.comfyClass === "ImageOpsGrain" ? Math.max(length, getUpstreamVideoTiming(node, mediaInputIndex(node)).frameCount) : length;
    if (frameCount > 1) return { frameCount, fps: Math.max(0, widgetNumber(node, "fps", 0)), source: "generated" };
  }
  if (node.comfyClass === "ImageOpsPreview") {
    const upstream = getUpstreamVideoTiming(node, mediaInputIndex(node));
    const run = node.__imageops_state?.viewRun;
    return upstream.frameCount > 0 || !run ? upstream : { frameCount: run.a.count, fps: run.fps, source: "run" };
  }
  const imgs = node.imgs;
  if (Array.isArray(imgs) && (imgs.length > 1 || options.allowSingleImagePreview)) {
    return { frameCount: imgs.length, fps: 0, source: "imgs" };
  }
  return { frameCount: 0, fps: 0, source: "none" };
}
function getUpstreamVideoTiming(node, inputIndex = 0, maxHops = 8) {
  const seen = /* @__PURE__ */ new Set();
  const queue = [];
  const up0 = getUpstreamNode(node, inputIndex);
  if (up0) queue.push(up0);
  let hops = 0;
  while (queue.length > 0 && hops < maxHops) {
    const cur = queue.shift();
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
function getUpstreamVideoFps(node, inputIndex = 0) {
  const direct = getNodeVideoTiming(getUpstreamNode(node, inputIndex), { allowSingleImagePreview: false });
  if (direct.fps > 0) return direct.fps;
  return getUpstreamVideoTiming(node, inputIndex).fps;
}
function isVideoLink(node, inputIndex) {
  const upstream = getUpstreamNode(node, inputIndex);
  return String(upstream?.outputs?.[getInputOriginSlot(node, inputIndex, 0) ?? 0]?.type ?? "") === "VIDEO";
}
function sourceStamp(node, inputIndex) {
  const queue = [getUpstreamNode(node, inputIndex)];
  const stamp = [getInputLink(node, inputIndex)?.id];
  for (let i = 0; i < queue.length && i < 64; i++) {
    const upstream = queue[i];
    if (!upstream || queue.indexOf(upstream) < i) continue;
    stamp.push(upstream.id, (upstream.widgets ?? []).filter((widget) => widget.serialize !== false).map((widget) => widget.value));
    queue.push(...getUpstreamNodes(upstream));
  }
  return JSON.stringify(stamp);
}
function clipTiming(node, inputIndex, imageFps) {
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
function storeClipTimings(node, clips) {
  const st = node.__imageops_state;
  if (!st) return;
  st.clipTimings = new Map(clips.map(({ slot, count, fps }) => {
    const inputIndex = slot === 0 ? mediaInputIndex(node) : (node.inputs ?? []).findIndex((input) => input.name === `clips.${slot}`);
    return [String(getInputLink(node, inputIndex)?.id), { stamp: sourceStamp(node, inputIndex), count, fps }];
  }));
}
export {
  clipTiming,
  getNodeVideoTiming,
  getUpstreamVideoFps,
  getUpstreamVideoTiming,
  getVhsVideoInfo,
  isVideoLink,
  storeClipTimings
};
