import type { TimelineClock } from "./preview/shared/timeline-clock.js";
// ── Shared type definitions for ComfyUI-Majoor-ImageOps ──

// ── ComfyUI / LiteGraph ──

export interface ComfyApp {
  registerExtension(ext: ComfyExtension): void;
  graph: LGraph;
  nodeOutputs?: Record<string, any>;
  extensionManager?: { setting?: { get(id: string): unknown } };
}

export interface ComfyExtension {
  name: string;
  beforeRegisterNodeDef?(nodeType: ComfyNodeConstructor, nodeData: any): Promise<void> | void;
  nodeCreated?(node: ComfyNode): void;
  settings?: unknown[];
  commands?: Array<{ id: string; label: string; function: () => void }>;
}

export interface ComfyNodeConstructor {
  prototype: ComfyNode;
}

export interface ComfyAPI {
  apiURL(path: string): string;
  addEventListener(event: string, handler: (e: any) => void): void;
}

export interface ComfyWidget {
  name: string;
  label?: string;
  type?: string;
  origType?: string;
  value: string | number | boolean | null;
  serialize?: boolean;
  hidden?: boolean;
  options?: Record<string, unknown>;
  element?: HTMLElement | null;
  callback?: (...args: any[]) => any;
  computeSize?: (size?: [number, number] | number) => [number, number];
  origComputeSize?: () => [number, number];
  linkedWidgets?: ComfyWidget[];
  serializeValue?: () => unknown;
}

export interface ComfyInputSlot {
  name?: string;
  type?: string;
  link?: number | null;
  widget?: { name?: string } | null;
}

export interface ComfyOutputSlot {
  name?: string;
  type?: string;
  links?: Array<number | string> | number | string | null;
  link?: number | string | null;
}

export interface ComfyLink {
  id?: number;
  origin_id?: number;
  originId?: number;
  origin_slot?: number;
  originSlot?: number;
  target_id?: number;
  targetId?: number;
  target_slot?: number;
  targetSlot?: number;
  type?: string;
}

export interface LGraph {
  id?: string;
  isRootGraph?: boolean;
  _nodes: ComfyNode[];
  getNodeById(id: number): ComfyNode | null;
  links?: unknown;
  _links?: unknown;
}

export interface ComfyNode {
  id: number;
  comfyClass: string;
  type?: string;
  widgets?: ComfyWidget[];
  inputs?: ComfyInputSlot[];
  outputs?: ComfyOutputSlot[];
  imgs?: Array<HTMLImageElement | HTMLVideoElement | HTMLCanvasElement>;
  imageIndex?: number | null;
  graph?: LGraph;
  size?: [number, number];
  resizable?: boolean;
  previewMediaType?: string;
  /** Keeps the frontend from showing the saved images below the node. */
  hideOutputImages?: boolean;
  onDrawBackground?: (ctx: CanvasRenderingContext2D) => void;
  getInputLink?(index: number): ComfyLink | null;
  onConnectionsChange?(...args: any[]): any;
  onConfigure?(...args: any[]): any;
  onExecuted?(...args: any[]): any;
  onNodeCreated?(...args: any[]): any;
  computeSize?(size?: [number, number] | number): [number, number];
  setSize?(size: [number, number]): void;
  addWidget?(type: string, name: string, value: unknown, callback?: (...args: any[]) => any, options?: Record<string, unknown>): ComfyWidget;
  addDOMWidget?(name: string, type: string, el: HTMLElement, opts: any): void;
  addInput?(name: string, type?: string, extra_info?: any): void;
  removeInput?(slot: number): void;
  __imageops_state?: NodeState;
  __imageops_media?: MediaState;
}

// ── Adapter ──

export type PreviewSupportLevel = "exact" | "approximate" | "unsupported";

