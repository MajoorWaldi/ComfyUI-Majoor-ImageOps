// Renderer (recursive, supports interop) (v6)
import type { AdapterRegistry, ComfyAPI, ComfyNode, RenderContext, RenderInputInfo, RenderResult, SourceFrame } from "../../types.js";
import { isImageOpsClass } from "../shared/classes.js";
import { findTimeline, isTimelineNode, timelineClock } from "../shared/timeline-clock.js";
import { ensureBitmap, ensureImageElement, ensureVideoFrameCanvas, fitWithinMaxSize, hasProxyScale, makeViewUrl, proxyScale, renderImageSourceToCanvas, renderVideoFrame, setProxyScale } from "../source.js";
import { runVersion } from "../shared/run-pictures.js";
import { getUpstreamVideoTiming } from "./video.js";
import { detectSource, detectSourceUpstream, getInputLink, getInputOriginSlot, getUpstreamNode } from "./graph.js";
import { mediaInputIndex } from "../shared/video-edit.js";

interface RendererConfig {
  api: ComfyAPI;
  registry: AdapterRegistry;
  canvasSize: number;
}

interface Renderer {
  /** `still` renders the exact frame, for pictures that do not follow the playback. */
  render(node: ComfyNode, tick?: number, outputSlot?: number | null, canvasSizeOverride?: number, still?: boolean): Promise<RenderResult>;
  isLive(node: ComfyNode | null): boolean;
}

