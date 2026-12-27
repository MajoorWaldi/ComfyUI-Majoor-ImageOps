import type { ComfyNode } from "../../types.js";
import { findPlaybackSource } from "./video-playback.js";

type Surface = { wrapper: HTMLDivElement; video: HTMLVideoElement; source: HTMLVideoElement; background: string; cleanup: () => void };
const surfaces = new WeakMap<ComfyNode, Surface>();

/** Keep video playback in the browser compositor; canvas only draws the editor overlay. */
export function placeVideoSurface(node: ComfyNode, rect: { x: number; y: number; width: number; height: number }, canvasSize: number): boolean {
  const state = node.__imageops_state;
  const root = state?.previewRoot;
  const canvas = state?.canvas;
  const source = findPlaybackSource(node)?.video;
  if (!root || !canvas || !source || source.readyState < 2) {
    hideVideoSurface(node);
    return false;
  }
  let surface = surfaces.get(node);
  if (surface?.source !== source) {
    const background = surface?.background ?? canvas.style.background;
    surface?.cleanup();
    surface?.wrapper.remove();
    const wrapper = document.createElement("div");
    wrapper.style.cssText = "position:absolute;overflow:hidden;pointer-events:none;z-index:0";
    const video = document.createElement("video");
    video.style.cssText = "width:100%;height:100%;display:block;object-fit:fill";
    video.muted = true; video.loop = source.loop; video.playsInline = true;
    video.src = source.currentSrc || source.src;
    wrapper.appendChild(video); root.prepend(wrapper);
    root.style.position = "relative";
    canvas.style.position = "relative"; canvas.style.zIndex = "1";
    const synchronize = () => {
      if (wrapper.style.display === "none") { video.pause(); return; }
      const tolerance = source.paused || source.seeking ? 0.001 : 0.25;
      if (video.readyState >= 1 && Math.abs(video.currentTime - source.currentTime) > tolerance) video.currentTime = source.currentTime;
      if (source.paused) video.pause();
      else if (video.paused) void video.play().catch(() => {});
    };
    const events = ["play", "pause", "seeking", "seeked", "timeupdate", "emptied"];
    for (const event of events) source.addEventListener(event, synchronize);
    video.addEventListener("loadedmetadata", synchronize, { once: true });
    const cleanup = () => {
      for (const event of events) source.removeEventListener(event, synchronize);
      video.pause(); video.removeAttribute("src"); video.load(); wrapper.remove();
      canvas.style.background = background;
      surfaces.delete(node);
    };
    state?._abortController?.signal.addEventListener("abort", cleanup, { once: true });
    surface = { wrapper, video, source, background, cleanup }; surfaces.set(node, surface);
    synchronize();
  }
  if (!surface) return false;
  canvas.style.background = "transparent";
  if (surface.video.src !== (source.currentSrc || source.src)) surface.video.src = source.currentSrc || source.src;
  const sx = canvas.clientWidth / canvasSize, sy = canvas.clientHeight / canvasSize;
  Object.assign(surface.wrapper.style, {
    display: "block", left: `${canvas.offsetLeft + rect.x * sx}px`, top: `${canvas.offsetTop + rect.y * sy}px`,
    width: `${rect.width * sx}px`, height: `${rect.height * sy}px`,
  });
  if (!source.paused && surface.video.paused) void surface.video.play().catch(() => {});
  return true;
}

export function hideVideoSurface(node: ComfyNode): void {
  const surface = surfaces.get(node);
  if (surface) {
    surface.wrapper.style.display = "none"; surface.video.pause();
    const canvas = node.__imageops_state?.canvas;
    if (canvas) canvas.style.background = surface.background;
  }
}
