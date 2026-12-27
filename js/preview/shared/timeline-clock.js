import { getUpstreamNodes } from "../core/graph.js";
import { getNodeVideoTiming } from "../core/video.js";
import { isNode as isAppendNode } from "../nodes/append.js";
import { isNode as isFrameRangeNode } from "../nodes/frame-range.js";
import { ensureState } from "./state.js";
function isTimelineNode(node) {
  return isAppendNode(node) || isFrameRangeNode(node);
}
function findTimeline(node) {
  const seen = /* @__PURE__ */ new Set();
  const queue = [node];
  while (queue.length && seen.size < 64) {
    const candidate = queue.shift();
    if (seen.has(candidate)) continue;
    seen.add(candidate);
    if (isTimelineNode(candidate)) return candidate;
    queue.push(...getUpstreamNodes(candidate));
  }
  return null;
}
function timelineClock(node) {
  var _a;
  return (_a = ensureState(node)).clock ?? (_a.clock = { playing: true, frame: 0, at: performance.now() });
}
function timelineFrame(node) {
  const clock = timelineClock(node);
  const { frameCount, fps } = getNodeVideoTiming(node);
  const elapsed = clock.playing ? Math.floor((performance.now() - clock.at) * (fps || 24) / 1e3) : 0;
  return frameCount > 0 ? (clock.frame + elapsed) % frameCount : 0;
}
function setTimelinePlaying(node, playing) {
  ensureState(node).clock = { playing, frame: timelineFrame(node), at: performance.now() };
}
function seekTimeline(node, frame) {
  const last = Math.max(0, getNodeVideoTiming(node).frameCount - 1);
  ensureState(node).clock = { playing: false, frame: Math.max(0, Math.min(last, Math.round(frame))), at: performance.now() };
}
export {
  findTimeline,
  isTimelineNode,
  seekTimeline,
  setTimelinePlaying,
  timelineClock,
  timelineFrame
};