export interface Adapter {
  name?: string;
  match(node: ComfyNode): boolean;
  inputs: number | ((node: ComfyNode) => number);
  inputIndexes?: number[] | ((node: ComfyNode) => number[]);
  /** True when apply() renders its inputs itself, on the frames it chooses. */
  rendersInputs?(node: ComfyNode): boolean;
  /** True when apply() still has something to show without its first input. */
  acceptsMissing?(node: ComfyNode): boolean;
  apply(ctx: AdapterApplyContext): Promise<HTMLCanvasElement | void> | HTMLCanvasElement | void;
  /**
   * How faithfully this adapter's canvas preview represents the node's real
   * (tensor, full-resolution) backend output. Defaults to "approximate" when
   * absent — none of the reduced-resolution Canvas2D adapters have been
   * validated bit-for-bit against the backend, so "exact" must be earned per
   * operation, not assumed.
   */
  previewSupport?(node: ComfyNode): PreviewSupportLevel;
}

export interface AdapterApplyContext {
  node: ComfyNode;
  ctx: CanvasRenderingContext2D;
  canvasSize: number;
  inputs: HTMLCanvasElement[];
  inputInfos?: RenderInputInfo[];
  outputSlot?: number | null;
  tick?: number;
  /** False when an input goes through a node that only a run can compute. */
  isLive?: (inputIndex: number) => boolean;
  /** Render an input on the frame of your choice. */
  renderInputAt?: (inputIndex: number, source: SourceFrame) => Promise<HTMLCanvasElement | null>;
}

export interface AdapterRegistry {
  pick(node: ComfyNode): Adapter | null;
}

// ── Renderer ──

/** Frame a timeline asks its input for. */
export interface SourceFrame {
  frame: number;
  /** Frames per second of the source. */
  fps: number;
  /** Speed of the playback around this frame. 0 shows the exact frame, stopped. */
  rate: number;
  /** Append reads a clip and the next one apart, so they can overlap. */
  lane?: number;
}

export interface RenderContext {
  /** Set below a timeline. `key` names the player that reads the source for it. */
  source?: SourceFrame & { key: string };
  /** Clock that drives this render. */
  transport?: { owner: number | string; playing: boolean };
  api: ComfyAPI;
  canvasSize: number;
  tick: number;
  cache: Map<string, HTMLCanvasElement>;
  visited: Set<number>;
}

export interface RenderResult {
  canvas: HTMLCanvasElement | null;
  /**
   * True when `node` is an ImageOps node with no registered preview adapter,
   * so `canvas` is just a passthrough of its first input rather than a real
   * preview of this node's own transform (e.g. Append, which has no
   * canvas-based compositing adapter). Callers should say so instead of
   * showing the passthrough as if it were the node's actual output.
   */
  unsupported?: boolean;
}

export interface RenderInputInfo {
  canvas: HTMLCanvasElement;
  inputIndex: number;
  originSlot: number | null;
  upstreamNode?: ComfyNode | null;
}

// ── Node state ──

