import { dropInterfaceWidgetValues } from "./shared/saved-widgets.js";
import { hideVideoSurface } from "./shared/video-surface.js";
import { findPlaybackSource, playbackFrameStamp } from "./shared/video-playback.js";
import { syncNativeVideoEdit, mediaInputIndex } from "./shared/video-edit.js";
// @ts-ignore
import { app } from "../../../scripts/app.js";
// @ts-ignore
import { api } from "../../../scripts/api.js";
import type {
    ComfyNode,
    ComfyNodeConstructor,
    CompInteractionContext,
    CropInteractionContext,
    DrawInteractionContext,
    DrawRenderSession,
    NodeInteractionContext,
    NodeState,
    ViewerInteractionContext,
} from "../types.js";
import { getCompSlots } from "./comp.js";
import { getPreviewConfig, invalidatePreviewConfig, setPreviewSettingReader } from "./config.js";
import { detectSourceUpstream, findDependents, getInputOriginSlot, getUpstreamNode, isGraphTooLarge } from "./core/graph.js";
import { getInputIndexByName, getNativePreviewImage, getUpstreamVideoFps } from "./core/media.js";
import { getNodeVideoTiming, storeClipTimings } from "./core/video.js";
import { buildRenderer } from "./core/renderer.js";
import { schedule, stopRAF } from "./core/scheduler.js";
import { attachInteractions as attachAppendInteractions, drawTimeline as drawAppendTimeline, syncAppendPanel } from "./interactions/append.js";
import { attachInteractions as attachColorCorrectInteractions } from "./interactions/color-correct.js";
import { attachCompControls, attachInteractions as attachCompInteractions } from "./interactions/comp.js";
import { attachInteractions as attachCornerPinInteractions } from "./interactions/corner-pin.js";
import { attachInteractions as attachCropInteractions } from "./interactions/crop.js";
import { attachDrawControls, attachInteractions as attachDrawInteractions, onDrawWidgetChanged } from "./interactions/draw.js";
import { attachInteractions as attachFrameRangeInteractions, drawTimeline as drawFrameRangeTimeline, syncFrameRangePanel } from "./interactions/frame-range.js";
import { attachInteractions as attachPadOutInteractions } from "./interactions/pad-out.js";
import { attachInteractions as attachRampInteractions } from "./interactions/ramp.js";
import { attachInteractions as attachRotoInteractions } from "./interactions/roto.js";
import { attachInteractions as attachTextInteractions } from "./interactions/text.js";
import { getInfoText as getAppendInfoText, isNode as isAppendNode } from "./nodes/append.js";
import { syncColorCorrectWidgets } from "./nodes/color-correct.js";
import {
    compCanvasToOutputPoint,
    ensureCompState,
    getCompHit,
    getCompInfoText,
    isNode as isCompNode,
    updateCompControls,
    updateSelectedCompLayer,
    writeCompLayerCorners,
} from "./nodes/comp.js";
import { getConstantInfoText, isNode as isConstantNode, syncConstantWidgets } from "./nodes/constant.js";
import { getCornerPinInfoText, isNode as isCornerPinNode } from "./nodes/corner-pin.js";
import { getRotoInfoText, getRotoState, isNode as isRotoNode, syncRotoControls } from "./nodes/roto.js";
import { getCropInfoText, isNode as isCropNode, setCropOutputDimensions, syncCropWidgets } from "./nodes/crop.js";
import {
    cloneCanvas,
    drawPointerDynamics,
    ensureDrawCanvasSize,
    ensureDrawInteractionReady,
    paintDrawSegment,
    popDrawUndoSnapshot,
    pushDrawUndoSnapshot,
    renderDrawNode,
    renderMaskInputForComp,
    restoreCanvas,
    setDrawBrushSize
} from "./nodes/draw-renderer.js";
import { isNode as isDrawNode, syncDrawWidgets, updateDrawOverlayWidget } from "./nodes/draw.js";
import { getInfoText as getFrameRangeInfoText, isNode as isFrameRangeNode } from "./nodes/frame-range.js";
import { attachGrainControls, getGrainInfoText, isNode as isGrainNode, syncGrainWidgets } from "./nodes/grain.js";
import { attachCropStitchControls, getCropStitchInfoText, isNode as isCropStitchNode, stitchView, storeStitchRun, syncCropStitchWidgets } from "./nodes/crop-stitch.js";
import { attachKeyerControls, syncKeyerWidgets } from "./nodes/keyer.js";
import { applyPadOutTargetFormat, attachPadOutControls, getPadOutInfoText, hydratePadOutTargetFormat, isNode as isPadOutNode, syncPadOutWidgets } from "./nodes/pad-out.js";
import { attachInteractions as attachPreviewInteractions } from "./interactions/preview.js";
import { attachPreviewControls, getPreviewInfoText, isContactSheet, isNode as isPreviewNode, storeViewRun, syncPreviewWidgets, viewRun } from "./nodes/preview.js";
import { contactSheet, viewedOf } from "./ops/viewer.js";
import { loadRunPictures } from "./shared/run-pictures.js";
import { getRampInfoText, isNode as isRampNode } from "./nodes/ramp.js";
import { getTextInfoText, isNode as isTextNode } from "./nodes/text.js";
import { renderCompPreview } from "./ops.js";
import { attachProgressBus } from "./progress.js";
import { buildAdapterRegistry } from "./registry.js";
import { buildPreviewSettings } from "./settings.js";
import { findUpstreamProceduralNode, getProceduralFrameCount, getProceduralPlaybackFps, hasProceduralAnimation } from "./shared/animation.js";
import { blit, tryRenderNativePreview } from "./shared/bounds.js";
import { markCanvasDirty } from "./shared/canvas.js";
import { isImageOpsClass, resolveImageOpsClassName } from "./shared/classes.js";
import { noteFrame } from "./shared/fps-monitor.js";
import { attachPreviewNavigation } from "./shared/navigation.js";
import { ensurePreviewWidget } from "./shared/preview-widget.js";
import { animationTime, attachPlayback, holdPlayback, isPlaying, movingTimeline, seekPlayback, syncPlayback, trackPointer } from "./shared/playback.js";
import { isTimelineNode, timelineFrame } from "./shared/timeline-clock.js";
import { buildPreviewRenderKey, ensureState, getRenderCanvasSize, markPreviewInteraction, setInfo } from "./shared/state.js";
import { addControl, fitNodeHeight, resetNodeWidgetsToDefaults, setControl, showWidgets, widgetNumber, widgetString } from "./shared/widgets.js";
import { disposeMediaState, proxyScale, resolveNodeIntrinsicMediaSize } from "./source.js";

