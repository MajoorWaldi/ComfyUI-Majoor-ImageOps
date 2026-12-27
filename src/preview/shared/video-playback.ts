import type { ComfyNode, MediaState } from "../../types.js";
import { getUpstreamNode } from "../core/graph.js";
import { isTimelineNode } from "./timeline-clock.js";

type PlaybackSource = { video: HTMLVideoElement; media: MediaState };

/** The videos that play in this preview, the closest first. Past a timeline, the timeline drives its own players. */
export function findPlaybackSources(node: ComfyNode): PlaybackSource[] {
  const sources: PlaybackSource[] = [];
  const seen = new Set<ComfyNode>();
  const queue = [node];
  while (queue.length && seen.size < 64) {
    const candidate = queue.shift()!;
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

export function findPlaybackSource(node: ComfyNode): PlaybackSource | null {
  return findPlaybackSources(node)[0] ?? null;
}

/** A decoder clock, rather than a second independent animation clock. */
export function playbackFrameStamp(video: HTMLVideoElement): string {
  const frames = video.getVideoPlaybackQuality?.().totalVideoFrames;
  return frames != null && !video.paused && !video.seeking
    ? `decoded:${frames}` : `time:${video.currentTime.toFixed(4)}:${video.seeking ? 1 : 0}`;
}

type Transport = { root: HTMLDivElement; seek: HTMLInputElement; time: HTMLSpanElement };
const transports = new WeakMap<ComfyNode, Transport>();

/** Seek bar of the source video. */
export function createVideoTransport(node: ComfyNode, refresh: () => void): HTMLDivElement {
  const root = document.createElement("div");
  root.style.cssText = "display:none;align-items:center;gap:8px;margin-top:8px;font-size:11px";
  const seek = document.createElement("input"); seek.type = "range"; seek.min = "0"; seek.max = "1"; seek.step = "0.001";
  seek.setAttribute("aria-label", "Video position"); seek.style.cssText = "flex:1;min-width:0";
  const time = document.createElement("span");
  root.append(seek, time);
  transports.set(node, { root, seek, time });
  seek.addEventListener("input", () => {
    // Pauses the video first, so that it plays again once the bar is released.
    refresh();
    const source = findPlaybackSource(node); if (!source || !Number.isFinite(source.video.duration)) return;
    source.media.holdTime = Number(seek.value) * source.video.duration;
    source.video.pause(); source.video.currentTime = source.media.holdTime;
    refresh();
  });
  return root;
}

export function syncVideoTransport(node: ComfyNode): void {
  const transport = transports.get(node); if (!transport) return;
  const source = findPlaybackSource(node);
  transport.root.style.display = source ? "flex" : "none";
  if (!source) return;
  const { video } = source;
  if (Number.isFinite(video.duration) && video.duration > 0) {
    if (document.activeElement !== transport.seek) transport.seek.value = String(video.currentTime / video.duration);
    transport.time.textContent = `${video.currentTime.toFixed(1)} / ${video.duration.toFixed(1)} s`;
  }
}