export interface NodeState {
  hooked: boolean;
  _ownerNode?: ComfyNode;
  _ownerNodeId?: number;
  _abortController?: AbortController | null;
  previewRoot: HTMLDivElement | null;
  previewMetaRow: HTMLDivElement | null;
  previewControls: HTMLElement | null;
  canvas: HTMLCanvasElement | null;
  info: HTMLDivElement | null;
  progressWrap: HTMLDivElement | null;
  progressBar: HTMLDivElement | null;
  mediaWrap: HTMLDivElement | null;
  mediaVideo: HTMLVideoElement | null;
  mediaImage: HTMLImageElement | null;
  interactionUntil: number;
  settleTimer: ReturnType<typeof setTimeout> | undefined;
  previewWidgetHeight: number;
  rafId: number | null;
  debounceTimer: ReturnType<typeof setTimeout> | null;
  lastKey: string | null;
  lastRenderTick: number | null;
  renderInFlight: boolean;
  queuedRenderTick: number | null;
  nativeAnimated: boolean;
  nativeDirty: boolean;
  // Width of the square preview in CSS pixels. Overlays, pan, zoom and pointer
  // positions use this unit, so they do not depend on the render resolution.
  previewSize: number;
  previewZoom: number;
  previewPanX: number;
  previewPanY: number;
  previewPanDrag: { pointerId: number; startCanvasX: number; startCanvasY: number; startPanX: number; startPanY: number } | null;
  previewNavigationHooked: boolean;
  previewLastSource: CanvasImageSource | null;
  previewSourceWidth: number;
  previewSourceHeight: number;
  previewFrameIndex: number | null;
  // Total frames in the current tick loop (batch/video length, join timeline, …).
  // <= 1 means "nothing to count" — the frame HUD hides itself in that case.
  previewFrameCount: number;
  /** Preview: the pictures behind the view, inputs of the last run, and the point under the pointer. */
  viewed?: Viewed | null;
  viewRun?: ViewRun;
  probe?: { u: number; v: number } | null;
  viewerHooked?: boolean;
  cropAspectRatio: number | null;
  fitGeometry?: { dx: number; dy: number; drawWidth: number; drawHeight: number } | null;
  cropGeometry: CropPreviewGeometry | null;
  /** Crop Stitch: what the preview shows, with the box in full-size pixels. */
  stitch?: { original: HTMLCanvasElement; crop: HTMLCanvasElement; mask: HTMLCanvasElement; box: SourceRect | null; source: "live" | "run" | "missing"; moved: boolean };
  /** Crop Stitch: inputs of the last run, for those the browser cannot compute. */
  stitchRun?: { wiring: string; crop: RunPictures; mask: RunPictures | null; boxes: SourceRect[] };
  cropDrag: CropDragState | null;
  cropInteractiveHooked: boolean;
  rampGeometry: RampPreviewGeometry | null;
  rampDrag: RampDragState | null;
  rampInteractiveHooked: boolean;
  drawAspectRatio: number | null;
  drawGeometry: DrawPreviewGeometry | null;
  drawHover: { canvasX: number; canvasY: number; inside: boolean } | null;
  drawSizeHintUntil: number;
  drawStroke: DrawStrokeState | null;
  drawCanvas: HTMLCanvasElement | null;
  drawBaseCanvas: HTMLCanvasElement | null;
  drawUndoStack: HTMLCanvasElement[];
  drawOverlayKey: string | null;
  drawInteractiveHooked: boolean;
  colorWheelCanvas: HTMLCanvasElement | null;
  colorHueLabel: HTMLDivElement | null;
  colorSatLabel: HTMLDivElement | null;
  colorSwatch: HTMLDivElement | null;
  // Active zone for the per-zone primaries UI. "global" maps to the
  // existing widget names; the others map to e.g. shadows_<param>.
  colorActiveZone: "global" | "shadows" | "midtones" | "highlights";
  colorInteractiveHooked: boolean;
  compLayers: CompLayerPreviewGeometry[];
  compOutputWidth: number;
  compOutputHeight: number;
  compSelectedSlot: string | null;
  compDrag: CompDragState | null;
  compEditMode: "resize" | "cornerpin";
  compInteractiveHooked: boolean;
  cornerPinGeometry: CornerPinPreviewGeometry | null;
  cornerPinDrag: CornerPinDragState | null;
  cornerPinInteractiveHooked: boolean;
  rotoGeometry: RotoPreviewGeometry | null;
  rotoHooked: boolean;
  roto?: RotoEditState;
  padOutGeometry: PadOutPreviewGeometry | null;
  padOutDrag: PadOutDragState | null;
  padOutInteractiveHooked: boolean;
  padOutSourceWidth: number;
  padOutSourceHeight: number;
  padOutBackendSourceW: number;
  padOutBackendSourceH: number;
  padOutBackendPadL: number;
  padOutBackendPadT: number;
  /** Timeline of Frame Range and Append. */
  timelineCanvas?: HTMLCanvasElement;
  timelineHooked?: boolean;
  /** Playback position of these two nodes, followed by the previews after them. */
  clock?: TimelineClock;
  animationClock?: { playing: boolean; seconds: number; at: number };
  /** Frame drawn by the running loop. */
  loopTick?: number;
  /** Lengths sent by the last run, by link. */
  clipTimings?: Map<string, { stamp: string; count: number; fps: number }>;
  /** Append: slot of each link, to follow the slots ComfyUI renames. */
  clipLinks?: Map<string, string>;
  /** Append: full size of each clip drawn so far, by link. */
  clipSizes?: Map<string, { width: number; height: number }>;
  selectedClip?: number;
  keyerPicking?: boolean;
  keyerHooked?: boolean;
}

