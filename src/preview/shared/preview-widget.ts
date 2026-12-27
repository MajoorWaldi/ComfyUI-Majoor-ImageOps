import type { ComfyNode, NodeState, ProgressBus } from "../../types.js";
import { createColorWheelUi, isNode as isColorCorrectNode } from "../nodes/color-correct.js";
import { isNode as isPadOutNode } from "../nodes/pad-out.js";
import { isImageOpsClass } from "./classes.js";
import {
    IMAGEOPS_DEFAULT_PREVIEW_MIN_HEIGHT,
    IMAGEOPS_NODE_METADATA,
} from "./imageops-metadata.js";
import { ensureState } from "./state.js";
import { isTimelineNode } from "./timeline-clock.js";
import { createTimelineCanvas } from "./timeline-view.js";
import { syncNativeVideoEdit } from "./video-edit.js";
import { createVideoTransport } from "./video-playback.js";

export function getNodePreviewMinHeight(node: ComfyNode): number {
  const className = String(node?.comfyClass ?? "");
  return IMAGEOPS_NODE_METADATA.find((entry) => entry.className === className)?.minPreviewHeight
    ?? IMAGEOPS_DEFAULT_PREVIEW_MIN_HEIGHT;
}

function getMeasuredBlockHeight(element: HTMLElement | null | undefined, extra: number = 0): number {
  if (!element || element.style.display === "none") return 0;
  return Math.max(element.offsetHeight ?? 0, element.scrollHeight ?? 0) + extra;
}

/** Height of what the preview shows. While the canvas is off screen, its last measured height, then the default one. */
function getNodePreviewContentHeight(node: ComfyNode): number {
  const st = ensureState(node);
  const picture = Math.max(st.canvas?.offsetHeight ?? 0, getMeasuredBlockHeight(st.mediaWrap));
  if (picture > 0) {
    st.previewWidgetHeight = picture + 12
      + getMeasuredBlockHeight(st.previewMetaRow, 6)
      + getMeasuredBlockHeight(st.previewControls, 8)
      + getMeasuredBlockHeight(st.progressWrap);
  }
  return st.previewWidgetHeight || getNodePreviewMinHeight(node);
}

/** The parts with no native equivalent, below the canvas: color wheel, timelines and video transport. */
function createNodePanel(node: ComfyNode, st: NodeState): HTMLElement | null {
  if (isColorCorrectNode(node)) {
    const ui = createColorWheelUi();
    st.colorWheelCanvas = ui.wheelCanvas;
    st.colorHueLabel = ui.hueLabel;
    st.colorSatLabel = ui.satLabel;
    st.colorSwatch = ui.swatch;
    return ui.controls;
  }
  if (isTimelineNode(node)) return st.timelineCanvas = createTimelineCanvas();
  if (isPadOutNode(node)) {
    return createVideoTransport(node, () => {
      const state = ensureState(node) as NodeState & { transportRefresh?: () => void };
      state.nativeDirty = true;
      state.transportRefresh?.();
    });
  }
  return null;
}