export function buildRenderer({ api, registry, canvasSize }: RendererConfig): Renderer {
  const MAX_RECURSION = 64;

  function hashString(value: string): string {
    let hash = 2166136261;
    for (let index = 0; index < value.length; index++) {
      hash ^= value.charCodeAt(index);
      hash = Math.imul(hash, 16777619);
    }
    return (hash >>> 0).toString(16);
  }

  function getNativePreviewElement(node: ComfyNode, frame?: number): HTMLImageElement | HTMLVideoElement | HTMLCanvasElement | null {
    const imgs = node?.imgs;
    if (!Array.isArray(imgs) || imgs.length === 0) return null;
    const index = frame ?? (typeof node.imageIndex === "number" ? node.imageIndex : imgs.length - 1);
    return imgs[Math.max(0, Math.min(imgs.length - 1, index))] ?? imgs[imgs.length - 1] ?? null;
  }

  async function renderFromNativePreview(node: ComfyNode, previewSize: number, frame?: number): Promise<HTMLCanvasElement | null> {
    if (isImageOpsClass(node?.comfyClass)) return null;

    const media = getNativePreviewElement(node, frame);
    if (!media) return null;

      if (media instanceof HTMLVideoElement) {
        if (media.readyState < 2) {
          try { await media.play(); } catch {}
          if (media.readyState < 2) return null;
        }
        const dims = fitWithinMaxSize(media.videoWidth || 1, media.videoHeight || 1, previewSize);
        return renderImageSourceToCanvas(node, media, dims.width, dims.height, "nativeCanvas");
      }

    if (media instanceof HTMLImageElement) {
      if (!media.complete) {
        try { await media.decode?.(); } catch {}
        if (!media.complete) return null;
      }
      const dims = fitWithinMaxSize(media.naturalWidth || media.width || 1, media.naturalHeight || media.height || 1, previewSize);
      return renderImageSourceToCanvas(node, media, dims.width, dims.height, "nativeCanvas");
    }

    if (media instanceof HTMLCanvasElement) {
      const dims = fitWithinMaxSize(media.width || 1, media.height || 1, previewSize);
      return renderImageSourceToCanvas(node, media, dims.width, dims.height, "nativeCanvas");
    }

    return null;
  }

  function makePlaceholderCanvas(): HTMLCanvasElement {
    const canvas = document.createElement("canvas");
    canvas.width = 1;
    canvas.height = 1;
    return canvas;
  }

  const STATIC_CACHE_MAX = 16;

  function getPersistentStaticCache(node: ComfyNode): Map<string, HTMLCanvasElement> {
    node.__imageops_media ??= {};
    node.__imageops_media.staticRenderCache ??= new Map<string, HTMLCanvasElement>();
    return node.__imageops_media.staticRenderCache;
  }

  function pruneStaticCache(cache: Map<string, HTMLCanvasElement>): void {
    while (cache.size > STATIC_CACHE_MAX) {
      const oldest = cache.keys().next().value;
      if (oldest !== undefined) cache.delete(oldest);
    }
  }

  async function render(node: ComfyNode, tick: number = 0, outputSlot: number | null = null, canvasSizeOverride?: number, still = false): Promise<RenderResult> {
    const timeline = findTimeline(node);
    const ctx: RenderContext = { api, canvasSize: canvasSizeOverride ?? canvasSize, tick, cache: new Map(), visited: new Set() };
    if (timeline) ctx.transport = { owner: timeline.id, playing: !still && timelineClock(timeline).playing };
    else if (still) ctx.source = { frame: tick, fps: getUpstreamVideoTiming(node, mediaInputIndex(node)).fps || 24, rate: 0, key: `still/${node.id}` };
    const canvas = await renderNode(node, ctx, outputSlot);
    // An adapter that declares itself unsupported for this node (or has no
    // registered adapter at all) is only ever a passthrough of the first
    // input, not a preview of this node's own transform.
    const adapter = registry.pick(node);
    const unsupported = isImageOpsClass(node?.comfyClass) && (!adapter || adapter.previewSupport?.(node) === "unsupported");
    return { canvas, unsupported };
  }

  /** True when the browser can compute the picture of a node, false when a node on the way needs a run. */
  function isLive(node: ComfyNode | null, depth = 0): boolean {
    if (!node || depth > MAX_RECURSION) return false;
    if (detectSource(node) || (!isImageOpsClass(node.comfyClass) && node.imgs?.length)) return true;
    const adapter = registry.pick(node);
    if (!adapter) return node.type === "Reroute" && isLive(getUpstreamNode(node, 0), depth + 1);
    if (adapter.previewSupport?.(node) === "unsupported") return false;
    const count = typeof adapter.inputs === "function" ? adapter.inputs(node) : adapter.inputs ?? 1;
    const indexes = typeof adapter.inputIndexes === "function" ? adapter.inputIndexes(node) : adapter.inputIndexes ?? [];
    return (indexes.length > 0 ? indexes : [...Array(count).keys()]).every((index) => !getInputLink(node, index) || isLive(getUpstreamNode(node, index), depth + 1));
  }

  async function renderNode(node: ComfyNode | null, ctx: RenderContext, outputSlot: number | null): Promise<HTMLCanvasElement | null> {
    if (!node) return null;
    if (ctx.visited.has(node.id)) return null;
    if (ctx.visited.size > MAX_RECURSION) return null;
    ctx.visited.add(node.id);

    const sig = `${ctx.canvasSize}|${runVersion()}|${signature(node, ctx.tick, outputSlot)}`;
    const upstreamSource = ctx.tick === 0 ? detectSourceUpstream(node) : null;
    // A timeline shows many frames through one canvas, so the first one cannot be kept.
    const cacheStatic = !ctx.source && !isTimelineNode(node) && ctx.tick === 0 && upstreamSource?.kind !== "video" && !upstreamSource?.animated;

    if (ctx.cache.has(sig)) {
      ctx.visited.delete(node.id);
      return ctx.cache.get(sig)!;
    }
    if (cacheStatic) {
      const persistent = getPersistentStaticCache(node);
      const cached = persistent.get(sig);
      if (cached) {
        ctx.cache.set(sig, cached);
        ctx.visited.delete(node.id);
        return cached;
      }
    }

    // source node?
    const src = detectSource(node);
    if (src) {
      const url = makeViewUrl(ctx.api, src.value);
      if (!url) { ctx.visited.delete(node.id); return null; }
      let c: HTMLCanvasElement | null = null;

      if (src.kind === "image" && src.animated) {
        const img = await ensureImageElement(node, url);
        if (!img) { ctx.visited.delete(node.id); return null; }
        const dims = fitWithinMaxSize(img.naturalWidth || img.width || 1, img.naturalHeight || img.height || 1, ctx.canvasSize);
        c = renderImageSourceToCanvas(node, img, dims.width, dims.height, "animatedImageCanvas");
      } else if (src.kind === "image") {
        const bmp = await ensureBitmap(node, url);
        if (!bmp) { ctx.visited.delete(node.id); return null; }
        const dims = fitWithinMaxSize(bmp.width || 1, bmp.height || 1, ctx.canvasSize);
        c = renderImageSourceToCanvas(node, bmp, dims.width, dims.height, "imageCanvas");
      } else {
        c = ctx.source
          ? await renderVideoFrame(node, url, ctx.canvasSize, ctx.source)
          : await ensureVideoFrameCanvas(node, url, ctx.canvasSize, ctx.tick);
      }

      if (!c) { ctx.visited.delete(node.id); return null; }
      ctx.cache.set(sig, c);
      if (cacheStatic) {
        const persistent = getPersistentStaticCache(node);
        persistent.clear();
        persistent.set(sig, c);
        pruneStaticCache(persistent);
      }
      ctx.visited.delete(node.id);
      return c;
    }

    const nativePreview = await renderFromNativePreview(node, ctx.canvasSize, ctx.source?.frame);
    if (nativePreview) {
      ctx.cache.set(sig, nativePreview);
      if (cacheStatic) {
        const persistent = getPersistentStaticCache(node);
        persistent.clear();
        persistent.set(sig, nativePreview);
        pruneStaticCache(persistent);
      }
      ctx.visited.delete(node.id);
      return nativePreview;
    }

    const adapter = registry.pick(node);
    const adapterInputIndexes = adapter
      ? ((typeof adapter.inputIndexes === "function")
        ? adapter.inputIndexes(node)
        : (adapter.inputIndexes ?? []))
      : [];
    const resolvedIndexes = adapterInputIndexes.length > 0
      ? adapterInputIndexes
      : [...Array(adapter ? ((typeof adapter.inputs === "function") ? adapter.inputs(node) : (adapter.inputs ?? 1)) : 1).keys()];
    if (!adapter) {
      const primaryInputIndex = resolvedIndexes[0] ?? 0;
      const primary = await renderNode(getUpstreamNode(node, primaryInputIndex), ctx, getInputOriginSlot(node, primaryInputIndex));
      ctx.visited.delete(node.id);
      return primary;
    }

    const renderInputAt = async (inputIndex: number, source: SourceFrame): Promise<HTMLCanvasElement | null> => {
      const key = ctx.source?.key ?? `${ctx.transport?.owner}/${node.id}`;
      return await renderNode(getUpstreamNode(node, inputIndex), {
        ...ctx,
        tick: source.frame,
        cache: new Map(),
        visited: new Set([node.id]),
        source: { ...source, key: source.lane == null ? key : `${key}:${source.lane}`, rate: source.rate * (ctx.source?.rate ?? Number(ctx.transport?.playing)) },
      }, getInputOriginSlot(node, inputIndex));
    };

    const rendersInputs = adapter.rendersInputs?.(node) ?? false;
    if (resolvedIndexes.length === 0 || rendersInputs) {
      const out = document.createElement("canvas");
      out.width = 1;
      out.height = 1;
      const octx = out.getContext("2d");
      if (!octx) { ctx.visited.delete(node.id); return null; }
      let adapted: HTMLCanvasElement | void | null | undefined = out;
      try {
        adapted = await adapter.apply({ node, ctx: octx, canvasSize: ctx.canvasSize, inputs: [], outputSlot, tick: ctx.tick, renderInputAt });
      } catch (err) {
        console.warn(`[ImageOps] adapter '${(adapter as any)?.name ?? node.comfyClass}' threw — falling back to placeholder.`, err);
        adapted = out;
      }
      const result = adapted instanceof HTMLCanvasElement ? adapted : out;
      if (rendersInputs) {
        ctx.visited.delete(node.id);
        return adapted ? result : null;
      }
      ctx.cache.set(sig, result);
      if (cacheStatic) {
        const persistent = getPersistentStaticCache(node);
        persistent.clear();
        persistent.set(sig, result);
        pruneStaticCache(persistent);
      }
      ctx.visited.delete(node.id);
      return result;
    }

    const primaryInputIndex = resolvedIndexes[0] ?? 0;
    const primary = await renderNode(getUpstreamNode(node, primaryInputIndex), ctx, getInputOriginSlot(node, primaryInputIndex)) ?? (adapter.acceptsMissing?.(node) ? makePlaceholderCanvas() : null);

    // Sync secondary video sources to the primary video's currentTime so that
    // multi-input nodes (Merge, Comp, etc.) display temporally aligned frames.
    // Videos play independently in the browser; without this, their clocks drift.
    if (resolvedIndexes.length > 1 && !ctx.source) {
      const primaryUp = getUpstreamNode(node, primaryInputIndex);
      const primaryVid = (primaryUp as any)?.__imageops_media?.videoEl as HTMLVideoElement | undefined;
      if (primaryVid && primaryVid.readyState >= 2 && Number.isFinite(primaryVid.currentTime)) {
        const refTime = primaryVid.currentTime;
        for (let si = 1; si < resolvedIndexes.length; si++) {
          const secUp = getUpstreamNode(node, resolvedIndexes[si]);
          const secVid = (secUp as any)?.__imageops_media?.videoEl as HTMLVideoElement | undefined;
          if (
            secVid &&
            secVid !== primaryVid &&
            secVid.readyState >= 2 &&
            Number.isFinite(secVid.duration) &&
            secVid.duration > 0
          ) {
            // Wrap refTime within the secondary video's duration so seeking stays valid.
            const target = refTime % secVid.duration;
            if (Math.abs(secVid.currentTime - target) > 0.05) {
              try { secVid.currentTime = target; } catch {}
            }
          }
        }
      }
    }

    // gather inputs
    if (!primary) { ctx.visited.delete(node.id); return null; }

    const inputs: HTMLCanvasElement[] = [];
    const inputInfos: RenderInputInfo[] = [];
    for (let i = 0; i < resolvedIndexes.length; i++) {
      const inputIndex = resolvedIndexes[i];
      const up = getUpstreamNode(node, inputIndex);
      const originSlot = getInputOriginSlot(node, inputIndex);
      if (i === 0 && !up) {
        ctx.visited.delete(node.id);
        return primary;
      }
      if (i === 0 && inputIndex === primaryInputIndex && primary) {
        inputs.push(primary);
        inputInfos.push({ canvas: primary, inputIndex, originSlot, upstreamNode: up });
        continue;
      }
      const c = await renderNode(up, ctx, originSlot);
      if (!c) {
        if (up) {
          const placeholder = makePlaceholderCanvas();
          inputs.push(placeholder);
          inputInfos.push({ canvas: placeholder, inputIndex, originSlot, upstreamNode: up });
          continue;
        }
        ctx.cache.set(sig, primary);
        ctx.visited.delete(node.id);
        return primary;
      }
      inputs.push(c);
      inputInfos.push({ canvas: c, inputIndex, originSlot, upstreamNode: up });
    }

    // work canvas is copy of first input
    if (inputs.length === 0) {
      ctx.cache.set(sig, primary);
      ctx.visited.delete(node.id);
      return primary;
    }
    const out = document.createElement("canvas");
    out.width = primary.width;
    out.height = primary.height;
    const octx = out.getContext("2d");
    if (!octx) { ctx.visited.delete(node.id); return null; }
    octx.drawImage(inputs[0], 0, 0);

    let adapted: HTMLCanvasElement | void | null | undefined = out;
    try {
      adapted = await adapter.apply({ node, ctx: octx, canvasSize: ctx.canvasSize, inputs, inputInfos, outputSlot, tick: ctx.tick, isLive: (inputIndex) => isLive(getUpstreamNode(node, inputIndex)) });
    } catch (err) {
      // A failing adapter must never bubble up and break the whole preview chain.
      // Fall back to the first input (passthrough) so downstream nodes still render.
      console.warn(`[ImageOps] adapter '${(adapter as any)?.name ?? node.comfyClass}' threw — passthrough first input.`, err);
      adapted = inputs[0] ?? out;
    }
    const result = adapted instanceof HTMLCanvasElement ? adapted : out;
    if (!hasProxyScale(result)) setProxyScale(result, proxyScale(primary));

    ctx.cache.set(sig, result);
    if (cacheStatic) {
      const persistent = getPersistentStaticCache(node);
      persistent.clear();
      persistent.set(sig, result);
      pruneStaticCache(persistent);
    }
    ctx.visited.delete(node.id);
    return result;
  }

  function signature(node: ComfyNode, tick: number, outputSlot: number | null): string {
    const parts: (string | number)[] = [node.id, String(node.comfyClass ?? ""), tick, outputSlot ?? -1];
    for (const input of (node.inputs ?? [])) {
      const inp = input as any;
      const linkId = inp?.link ?? null;
      parts.push(`in:${inp?.name ?? ""}:${linkId ?? "null"}`);
      // For connected STRING inputs, fold the upstream widget value into the signature
      // so that typing in a connected node (e.g. Text Multiline) invalidates the cache.
      if (inp?.type === "STRING" && linkId != null) {
        const linkData = (node as any)?.graph?.links?.[linkId];
        if (linkData) {
          const upNode = (node as any)?.graph?.getNodeById?.(linkData.origin_id);
          const upWidget = ((upNode as any)?.widgets ?? []).find((w: any) => typeof w?.value === "string");
          if (upWidget) {
            const v = String(upWidget.value);
            parts.push(v.length > 120 ? `cstr:${v.length}:${hashString(v)}` : `cstr:${v}`);
          }
        }
      }
    }
    for (const w of (node.widgets ?? [])) {
      const v = w?.value;
      if (v == null) continue;
      if (w.name === "video_edit" && typeof v === "object") parts.push(`video_edit:${JSON.stringify(v)}`);
      if (typeof v === "string" || typeof v === "number" || typeof v === "boolean") {
        if (typeof v === "string" && v.length > 120) {
          parts.push(`${w.name}:str:${v.length}:${hashString(v)}`);
        } else {
          parts.push(`${w.name}:${v}`);
        }
      }
    }
    return parts.join("|");
  }
  return { render, isLive };
}