export interface SourceRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Pictures saved by a run: `files` covers the `count` frames evenly. */
export interface SavedPictures {
  count: number;
  files: { filename: string; subfolder: string; type: string }[];
}

export interface RunPictures {
  count: number;
  images: HTMLImageElement[];
}

export interface ViewRun {
  wiring: string;
  fps: number;
  /** Full size of the picture. */
  width: number;
  a: RunPictures;
  b: RunPictures | null;
  mask: RunPictures | null;
}

export interface Viewed {
  a: HTMLCanvasElement;
  b: HTMLCanvasElement | null;
  source: "live" | "run" | "missing";
  /** Without Images/Video B, the last run stands in for it. */
  sourceB: "input" | "run" | "missing";
  view: string;
}

export interface CropPreviewGeometry {
  sourceWidth: number;
  sourceHeight: number;
  fitDx: number;
  fitDy: number;
  fitDrawWidth: number;
  fitDrawHeight: number;
  cropX: number;
  cropY: number;
  cropWidth: number;
  cropHeight: number;
  bbox: {
    x: number;
    y: number;
    width: number;
    height: number;
    sourceWidth: number;
    sourceHeight: number;
    coordinateSpace: "source";
  };
}

export type CropDragMode = "move" | "n" | "e" | "s" | "w" | "nw" | "ne" | "sw" | "se";

export interface CropDragState {
  pointerId: number;
  mode: CropDragMode;
  startCanvasX: number;
  startCanvasY: number;
  startCenterX: number;
  startCenterY: number;
  startScale: number;
  startCropX: number;
  startCropY: number;
  startCropWidth: number;
  startCropHeight: number;
  startOutputWidth: number;
  startOutputHeight: number;
}

export interface DrawPreviewGeometry {
  sourceWidth: number;
  sourceHeight: number;
  fitDx: number;
  fitDy: number;
  fitDrawWidth: number;
  fitDrawHeight: number;
}

export interface RampPreviewGeometry {
  sourceWidth: number;
  sourceHeight: number;
  fitDx: number;
  fitDy: number;
  fitDrawWidth: number;
  fitDrawHeight: number;
}

export type RampHandle = "start" | "end";

export interface RampDragState {
  pointerId: number;
  handle: RampHandle;
}

export interface DrawStrokeState {
  pointerId: number;
  startX: number;
  startY: number;
  lastX: number;
  lastY: number;
  snapshot: HTMLCanvasElement | null;
}

export interface CompLayerPreviewGeometry {
  slot: string;
  layerNumber: number;
  inputIndex: number;
  sourceWidth: number;
  sourceHeight: number;
  left: number;
  top: number;
  width: number;
  height: number;
  centerX: number;
  centerY: number;
  drawWidth: number;
  drawHeight: number;
  rotationDeg: number;
  corners: Record<CornerPinHandle, { x: number; y: number }> | null;
  cornerPinned: boolean;
}

export type CompDragMode = "move" | "nw" | "ne" | "sw" | "se" | "rotate";

