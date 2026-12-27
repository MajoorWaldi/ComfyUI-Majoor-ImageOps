import { findDependents } from "../core/graph.js";
import { getNodeVideoTiming } from "../core/video.js";
import { findUpstreamProceduralNode, hasProceduralAnimation } from "./animation.js";
import { isImageOpsClass } from "./classes.js";
import { ensureState } from "./state.js";
import { findTimeline, isTimelineNode, seekTimeline, setTimelinePlaying, timelineClock } from "./timeline-clock.js";
import { findPlaybackSources } from "./video-playback.js";
import { addControl, setControl } from "./widgets.js";
function movingTimeline(node) {
  const timeline = findTimeline(node);
  return timeline && getNodeVideoTiming(timeline).frameCount > 1 ? timeline : null;
}
function animationTime(node) {
  const clock = animationClock(node);
  return clock.seconds + (clock.playing ? (performance.now() - clock.at) / 1e3 : 0);
}
function animationClock(node) {
  var _a;
  return (_a = ensureState(node)).animationClock ?? (_a.animationClock = { playing: true, seconds: 0, at: performance.now() });
}
function animationOwner(node) {
  return hasProceduralAnimation(node) ? node : findUpstreamProceduralNode(node) ?? node;
}
function setAnimationPlaying(node, playing) {
  const owner = animationOwner(node);
  if (animationClock(owner).playing !== playing) ensureState(owner).animationClock = { playing, seconds: animationTime(owner), at: performance.now() };
}
function isPlaying(node) {
  const timeline = isTimelineNode(node) ? node : movingTimeline(node);
  if (timeline) return timelineClock(timeline).playing;
  const [source] = findPlaybackSources(node);
  return source ? source.media.holdTime == null : animationClock(animationOwner(node)).playing;
}
function setPlaying(node, playing) {
  const timeline = isTimelineNode(node) ? node : movingTimeline(node);
  if (timeline) setTimelinePlaying(timeline, playing);
  for (const { video, media } of findPlaybackSources(node)) {
    if (playing) {
      media.holdTime = void 0;
      void video.play().catch(() => {
      });
    } else {
      video.pause();
      media.holdTime ?? (media.holdTime = video.currentTime);
    }
  }
  setAnimationPlaying(node, playing);
}
function seekPlayback(node, frame, fps) {
  const timeline = movingTimeline(node);
  if (timeline) seekTimeline(timeline, frame);
  const seconds = (frame + 0.5) / fps;
  for (const { video, media } of findPlaybackSources(node)) {
    video.pause();
    media.holdTime = Number.isFinite(video.duration) ? seconds % video.duration : seconds;
    video.currentTime = media.holdTime;
  }
  ensureState(animationOwner(node)).animationClock = { playing: false, seconds, at: performance.now() };
}
function syncPlayback(node) {
  const playing = isPlaying(node);
  setAnimationPlaying(node, playing);
  setControl(node, "play", playing);
}
function attachPlayback(node, ctx) {
  const play = (playing) => {
    setPlaying(node, playing);
    ctx.refreshNode(node);
  };
  addControl(node, { type: "toggle", name: "play", value: true, before: node.widgets?.find((widget) => widget.name !== "preview")?.name }, (playing) => play(Boolean(playing)));
  const st = ensureState(node);
  st.canvas?.addEventListener("keydown", (event) => {
    if (event.key !== " " || event.ctrlKey || event.metaKey || event.altKey) return;
    event.preventDefault();
    event.stopPropagation();
    play(!isPlaying(node));
  }, { signal: st._abortController?.signal });
}
let pointerDown = false;
let holding = false;
const held = /* @__PURE__ */ new Set();
function holdPlayback(node) {
  if (!pointerDown || holding) return;
  holding = true;
  for (const preview of [node, ...findDependents(node, (other) => isImageOpsClass(other.comfyClass))]) {
    if (!isImageOpsClass(preview.comfyClass) || !isPlaying(preview)) continue;
    setPlaying(preview, false);
    held.add(preview);
  }
}
function trackPointer() {
  const release = () => {
    pointerDown = holding = false;
    for (const preview of held) setPlaying(preview, true);
    held.clear();
  };
  window.addEventListener("pointerdown", () => {
    pointerDown = true;
  }, true);
  for (const type of ["pointerup", "pointercancel"]) window.addEventListener(type, release, true);
  window.addEventListener("blur", release);
}
export {
  animationTime,
  attachPlayback,
  holdPlayback,
  isPlaying,
  movingTimeline,
  seekPlayback,
  setPlaying,
  syncPlayback,
  trackPointer
};