console.info("[ImageOps] LivePreview v6 loaded");

const SHEET_FRAMES = 16;
const SHEET_CELL = 320;
const EXT_NAME = "ImageOps.LivePreview.v6";
let extensionRegistered = false;

export function registerImageOpsLivePreview(): void {
  if (extensionRegistered) return;
  extensionRegistered = true;

  const cfg = getPreviewConfig();
  const canvasSize = cfg.canvasSize;
  const registry = buildAdapterRegistry();
  const renderer = buildRenderer({ api, registry, canvasSize });
  const progress = attachProgressBus(api);
  const session: DrawRenderSession = { renderer, progress, canvasSize };

  const nodeCtx: NodeInteractionContext = {
      schedule,
      markCanvasDirty,
      startLoopIfVideo(node) { startLoopIfVideo(node); },
      refreshDependents(node) { refreshDependents(node); },
      refreshPreviewOnly(node, delayMs = 0) {
        const st = ensureState(node);
        requestRender(st);
        markPreviewInteraction(node);
        markCanvasDirty();
        // A running loop draws the frame it is on.
        if (!st.rafId) schedule(node, () => renderNode(node, 0), delayMs);
      },
      refreshNode(node) {
        const st = ensureState(node);
      holdPlayback(node);
      requestRender(st);
      markPreviewInteraction(node);
      markCanvasDirty();
      schedule(node, () => {
        startLoopIfVideo(node);
        refreshDependents(node);
      }, 0);
    },
  };

  const cropCtx: CropInteractionContext = {
    ...nodeCtx,
    setCropOutputDimensions,
  };

  const viewerCtx: ViewerInteractionContext = {
    ...nodeCtx,
    seekFrame(node, frame) {
      seekPlayback(node, frame, tickRate(node));
      nodeCtx.refreshNode(node);
    },
  };

  const drawCtx: DrawInteractionContext = {
    ...nodeCtx,
    markPreviewInteraction,
    renderDrawNode: (node, tick) => renderDrawNode(node, tick, session),
    ensureDrawCanvasSize,
    cloneCanvas,
    restoreCanvas,
    pushDrawUndoSnapshot,
    popDrawUndoSnapshot,
    paintDrawSegment,
    ensureDrawInteractionReady: (node) => ensureDrawInteractionReady(node, session),
    drawPointerDynamics,
    setDrawBrushSize,
    updateDrawOverlayWidget,
  };

  const compCtx: CompInteractionContext = {
    ...nodeCtx,
    markPreviewInteraction,
    ensureCompState,
    updateCompControls,
    updateSelectedCompLayer,
    compCanvasToOutputPoint,
    getCompHit,
    writeCompLayerCorners,
  };

  type NodeControls = {
    /** Add the native controls and canvas handles. Runs again after a workflow is loaded. */
    attach?: (node: ComfyNode) => void;
    /** Refresh the controls and their visibility. */
    sync?: (node: ComfyNode, changedName?: string) => void;
    /** Clear the state that lives outside the widgets when Reset is pressed. */
    reset?: (node: ComfyNode) => void;
  };

  const syncFillColor = (node: ComfyNode): void => {
    showWidgets(node, { fill_color: widgetString(node, "fill_mode", "transparent") === "color" });
  };

  const nodeControls: Record<string, NodeControls> = {
    ImageOpsAppend: {
      attach: (node) => attachAppendInteractions(node, nodeCtx),
      sync: (node) => syncAppendPanel(node),
      reset: (node) => {
        const st = ensureState(node);
        st.clock = undefined;
        st.selectedClip = 0;
      },
    },
    ImageOpsColorAjust: {
      attach: (node) => attachColorCorrectInteractions(node, nodeCtx),
      sync: (node) => syncColorCorrectWidgets(node),
      reset: (node) => { ensureState(node).colorActiveZone = "global"; },
    },
    ImageOpsComp: {
      attach: (node) => {
        attachCompControls(node, compCtx);
        attachCompInteractions(node, compCtx);
      },
      sync: (node) => {
        ensureCompState(node);
        updateCompControls(node);
      },
      reset: (node) => { ensureState(node).compSelectedSlot = null; },
    },
    ImageOpsConstant: { sync: (node, changedName) => syncConstantWidgets(node, changedName) },
    ImageOpsCameraShake: { sync: syncFillColor },
    ImageOpsCornerPin: { attach: (node) => attachCornerPinInteractions(node, nodeCtx), sync: syncFillColor },
    ImageOpsCrop: {
      attach: (node) => attachCropInteractions(node, cropCtx),
      sync: (node, changedName) => syncCropWidgets(node, changedName),
      reset: (node) => {
        const st = ensureState(node);
        st.cropAspectRatio = null;
        st.cropDrag = null;
      },
    },
    ImageOpsCropStitch: { attach: (node) => attachCropStitchControls(node, nodeCtx), sync: syncCropStitchWidgets },
    ImageOpsDraw: {
      attach: (node) => {
        attachDrawControls(node, drawCtx);
        attachDrawInteractions(node, drawCtx);
      },
      sync: (node, changedName) => changedName ? onDrawWidgetChanged(node, drawCtx, changedName) : syncDrawWidgets(node),
      reset: (node) => {
        const st = ensureState(node);
        st.drawStroke = null;
        st.drawHover = null;
        st.drawCanvas = null;
        st.drawBaseCanvas = null;
        st.drawUndoStack = [];
        st.drawOverlayKey = null;
      },
    },
    ImageOpsFrameRange: {
      attach: (node) => attachFrameRangeInteractions(node, nodeCtx),
      sync: (node) => {
        syncNativeVideoEdit(node);
        syncFrameRangePanel(node);
      },
      reset: (node) => { ensureState(node).clock = undefined; },
    },
    ImageOpsGrain: { attach: attachGrainControls, sync: (node) => syncGrainWidgets(node) },
    ImageOpsKeyer: {
      attach: (node) => attachKeyerControls(node, nodeCtx),
      sync: (node) => syncKeyerWidgets(node),
      reset: (node) => { ensureState(node).keyerPicking = false; },
    },
    ImageOpsPadOut: {
      attach: (node) => {
        attachPadOutControls(node, nodeCtx);
        (ensureState(node) as any).padOutRatioHydrated = false;
        hydratePadOutTargetFormat(node);
        attachPadOutInteractions(node, nodeCtx);
      },
      sync: (node, changedName) => {
        if (changedName === "target_format") applyPadOutTargetFormat(node, widgetString(node, "target_format", "custom"));
        syncPadOutWidgets(node);
      },
    },
    ImageOpsPreview: {
      attach: (node) => {
        attachPreviewControls(node, viewerCtx);
        attachPreviewInteractions(node, viewerCtx);
      },
      sync: syncPreviewWidgets,
    },
    ImageOpsRamp: {
      attach: (node) => attachRampInteractions(node, nodeCtx),
      reset: (node) => { ensureState(node).rampDrag = null; },
    },
    ImageOpsRoto: { attach: (node) => attachRotoInteractions(node, nodeCtx), sync: (node) => syncRotoControls(node) },
    ImageOpsSpherize: {
      sync: (node) => {
        const mode = widgetString(node, "mode", "spherize");
        const lens = mode === "lens";
        const panorama = mode === "latlong" || mode === "unlatlong";
        const custom = widgetString(node, "size_mode", "from_input") !== "from_input";
        showWidgets(node, { strength: !lens, k1: lens, k2: lens, yaw: panorama, pitch: panorama, width: custom, height: custom });
      },
    },
    ImageOpsText: { attach: (node) => attachTextInteractions(node, nodeCtx) },
    ImageOpsTransform: { sync: syncFillColor },
  };

  /** Clip of the last run a Preview plays when the browser cannot compute its input. */
  function runClip(node: ComfyNode): { count: number; fps: number } | null {
    if (!isPreviewNode(node)) return null;
    const run = viewRun(node);
    const input = ["image", "mask"].map((name) => getInputIndexByName(node, name)).find((index) => index >= 0 && getUpstreamNode(node, index));
    return run && input != null && !renderer.isLive(getUpstreamNode(node, input)) ? { count: run.a.count, fps: run.fps } : null;
  }

  /** Rate at which the loop counts the frames of a preview that follows no timeline. */
  function tickRate(node: ComfyNode): number {
    const procedural = hasProceduralAnimation(node) ? node : findUpstreamProceduralNode(node);
    if (procedural) return getProceduralPlaybackFps(procedural) ?? 12;
    return getUpstreamVideoFps(node, mediaInputIndex(node)) || runClip(node)?.fps || 24;
  }

  /** The view of each frame a contact sheet holds, spread like frames_to_save in nodes/preview.py. */
  async function renderContactSheet(node: ComfyNode, first: HTMLCanvasElement): Promise<HTMLCanvasElement> {
    const { frameCount } = getPreviewFrameIndex(node, 0);
    const kept = Math.min(frameCount, SHEET_FRAMES);
    if (kept <= 1) return first;
    const frames: HTMLCanvasElement[] = [];
    for (let i = 0; i < kept; i++) {
      const { canvas } = await renderer.render(node, Math.floor(i * frameCount / kept), null, SHEET_CELL, true);
      if (canvas) frames.push(cloneCanvas(canvas)!);
    }
    return contactSheet(frames);
  }

  function getPrimaryOverlaySourceNode(node: ComfyNode): ComfyNode | null {
    if (isTimelineNode(node)) return node;

    const adapter = registry.pick(node);
    const adapterInputIndexes = adapter
      ? ((typeof adapter.inputIndexes === "function")
        ? adapter.inputIndexes(node)
        : (adapter.inputIndexes ?? []))
      : [];
    const resolvedIndexes = adapterInputIndexes.length > 0
      ? adapterInputIndexes
      : (node.inputs ?? [])
        .map((input, index) => ((input?.link ?? null) != null ? index : -1))
        .filter((index) => index >= 0);

    for (const inputIndex of resolvedIndexes) {
      const upstream = getUpstreamNode(node, inputIndex);
      if (upstream) return upstream;
    }

    return null;
  }

  function getPreviewFrameIndex(node: ComfyNode, tick: number): { frameIndex: number; frameCount: number } {
    const frameIndex = Math.max(0, Math.round(tick || 0));
    const overlayFrameCount = runClip(node)?.count ?? getNodeVideoTiming((!isPreviewNode(node) && getPrimaryOverlaySourceNode(node)) || node, { allowSingleImagePreview: true }).frameCount;
    return {
      frameIndex: overlayFrameCount > 0 ? frameIndex % overlayFrameCount : frameIndex,
      frameCount: Math.max(1, overlayFrameCount),
    };
  }

  /** Draw the current frame again, also when a render of its previous state is under way. */
  function requestRender(st: NodeState): void {
    st.nativeDirty = true;
    if (st.renderInFlight) st.queuedRenderTick ??= st.loopTick ?? 0;
  }

  /** Take the pictures a run left for this preview. */
  function readRun(node: ComfyNode, output: any): void {
    if (output?.imageops_stitch?.[0]) storeStitchRun(node, api, output.imageops_stitch[0]);
    else if (output?.imageops_view?.[0]) {
      storeViewRun(node, api, output.imageops_view[0]);
      // For Open Image and Save Image in the menu of the node.
      node.imgs = loadRunPictures(api, { count: output.images.length, files: output.images }).images;
      node.imageIndex = 0;
    } else return;
    refreshDependents(node);
  }

  /** The frontend keeps the outputs through an undo or a change of workflow, but gives them to no node. */
  function restoreRun(node: ComfyNode, st: NodeState): void {
    if (st.viewRun || st.stitchRun || !(isPreviewNode(node) || isCropStitchNode(node))) return;
    const { graph } = node;
    readRun(node, app.nodeOutputs?.[graph?.isRootGraph === false ? `${graph.id}:${node.id}` : String(node.id)]);
  }

  function renderNode(node: ComfyNode, tick: number = 0): void {
    const st = ensurePreviewWidget(node, progress, canvasSize);
    if (!st) return;
    restoreRun(node, st);
    const frame = getPreviewFrameIndex(node, tick);
    st.previewFrameIndex = frame.frameIndex;
    st.previewFrameCount = frame.frameCount;
    const renderCanvasSize = getRenderCanvasSize(st);
    const renderKey = buildPreviewRenderKey(node, tick, st, renderCanvasSize);

    if (!st.nativeDirty && st.lastKey === renderKey && st.lastRenderTick === tick) {
      return;
    }

    if (st.renderInFlight) {
      st.queuedRenderTick = tick;
      return;
    }

    const finishRender = (): void => {
      st.renderInFlight = false;
      const queuedTick = st.queuedRenderTick;
      st.queuedRenderTick = null;
      if (queuedTick != null) {
        renderNode(node, queuedTick);
      }
    };

    const commitRender = (): void => {
      if (isAppendNode(node)) drawAppendTimeline(node);
      if (isFrameRangeNode(node)) drawFrameRangeTimeline(node);
      st.lastKey = st.queuedRenderTick == null ? renderKey : null;
      st.lastRenderTick = tick;
      st.nativeDirty = false;
      // Editing renders at a lower resolution: come back to the full one once it stops.
      const remaining = (st.interactionUntil ?? 0) - performance.now();
      clearTimeout(st.settleTimer);
      if (remaining > 0 && st.rafId == null) st.settleTimer = setTimeout(() => renderNode(node, tick), remaining + 20);
    };

    const failRender = (message: string, error: unknown): void => {
      setInfo(st, message);
      console.warn("[ImageOps] render error", error);
      // Commit the failed render key so the next RAF tick does not immediately
      // retry the same state - prevents a spin-on-error loop.
      commitRender();
      finishRender();
    };

    st.renderInFlight = true;

    if (isDrawNode(node)) {
      if (isGraphTooLarge(node?.graph, cfg.maxGraphNodes)) {
        setInfo(st, "Live preview disabled: graph too large");
        stopRAF(st);
        finishRender();
        return;
      }

      renderDrawNode(node, tick, session).then(() => {
        commitRender();
        finishRender();
      }).catch((err) => {
        failRender("Paint preview error (check console)", err);
      });
      return;
    }

    if (isCropNode(node)) {
      if (isGraphTooLarge(node?.graph, cfg.maxGraphNodes)) {
        setInfo(st, "Live preview disabled: graph too large");
        st.cropGeometry = null;
        stopRAF(st);
        finishRender();
        return;
      }

      const upstream = getUpstreamNode(node, mediaInputIndex(node));
      if (!upstream) {
        setInfo(st, "Live preview: connect a supported loader/chain");
        st.cropGeometry = null;
        finishRender();
        return;
      }

      renderer.render(upstream, tick, getInputOriginSlot(node, mediaInputIndex(node)), renderCanvasSize).then(result => {
        if (!result?.canvas) {
          setInfo(st, "Live preview: connect a supported loader/chain");
          st.cropGeometry = null;
          finishRender();
          return;
        }
        const sourceSize = resolveNodeIntrinsicMediaSize(upstream, result.canvas);
        blit(node, st, result.canvas, renderCanvasSize, sourceSize.width, sourceSize.height);
        setInfo(st, getCropInfoText(node));
        commitRender();
        finishRender();
      }).catch(err => {
        st.cropGeometry = null;
        failRender("Live preview error (check console)", err);
      });
      return;
    }

    if (isPadOutNode(node)) {
      const upstream = getUpstreamNode(node, mediaInputIndex(node));
      if (!upstream) { setInfo(st, "Connect an image or video"); finishRender(); return; }
      renderer.render(upstream, tick, getInputOriginSlot(node, mediaInputIndex(node)), renderCanvasSize).then(result => {
        if (result?.canvas) {
          const size = resolveNodeIntrinsicMediaSize(upstream, result.canvas);
          st.padOutSourceWidth = size.width;
          st.padOutSourceHeight = size.height;
          blit(node, st, result.canvas, renderCanvasSize, size.width, size.height);
          setInfo(st, getPadOutInfoText(node, size.width, size.height));
          syncPadOutWidgets(node);
        }
        commitRender(); finishRender();
      }).catch(error => failRender("Pad Out preview error", error));
      return;
    }

    if (isCompNode(node)) {
      if (isGraphTooLarge(node?.graph, cfg.maxGraphNodes)) {
        setInfo(st, "Live preview disabled: graph too large");
        st.compLayers = [];
        stopRAF(st);
        finishRender();
        return;
      }

      const slots = getCompSlots(node);
      Promise.all(slots.map(async (slot) => {
        const upstream = getUpstreamNode(node, slot.inputIndex);
        if (!upstream) return null;
        const result = await renderer.render(upstream, tick, getInputOriginSlot(node, slot.inputIndex), renderCanvasSize);
        if (!result?.canvas) return null;
        const sourceSize = resolveNodeIntrinsicMediaSize(upstream, result.canvas);
        let mask: HTMLCanvasElement | null = null;
        if (slot.maskInputIndex != null && (node.inputs?.[slot.maskInputIndex]?.link ?? null) != null) {
          mask = await renderMaskInputForComp(node, slot.maskInputIndex, tick, session);
        }
        return { slot: slot.slot, layerNumber: slot.layerNumber, inputIndex: slot.inputIndex, image: result.canvas, mask, sourceWidth: sourceSize.width, sourceHeight: sourceSize.height };
      })).then((resolved) => {
        const ordered = resolved.filter((entry): entry is { slot: string; layerNumber: number; inputIndex: number; image: HTMLCanvasElement; mask: HTMLCanvasElement | null; sourceWidth: number; sourceHeight: number } => !!entry);
        if (ordered.length === 0) {
          setInfo(st, "Comp preview: connect at least one layer");
          st.compLayers = [];
          st.compOutputWidth = Math.max(1, Math.round(widgetNumber(node, "width", 1024)));
          st.compOutputHeight = Math.max(1, Math.round(widgetNumber(node, "height", 1024)));
          updateCompControls(node);
          commitRender();
          finishRender();
          return;
        }
        const rendered = renderCompPreview(node, ordered);
        st.compLayers = rendered.layers;
        st.compOutputWidth = rendered.canvas.width || 1;
        st.compOutputHeight = rendered.canvas.height || 1;
        blit(node, st, rendered.canvas, renderCanvasSize);
        setInfo(st, getCompInfoText(node, ordered.length, slots.length, st.compOutputWidth, st.compOutputHeight));
        updateCompControls(node);
        commitRender();
        finishRender();
      }).catch((err) => {
        failRender("Comp preview error (check console)", err);
        st.compLayers = [];
      });
      return;
    }

    if (!isPreviewNode(node) && tryRenderNativePreview(node, st, renderCanvasSize)) {
      commitRender();
      finishRender();
      return;
    }

    if (isGraphTooLarge(node?.graph, cfg.maxGraphNodes)) {
      setInfo(st, "Live preview disabled: graph too large");
      stopRAF(st);
      finishRender();
      return;
    }

    renderer.render(node, tick, null, renderCanvasSize).then(async (result) => {
      if (!result?.canvas) {
        if (isPreviewNode(node)) st.viewed = null;
        setInfo(st, isPreviewNode(node) ? getPreviewInfoText(node) : "Live preview: connect a supported loader/chain");
        finishRender();
        return;
      }
      let shown = (isCropStitchNode(node) && stitchView(node)) || result.canvas;
      const scale = isTimelineNode(node) || isPreviewNode(node) ? proxyScale(shown) : 1;
      let sourceWidth = Math.round(shown.width / scale) || 1;
      let sourceHeight = Math.round(shown.height / scale) || 1;
      const primaryUpstream = getUpstreamNode(node, mediaInputIndex(node));
      if (primaryUpstream && (isCornerPinNode(node) || isPadOutNode(node) || isRotoNode(node))) {
        const upstreamSize = resolveNodeIntrinsicMediaSize(primaryUpstream, result.canvas);
        if (isPadOutNode(node)) {
          const padLeft = Math.max(0, Math.round(widgetNumber(node, "pad_left", 0)));
          const padTop = Math.max(0, Math.round(widgetNumber(node, "pad_top", 0)));
          const padRight = Math.max(0, Math.round(widgetNumber(node, "pad_right", 0)));
          const padBottom = Math.max(0, Math.round(widgetNumber(node, "pad_bottom", 0)));
          sourceWidth = upstreamSize.width + padLeft + padRight;
          sourceHeight = upstreamSize.height + padTop + padBottom;
        } else {
          sourceWidth = upstreamSize.width;
          sourceHeight = upstreamSize.height;
        }
      }
      if (isPreviewNode(node)) {
        st.viewed = viewedOf(shown);
        if (isContactSheet(node)) {
          shown = await renderContactSheet(node, shown);
          st.viewed = st.viewed && { ...st.viewed, view: "a" };
          [sourceWidth, sourceHeight] = [shown.width, shown.height];
        }
      }
      blit(node, st, shown, renderCanvasSize, sourceWidth, sourceHeight);
      if (isPreviewNode(node)) {
        setInfo(st, getPreviewInfoText(node));
      } else if (result.unsupported) {
        setInfo(st, "No live preview for this node - showing its input; run the queue to see the real result");
      } else if (isCornerPinNode(node)) {
        setInfo(st, getCornerPinInfoText(node, sourceWidth, sourceHeight));
      } else if (isRotoNode(node)) {
        setInfo(st, getRotoInfoText(node, sourceWidth, sourceHeight));
        syncRotoControls(node);
      } else if (isTextNode(node)) {
        setInfo(st, getTextInfoText(node));
      } else if (isAppendNode(node)) {
        setInfo(st, getAppendInfoText(node));
      } else if (isFrameRangeNode(node)) {
        setInfo(st, getFrameRangeInfoText(node));
      } else if (isRampNode(node)) {
        setInfo(st, getRampInfoText(node));
      } else if (isGrainNode(node)) {
        setInfo(st, getGrainInfoText(node));
      } else if (isConstantNode(node)) {
        setInfo(st, getConstantInfoText(node));
      } else if (isCropStitchNode(node)) {
        setInfo(st, getCropStitchInfoText(node));
      } else if (isPadOutNode(node)) {
        setInfo(st, getPadOutInfoText(node, sourceWidth, sourceHeight));
      } else {
        const src = detectSourceUpstream(node);
        if (src?.kind === "video") {
          setInfo(st, "Live preview (video)");
        } else if (src?.animated) {
          setInfo(st, "Live preview (animated image)");
        } else if (src?.kind) {
          setInfo(st, `Live preview (${src.kind})`);
        } else {
          setInfo(st, "Live preview (no queue)");
        }
      }
      commitRender();
      finishRender();
    }).catch(err => {
      failRender("Live preview error (check console)", err);
    });
  }

  let frameShownAt = 0;

  /** Move the frame slider with the playback. */
  function showFrame(node: ComfyNode): void {
    const st = ensureState(node);
    setControl(node, "frame", (st.previewFrameIndex ?? 0) + 1, { max: Math.max(2, st.previewFrameCount) });
    // The classic canvas draws the slider: a few times per second is enough.
    if (performance.now() - frameShownAt < 200) return;
    frameShownAt = performance.now();
    app.canvas?.setDirty?.(true);
  }

  function startLoopIfVideo(node: ComfyNode): void {
    if (syncNativeVideoEdit(node)) {
      const state = ensureState(node);
      stopRAF(state);
      return;
    }
    const st = ensurePreviewWidget(node, progress, canvasSize);
    if (!st) return;

    if (isRotoNode(node) && getRotoState(node).hold != null) {
      stopRAF(st);
      const holdFrame = getRotoState(node).hold!;
      schedule(node, () => renderNode(node, holdFrame), 10);
      return;
    }

    const nativeImg = getNativePreviewImage(node);
    if (nativeImg && !st.nativeAnimated && !isCropNode(node) && !isPreviewNode(node)) {
      stopRAF(st);
      showWidgets(node, { play: false });
      schedule(node, () => renderNode(node, 0), 10);
      return;
    }

    const src = detectSourceUpstream(node);
    const upstreamProcedural = findUpstreamProceduralNode(node);
    const still = isContactSheet(node) || (runClip(node)?.count ?? 1) <= 1 && !movingTimeline(node) && (!src || (src.kind !== "video" && !src.animated)) && !st.nativeAnimated && !hasProceduralAnimation(node) && !upstreamProcedural;
    showWidgets(node, { play: !still, frame: !still });
    if (still) {
      stopRAF(st);
      schedule(node, () => renderNode(node, 0), 10);
      return;
    }

    let lastLoopTick: number | null = null;
    let lastDecodedFrame: string | null = null;
    const procedural = hasProceduralAnimation(node) ? node : upstreamProcedural;
    const loop = (): void => {
      if (!st.canvas) {
        stopRAF(st);
        return;
      }
      if (!st.canvas.isConnected) {
        // The canvas can be briefly detached from the DOM (workflow tab switch,
        // widget re-layout) and reattached later without ever recreating it -
        // ensurePreviewWidget() never rebuilds an existing canvas. Keep polling
        // instead of stopping for good so playback resumes on its own.
        st.rafId = requestAnimationFrame(loop);
        return;
      }
      if ((node as any).flags?.collapsed) {
        hideVideoSurface(node);
        st.rafId = requestAnimationFrame(loop);
        return;
      }
      const rect = st.canvas.getBoundingClientRect();
      // The frontend sets display: none on widgets out of the viewport, which gives an empty rect.
      const isVisible = rect.width > 0 && rect.bottom >= -50 && rect.right >= -50
        && rect.top <= (window.innerHeight || document.documentElement.clientHeight) + 50
        && rect.left <= (window.innerWidth || document.documentElement.clientWidth) + 50;
      if (!isVisible) {
        hideVideoSurface(node);
        st.rafId = requestAnimationFrame(loop);
        return;
      }

      // Feed the global FPS monitor so getRenderCanvasSize() can downscale
      // automatically when the system is stressed (LOD adaptive).
      noteFrame(performance.now());
      syncPlayback(node);
      const timeline = isTimelineNode(node) ? node : movingTimeline(node);
      const playback = timeline || procedural ? null : findPlaybackSource(node);
      let tick: number;
      if (timeline) {
        tick = timelineFrame(timeline);
      } else if (procedural) {
        // Read on every frame, so that a new rate or length applies at once.
        const frames = getProceduralFrameCount(procedural) ?? 1;
        tick = Math.floor(animationTime(procedural) * tickRate(node)) % frames;
      } else {
        tick = Math.floor((playback ? playback.video.currentTime : animationTime(node)) * tickRate(node) + 0.01);
      }
      if (playback && !isCropNode(node)) {
        const stamp = playbackFrameStamp(playback.video);
        if (stamp === lastDecodedFrame && !st.nativeDirty) {
          st.rafId = requestAnimationFrame(loop);
          return;
        }
        if (stamp !== lastDecodedFrame) lastLoopTick = null;
        lastDecodedFrame = stamp;
      }
      st.loopTick = tick;
      if (tick !== lastLoopTick || st.nativeDirty) {
        lastLoopTick = tick;
        renderNode(node, tick);
        if (isPreviewNode(node)) showFrame(node);
      }
      st.rafId = requestAnimationFrame(loop);
    };
    stopRAF(st);
    st.rafId = requestAnimationFrame(loop);
  }

  function refreshDependents(changedNode: ComfyNode): void {
    const deps = findDependents(changedNode, (n) => isImageOpsClass(n.comfyClass));
    // Also clear the cache of changedNode itself (upstream source may have changed widget value)
    if ((changedNode as any).__imageops_media?.staticRenderCache) {
      (changedNode as any).__imageops_media.staticRenderCache.clear();
    }
    for (const n of deps) {
      const nst = ensureState(n);
      requestRender(nst);
      // Clear the persistent render cache so the renderer re-fetches from the new upstream image
      if ((n as any).__imageops_media?.staticRenderCache) {
        (n as any).__imageops_media.staticRenderCache.clear();
      }
      if (isTimelineNode(n)) nodeControls[n.comfyClass!]?.sync?.(n);
      if (!nst.rafId) {
        // Handles image-to-video source changes too. A running loop picks up the change on its next frame.
        // startLoopIfVideo schedules a render internally.
        startLoopIfVideo(n);
      }
    }
  }

  function hookNode(node: ComfyNode): void {

    // Node 2.0 instances may not expose the legacy comfyClass field. Keep the
    // rest of the preview host on one stable class-name contract.
    const nodeAny = node as any;
    if (!nodeAny.comfyClass) {
      nodeAny.comfyClass = nodeAny.type
        ?? nodeAny.constructor?.nodeData?.name
        ?? nodeAny.constructor?.nodeData?.id
        ?? nodeAny.constructor?.comfyClass
        ?? "";
    }

    const st = ensureState(node);
    if (st.hooked) return;
    st.hooked = true;
    st._abortController = new AbortController();

    // Cleanup RAF and timers when the node is removed from the graph.
    const origOnRemoved = (node as any).onRemoved;
    (node as any).onRemoved = function (this: any) {
      let r: any;
      try { r = origOnRemoved?.apply(this, arguments as any); } catch (e) { console.warn("[ImageOps] origOnRemoved threw", e); }
      try { stopRAF(st); } catch {}
      if (st.debounceTimer != null) {
        try { clearTimeout(st.debounceTimer); } catch {}
        st.debounceTimer = null;
      }
      try { (st as any)._navWheelCleanup?.(); } catch {}
      try { (st as any)._drawWheelCleanup?.(); } catch {}
      // Trigger AbortController-based cleanups, if any interaction module attached one.
      try { (st as any)._abortController?.abort(); } catch {}
      // Release video element and ImageBitmap GPU memory immediately.
      try { disposeMediaState(node); } catch (e) { console.warn("[ImageOps] disposeMediaState threw", e); }
      return r;
    };

    // Other nodes are hooked too: a change upstream refreshes the previews that depend on it.
    const isImageOps = isImageOpsClass(node.comfyClass);
    const controls = isImageOps ? nodeControls[resolveImageOpsClassName(node.comfyClass)] ?? {} : {};
    const attach = (): void => {
      if (!isImageOps) return;
      attachPreviewNavigation(node, canvasSize);
      controls.attach?.(node);
      // The hold control of Roto already stops its preview, on the frame being drawn.
      if (!isRotoNode(node)) attachPlayback(node, nodeCtx);
      controls.sync?.(node);
      if (st.canvas) {
        const canvas = st.canvas;
        let fitted = false;
        const observer = new ResizeObserver(() => {
          if (canvas.offsetWidth <= 0) return;
          if (!fitted) fitNodeHeight(node);
          fitted = true;
          if (canvas.offsetWidth !== st.previewSize) nodeCtx.refreshPreviewOnly(node);
        });
        observer.observe(canvas);
        st._abortController?.signal.addEventListener("abort", () => observer.disconnect(), { once: true });
      }
    };
    const refresh = (): void => {
      if (isImageOps) startLoopIfVideo(node);
      refreshDependents(node);
    };

    if (isImageOps) {
      node.previewMediaType = "image";
      if (isPreviewNode(node)) {
        // The viewer shows the saved images itself.
        node.hideOutputImages = true;
        node.onDrawBackground = () => {};
      }
      ensurePreviewWidget(node, progress, canvasSize, () => nodeCtx.refreshNode(node));
      attach();
      addControl(node, { type: "button", name: "reset", label: "Reset" }, () => {
        resetNodeWidgetsToDefaults(node);
        controls.reset?.(node);
        if (st.canvas) st.canvas.style.cursor = "default";
      });
      startLoopIfVideo(node);
    }

    for (const w of (node.widgets ?? [])) {
      if (typeof w.callback !== "function" && typeof w.callback !== "undefined") continue;
      const orig = w.callback;
      w.callback = function (this: any) {
        if (w.name !== "play") holdPlayback(node);
        const r = orig?.apply(this, arguments as any);
        controls.sync?.(node, w.name);
        // Use 0ms delay when RAF loop is stopped (frozen FrameRange, static nodes) for
        // instant visual feedback. Use full debounce when the loop is already running -
        // it will pick up widget changes on the next tick automatically.
        schedule(node, refresh, st.rafId && isPlaying(node) ? cfg.debounceMs : 0);
        return r;
      };
    }

    const origConfigure = node.onConfigure;
    node.onConfigure = function (this: any) {
      st._abortController?.abort();
      st._abortController = new AbortController();
      const r = origConfigure?.apply(this, arguments as any);
      Object.assign(st, {
        previewNavigationHooked: false,
        previewNavigationCanvas: null,
        colorInteractiveHooked: false,
        compInteractiveHooked: false,
        compKeyboardHooked: false,
        cornerPinInteractiveHooked: false,
        cropInteractiveHooked: false,
        drawInteractiveHooked: false,
        padOutInteractiveHooked: false,
        rampInteractiveHooked: false,
        viewerHooked: false,
        rotoHooked: false,
        timelineHooked: false,
      });
      attach();
      st.nativeDirty = true;
      refresh();
      return r;
    };

    const origConnectionsChange = node.onConnectionsChange;
    node.onConnectionsChange = function (this: any) {
      const r = origConnectionsChange?.apply(this, arguments as any);
      controls.sync?.(node);
      st.nativeDirty = true;
      refresh();
      return r;
    };

    if (isImageOps) {
      // Frontend 1.52 leaves a hole in widgets_values for each widget that is not saved,
      // and reads the values back without the holes.
      const origSerialize = (node as any).onSerialize;
      (node as any).onSerialize = function (this: any, saved: { widgets_values?: unknown }) {
        const r = origSerialize?.apply(this, arguments as any);
        if (Array.isArray(saved.widgets_values)) saved.widgets_values = saved.widgets_values.filter(() => true);
        return r;
      };
    }

    const origExecuted = node.onExecuted;
    node.onExecuted = function (this: any, message: any) {
      const r = origExecuted?.apply(this, arguments as any);
      st.nativeAnimated = !!message?.animated?.[0];
      if (isPadOutNode(node)) {
        const src = message?.imageops_padout_source?.[0] ?? message?.imageops_padout_source ?? null;
        if (src && typeof src === "object") {
          st.padOutBackendSourceW = Math.max(0, Math.round(Number(src.source_w) || 0));
          st.padOutBackendSourceH = Math.max(0, Math.round(Number(src.source_h) || 0));
          st.padOutBackendPadL    = Math.max(0, Math.round(Number(src.pad_left) || 0));
          st.padOutBackendPadT    = Math.max(0, Math.round(Number(src.pad_top)  || 0));
        }
      }
      if (Array.isArray(message?.imageops_clips)) {
        storeClipTimings(node, message.imageops_clips);
        controls.sync?.(node);
      }
      readRun(node, message);
      st.nativeDirty = false;
      st.lastKey = null;
      st.lastRenderTick = null;
      schedule(node, refresh, 0);
      return r;
    };
  }

  function refreshAllPreviews(): void {
    for (const node of (app.graph as any)?._nodes ?? []) {
      if (isImageOpsClass(node.comfyClass)) nodeCtx.refreshNode(node);
    }
  }

  setPreviewSettingReader((id) => {
    try {
      return app.extensionManager?.setting?.get(id);
    } catch {
      // The settings store rejects ids that are not registered yet; the defaults apply until setup.
      return undefined;
    }
  });

  trackPointer();
  app.registerExtension({
    name: EXT_NAME,
    settings: buildPreviewSettings(() => {
      invalidatePreviewConfig();
      refreshAllPreviews();
    }),
    commands: [
      { id: "Majoor.ImageOps.RefreshPreviews", label: "ImageOps: Refresh all live previews", function: refreshAllPreviews },
    ],
    beforeConfigureGraph: dropInterfaceWidgetValues,
    async beforeRegisterNodeDef(nodeType: ComfyNodeConstructor, nodeData: any) {
      const nodeName = nodeData?.name ?? nodeData?.id ?? nodeData?.class_type ?? nodeData?.comfyClass ?? "";
      if (!isImageOpsClass(nodeName)) return;
      const origOnNodeCreated = nodeType.prototype.onNodeCreated;
      nodeType.prototype.onNodeCreated = function (this: ComfyNode) {
        try { origOnNodeCreated?.apply(this, arguments as any); } catch (e) { console.warn("[ImageOps] origOnNodeCreated threw", e); }
        try { hookNode(this); } catch (e) { console.warn("[ImageOps] hookNode failed for", this?.comfyClass, e); }
      };
    },
    // Node 2.0 fallback: called per-instance after the node is fully constructed.
    nodeCreated(node: ComfyNode) {
      try { hookNode(node); } catch (e) { console.warn("[ImageOps] hookNode (nodeCreated) failed for", node?.comfyClass, e); }
    },
  } as any);
}

// ComfyUI discovers every JavaScript file below WEB_DIRECTORY. Register from
// this module directly so extension ordering cannot make the dynamic entrypoint
// arrive after node definitions have already been created.
registerImageOpsLivePreview();
