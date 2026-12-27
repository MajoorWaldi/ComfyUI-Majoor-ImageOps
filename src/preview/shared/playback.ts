import type { ComfyNode, NodeInteractionContext } from "../../types.js";
import { findDependents } from "../core/graph.js";
import { getNodeVideoTiming } from "../core/video.js";
import { findUpstreamProceduralNode, hasProceduralAnimation } from "./animation.js";
import { isImageOpsClass } from "./classes.js";
import { ensureState } from "./state.js";
import { findTimeline, isTimelineNode, seekTimeline, setTimelinePlaying, timelineClock } from "./timeline-clock.js";
import { findPlaybackSources } from "./video-playback.js";
import { addControl, setControl } from "./widgets.js";

/** The timeline that moves this preview. One stopped on a single picture leaves the animation to the nodes around it. */
export function movingTimeline(node: ComfyNode): ComfyNode | null {
  const timeline = findTimeline(node);
  return timeline && getNodeVideoTiming(timeline).frameCount > 1 ? timeline : null;
}

/** Seconds played by the previews that have no video or timeline to follow. */
export function animationTime(node: ComfyNode): number {
  const clock = animationClock(node);
  return clock.seconds + (clock.playing ? (performance.now() - clock.at) / 1000 : 0);
}

function animationClock(node: ComfyNode): { playing: boolean; seconds: number; at: number } {
  return ensureState(node).animationClock ??= { playing: true, seconds: 0, at: performance.now() };
}

/** Node that gives its pace to an animation: the closest generator, or the preview itself. */
function animationOwner(node: ComfyNode): ComfyNode {
  return hasProceduralAnimation(node) ? node : findUpstreamProceduralNode(node) ?? node;
}

function setAnimationPlaying(node: ComfyNode, playing: boolean): void {
  const owner = animationOwner(node);
  if (animationClock(owner).playing !== playing) ensureState(owner).animationClock = { playing, seconds: animationTime(owner), at: performance.now() };
}

export function isPlaying(node: ComfyNode): boolean {
  const timeline = isTimelineNode(node) ? node : movingTimeline(node);
  if (timeline) return timelineClock(timeline).playing;
  const [source] = findPlaybackSources(node);
  return source ? source.media.holdTime == null : animationClock(animationOwner(node)).playing;
}

/** Play or pause all that moves in this preview. The previews of the same source follow. */
export function setPlaying(node: ComfyNode, playing: boolean): void {
  const timeline = isTimelineNode(node) ? node : movingTimeline(node);
  if (timeline) setTimelinePlaying(timeline, playing);
  for (const { video, media } of findPlaybackSources(node)) {
    if (playing) {
      media.holdTime = undefined;
      void video.play().catch(() => { /* paused again before it started */ });
    } else {
      video.pause();
      media.holdTime ??= video.currentTime;
    }
  }
  setAnimationPlaying(node, playing);
}

/** Stop all that moves in this preview on a frame. `fps` is the rate this preview counts its frames at. */
export function seekPlayback(node: ComfyNode, frame: number, fps: number): void {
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

/** Refresh the play control. A generator after a video stops with it, whichever preview paused it. */
export function syncPlayback(node: ComfyNode): void {
  const playing = isPlaying(node);
  setAnimationPlaying(node, playing);
  setControl(node, "play", playing);
}

export function attachPlayback(node: ComfyNode, ctx: NodeInteractionContext): void {
  const play = (playing: boolean): void => {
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
const held = new Set<ComfyNode>();

/** Stop the previews a node changes while the pointer drags one of its settings. They start again once it is released. */
export function holdPlayback(node: ComfyNode): void {
  if (!pointerDown || holding) return;
  holding = true;
  for (const preview of [node, ...findDependents(node, (other) => isImageOpsClass(other.comfyClass))]) {
    if (!isImageOpsClass(preview.comfyClass) || !isPlaying(preview)) continue;
    setPlaying(preview, false);
    held.add(preview);
  }
}

export function trackPointer(): void {
  const release = (): void => {
    pointerDown = holding = false;
    for (const preview of held) setPlaying(preview, true);
    held.clear();
  };
  window.addEventListener("pointerdown", () => { pointerDown = true; }, true);
  for (const type of ["pointerup", "pointercancel"]) window.addEventListener(type, release, true);
  // Not captured: an element that loses the focus when the drag starts is not a release.
  window.addEventListener("blur", release);
}