export interface CompDragState {
  pointerId: number;
  slot: string;
  mode: CompDragMode;
  startCanvasX: number;
  startCanvasY: number;
  startCenterX: number;
  startCenterY: number;
  startScale: number;
  startRotationDeg: number;
  startPointerAngle: number;
  startLeft: number;
  startTop: number;
  startWidth: number;
  startHeight: number;
  startOutputCenterX: number;
  startOutputCenterY: number;
  startDrawWidth: number;
  startDrawHeight: number;
  sourceWidth: number;
  sourceHeight: number;
  startCorners: Record<CornerPinHandle, { x: number; y: number }> | null;
}

export interface CornerPinPreviewGeometry {
  sourceWidth: number;
  sourceHeight: number;
  fitDx: number;
  fitDy: number;
  fitDrawWidth: number;
  fitDrawHeight: number;
}

export interface RotoPreviewGeometry extends CornerPinPreviewGeometry {}

export interface RotoDraft {
  kind: "bezier" | "free" | "ellipse" | "rect";
  pts: number[][] | null;
  cursor?: number[] | null;
  stroke?: number[][];
  a?: number[];
}

export interface RotoDrag {
  pointerId: number;
  kind: "point" | "in" | "out" | "shape" | "draw-handle" | "free" | "shape-draw";
  index?: number;
  start?: number[];
  pts?: number[][];
  undone?: boolean;
}

export interface RotoEditState {
  tool: string;
  shapeId: string | null;
  pointIndex: number | null;
  drag: RotoDrag | null;
  draft: RotoDraft | null;
  hold: number | null;
  undo: string[];
  redo: string[];
}

export type CornerPinHandle = "tl" | "tr" | "bl" | "br";

export interface CornerPinDragState {
  pointerId: number;
  handle: CornerPinHandle;
}

export interface PadOutPreviewGeometry {
  sourceWidth: number;
  sourceHeight: number;
  outputWidth: number;
  outputHeight: number;
  padLeft: number;
  padTop: number;
  padRight: number;
  padBottom: number;
  fitDx: number;
  fitDy: number;
  fitDrawWidth: number;
  fitDrawHeight: number;
}

export type PadOutDragMode = "move" | "n" | "e" | "s" | "w" | "nw" | "ne" | "sw" | "se";

export interface PadOutDragState {
  pointerId: number;
  mode: PadOutDragMode;
  startCanvasX: number;
  startCanvasY: number;
  startPadLeft: number;
  startPadTop: number;
  startPadRight: number;
  startPadBottom: number;
}

export interface MediaState {
  lastImageURL?: string;
  imageEl?: HTMLImageElement;
  lastBitmapURL?: string;
  lastBitmap?: ImageBitmap;
  videoEl?: HTMLVideoElement;
  videoInfo?: { file: string; frames: number; fps: number };
  /** Players driven by a timeline, by key. */
  players?: Map<string, { video: HTMLVideoElement; url: string; canvas?: HTMLCanvasElement; idle?: number }>;
  lastVideoURL?: string;
  imageCanvas?: HTMLCanvasElement;
  animatedImageCanvas?: HTMLCanvasElement;
  videoCanvas?: HTMLCanvasElement;
  nativeCanvas?: HTMLCanvasElement;
  staticRenderCache?: Map<string, HTMLCanvasElement>;
  holdTime?: number;
}

// ── Media / source ──

export interface MediaSource {
  kind: "image" | "video";
  value: string;
  animated?: boolean;
}

export interface AnnotatedFilename {
  filename: string | null;
  subfolder: string;
  type: string;
}

// ── Interaction context ──
// Callbacks passed from host.ts to interactions/* files to avoid circular deps.

export interface NodeInteractionContext {
  /** Re-schedules a debounced render for this node. */
  schedule(node: ComfyNode, fn: () => void, delayMs?: number): void;
  /** Clears the shared dirty flag so the next RAF triggers a render. */
  markCanvasDirty(): void;
  /** Starts the video playback loop when the node outputs a video. */
  startLoopIfVideo(node: ComfyNode): void;
  /** Schedules a re-render of all downstream dependents. */
  refreshDependents(node: ComfyNode): void;
  /** Refreshes only this node's live preview during high-frequency pointer interaction. */
  refreshPreviewOnly(node: ComfyNode, delayMs?: number): void;
  /**
   * Convenience: sets nativeDirty, extends the interaction hold window,
   * marks canvas dirty, and schedules startLoopIfVideo + refreshDependents.
   */
  refreshNode(node: ComfyNode): void;
}