export function ensurePreviewWidget(node: ComfyNode, progress: ProgressBus, canvasSize: number, onNativeWidgetChange?: () => void): NodeState | null {
  if (syncNativeVideoEdit(node)) return null;
  if (!isImageOpsClass(node.comfyClass)) return null;
  const st = ensureState(node);
  if (onNativeWidgetChange) (st as NodeState & { transportRefresh?: () => void }).transportRefresh = onNativeWidgetChange;
  if (st.canvas) return st;

  const root = document.createElement("div");
  root.classList.add("imageops-root");
  root.style.width = "100%";
  root.style.boxSizing = "border-box";
  root.style.padding = "6px";

  const canvas = document.createElement("canvas");
  canvas.setAttribute("data-imageops-canvas", "true");
  canvas.width = canvasSize;
  canvas.height = canvasSize;
  canvas.style.width = "100%";
  canvas.style.height = "auto";
  canvas.style.display = "block";
  canvas.style.borderRadius = "8px";
  canvas.style.background = "rgba(0,0,0,0.35)";
  canvas.style.border = "1px solid rgba(255,255,255,0.08)";
  canvas.style.touchAction = "none";
  canvas.tabIndex = 0;

  const mediaWrap = document.createElement("div");
  mediaWrap.style.width = "100%";
  mediaWrap.style.display = "none";
  mediaWrap.style.borderRadius = "8px";
  mediaWrap.style.overflow = "hidden";
  mediaWrap.style.background = "rgba(0,0,0,0.35)";
  mediaWrap.style.border = "1px solid rgba(255,255,255,0.08)";

  const mediaVideo = document.createElement("video");
  mediaVideo.controls = false;
  mediaVideo.loop = true;
  mediaVideo.muted = true;
  mediaVideo.playsInline = true;
  mediaVideo.autoplay = true;
  mediaVideo.preload = "metadata";
  mediaVideo.style.width = "100%";
  mediaVideo.style.height = "auto";
  mediaVideo.style.display = "block";
  mediaVideo.style.background = "transparent";
  mediaVideo.hidden = true;

  const mediaImage = document.createElement("img");
  mediaImage.style.width = "100%";
  mediaImage.style.height = "auto";
  mediaImage.style.display = "block";
  mediaImage.style.background = "transparent";
  mediaImage.hidden = true;

  mediaWrap.appendChild(mediaVideo);
  mediaWrap.appendChild(mediaImage);

  const metaRow = document.createElement("div");
  metaRow.style.marginTop = "6px";

  const info = document.createElement("div") as HTMLDivElement;
  info.style.fontSize = "11px";
  info.style.opacity = "0.8";
  info.textContent = "Live preview (no queue)";

  const progressWrap = document.createElement("div") as HTMLDivElement;
  progressWrap.style.marginTop = "6px";
  progressWrap.style.height = "6px";
  progressWrap.style.borderRadius = "999px";
  progressWrap.style.background = "rgba(255,255,255,0.12)";
  progressWrap.style.overflow = "hidden";
  progressWrap.style.display = "none";

  const progressBar = document.createElement("div") as HTMLDivElement;
  progressBar.style.height = "100%";
  progressBar.style.width = "0%";
  progressBar.style.borderRadius = "999px";
  progressBar.style.background = "rgba(255,255,255,0.55)";
  progressWrap.appendChild(progressBar);

  root.appendChild(mediaWrap);
  root.appendChild(canvas);
  metaRow.appendChild(info);
  root.appendChild(metaRow);
  const panel = createNodePanel(node, st);
  if (panel) root.appendChild(panel);
  root.appendChild(progressWrap);

  // Ensure pointer events reach our canvas even if Node 2.0 applies pointer-events:none on parent containers.
  root.style.pointerEvents = "auto";

  if (typeof node.addDOMWidget === "function") {
    node.addDOMWidget("preview", "ImageOpsPreview", root, {
      serialize: false,
      hideOnZoom: false,
      getMinHeight: () => {
        return getNodePreviewContentHeight(node);
      },
    });
    const domWidget = (node.widgets ?? []).find((widget) => widget?.name === "preview") as any;
    // ComfyUI (Vue) hides the DOM widget wrapper by default via widget.hidden.
    if (domWidget?.hidden !== false) {
      domWidget.hidden = false;
    }
    // options.serialize only covers the prompt; this one keeps the widget out of saved workflows.
    domWidget.serialize = false;
  } else {
    // Node 2.0 fallback: inject the root element directly into the node's DOM container.
    const domEl = (node as any).domElement ?? (node as any).element;
    if (domEl instanceof HTMLElement) {
      domEl.appendChild(root);
    } else {
      console.warn("[ImageOps] addDOMWidget unavailable and no DOM container found on node", node.id);
    }
  }

  // Force the preview widget to the top (before sliders), like KayTool.
  try {
    const widgets = node.widgets ?? [];
    const idx = widgets.findIndex(w => w?.name === "preview");
    if (idx > 0) {
      const [removed] = widgets.splice(idx, 1);
      widgets.unshift(removed);
    }
  } catch {}

  st.canvas = canvas;
  st.previewRoot = root;
  st.previewMetaRow = metaRow;
  st.previewControls = panel;
  st.info = info;
  st.progressWrap = progressWrap;
  st.progressBar = progressBar;
  st.mediaWrap = mediaWrap;
  st.mediaVideo = mediaVideo;
  st.mediaImage = mediaImage;

  try {
    node.resizable = true;
  } catch {}

  if (progress) {
    progress.registerNodeWidget(node, progressWrap, progressBar);
  }

  return st;
}