export function getImageData(ctx: CanvasRenderingContext2D, W: number, H: number): ImageData {
    return ctx.getImageData(0,0,W,H);
}

export function putImageData(ctx: CanvasRenderingContext2D, img: ImageData): void {
    ctx.putImageData(img,0,0);
}

export function getCanvasDimensions(ctx: CanvasRenderingContext2D): { width: number; height: number } {
    return {
    width: Math.max(1, ctx.canvas.width || 1),
    height: Math.max(1, ctx.canvas.height || 1),
    };
}

export function makeCanvas(width: number, height: number): HTMLCanvasElement {
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(width));
    canvas.height = Math.max(1, Math.round(height));
    return canvas;
}

export function applyEffectToCanvas(source: HTMLCanvasElement, effect: (ctx: CanvasRenderingContext2D, width: number, height: number) => HTMLCanvasElement | void): HTMLCanvasElement {
    const output = makeCanvas(source.width || 1, source.height || 1);
    const copyCtx = output.getContext("2d", { willReadFrequently: true })!;
    copyCtx.drawImage(source, 0, 0, output.width, output.height);
    const octx = output.getContext("2d", { willReadFrequently: true })!;
    const result = effect(octx, output.width, output.height);
    return result instanceof HTMLCanvasElement ? result : output;
}