export interface ViewerInteractionContext extends NodeInteractionContext {
  /** Show a frame and stop on it. */
  seekFrame(node: ComfyNode, frame: number): void;
}

export interface CropInteractionContext extends NodeInteractionContext {
  setCropOutputDimensions(node: ComfyNode, width: number, height: number, notify?: boolean): void;
}

export interface CompInteractionContext extends NodeInteractionContext {
  markPreviewInteraction(node: ComfyNode, holdMs?: number): void;
  ensureCompState(node: ComfyNode): any[];
  updateCompControls(node: ComfyNode): void;
  updateSelectedCompLayer(node: ComfyNode, updater: (layer: any) => void, notify?: boolean): void;
  compCanvasToOutputPoint(node: ComfyNode, cw: number, ch: number, x: number, y: number): { x: number; y: number };
  getCompHit(node: ComfyNode, cw: number, ch: number, x: number, y: number): { layer: any; mode: any } | null;
  writeCompLayerCorners(node: ComfyNode, layer: any, corners: any): void;
}

export interface DrawInteractionContext extends NodeInteractionContext {
  markPreviewInteraction(node: ComfyNode, holdMs?: number): void;
  renderDrawNode(node: ComfyNode, tick: number): Promise<void>;
  ensureDrawCanvasSize(node: ComfyNode, w: number, h: number, persist?: boolean): void;
  cloneCanvas(src: HTMLCanvasElement | null): HTMLCanvasElement | null;
  restoreCanvas(target: HTMLCanvasElement | null, snap: HTMLCanvasElement | null): void;
  pushDrawUndoSnapshot(node: ComfyNode, snap: HTMLCanvasElement | null): void;
  popDrawUndoSnapshot(node: ComfyNode): HTMLCanvasElement | null;
  paintDrawSegment(node: ComfyNode, x1: number, y1: number, x2: number, y2: number, dynamics: { size: number; opacity: number }): void;
  ensureDrawInteractionReady(node: ComfyNode): Promise<boolean>;
  drawPointerDynamics(node: ComfyNode, event?: PointerEvent): { size: number; opacity: number };
  setDrawBrushSize(node: ComfyNode, size: number): void;
  updateDrawOverlayWidget(node: ComfyNode): void;
}

// ── Constants ──

// ── Preview config ──

export interface PreviewConfig {
  canvasSize: number;
  playbackCanvasSize: number;
  interactionCanvasSize: number;
  debounceMs: number;
  maxGraphNodes: number;
}

// ── Scopes ──

export interface ScopesOptions {
  lumaWeights?: number[];
  sampleStep?: number;
  waveWidth?: number;
  waveHeight?: number;
  vectorscopeSize?: number;
}

export interface ScopesResult {
  hist: Uint32Array;
  histR: Uint32Array;
  histG: Uint32Array;
  histB: Uint32Array;
  waveform: Uint32Array;
  waveformR: Uint32Array;
  waveformG: Uint32Array;
  waveformB: Uint32Array;
  waveW: number;
  waveH: number;
  vectorscope: Uint32Array;
  vecSize: number;
}

// ── Progress ──

export interface ProgressBus {
  registerNodeWidget(node: ComfyNode, wrap: HTMLDivElement, bar: HTMLDivElement): void;
}

// ── Renderer ──

export interface ImageOpsRenderer {
  render(node: ComfyNode, tick: number, outputSlot: number | null, canvasSize: number): Promise<{ canvas: HTMLCanvasElement | null }>;
}

export interface DrawRenderSession {
  renderer: ImageOpsRenderer;
  progress: ProgressBus;
  canvasSize: number;
}
