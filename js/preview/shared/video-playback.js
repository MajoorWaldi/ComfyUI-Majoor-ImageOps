import { getUpstreamNode } from "../core/graph.js";
import { isTimelineNode } from "./timeline-clock.js";
function findPlaybackSources(node) {
  const sources = [];
  const seen = /* @__PURE__ */ new Set();
  const queue = [node];
  while (queue.length && seen.size < 64) {
    const candidate = queue.shift();
    if (seen.has(candidate)) continue;
    seen.add(candidate);
    if (isTimelineNode(candidate)) continue;
    const media = candidate.__imageops_media;
    if (media?.videoEl) sources.push({ video: media.videoEl, media });
    for (let i = 0; i < (candidate.inputs?.length ?? 0); i++) {
      const upstream = getUpstreamNode(candidate, i);
      if (upstream) queue.push(upstream);
    }
  }
  return sources;
}
function findPlaybackSource(node) {
  return findPlaybackSources(node)[0] ?? null;
}
function playbackFrameStamp(video) {
  const frames = video.getVideoPlaybackQuality?.().totalVideoFrames;
  return frames != null && !video.paused && !video.seeking ? `decoded:${frames}` : `time:${video.currentTime.toFixed(4)}:${video.seeking ? 1 : 0}`;
}
const transports = /* @__PURE__ */ new WeakMap();
function createVideoTransport(node, refresh) {
  const root = document.createElement("div");
  root.style.cssText = "display:none;align-items:center;gap:8px;margin-top:8px;font-size:11px";
  const seek = document.createElement("input");
  seek.type = "range";
  seek.min = "0";
  seek.max = "1";
  seek.step = "0.001";
  seek.setAttribute("aria-label", "Video position");
  seek.style.cssText = "flex:1;min-width:0";
  const time = document.createElement("span");
  root.append(seek, time);
  transports.set(node, { root, seek, time });
  seek.addEventListener("input", () => {
    refresh();
    const source = findPlaybackSource(node);
    if (!source || !Number.isFinite(source.video.duration)) return;
    source.media.holdTime = Number(seek.value) * source.video.duration;
    source.video.pause();
    source.video.currentTime = source.media.holdTime;
    refresh();
  });
  return root;
}
function syncVideoTransport(node) {
  const transport = transports.get(node);
  if (!transport) return;
  const source = findPlaybackSource(node);
  transport.root.style.display = source ? "flex" : "none";
  if (!source) return;
  const { video } = source;
  if (Number.isFinite(video.duration) && video.duration > 0) {
    if (document.activeElement !== transport.seek) transport.seek.value = String(video.currentTime / video.duration);
    transport.time.textContent = `${video.currentTime.toFixed(1)} / ${video.duration.toFixed(1)} s`;
  }
}
export {
  createVideoTransport,
  findPlaybackSource,
  findPlaybackSources,
  playbackFrameStamp,
  syncVideoTransport
};
