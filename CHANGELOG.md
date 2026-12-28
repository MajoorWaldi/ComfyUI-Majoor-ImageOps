# Changelog

All notable changes to ComfyUI-Majoor-ImageOps are documented here.

## [Unreleased]

## [0.8.2] - 2026-12-28

### Fixed
- The Manager no longer reports an accelerator conflict: the pack runs on any device, CPU included, and stops declaring CUDA and ROCm only.

### Security
- Paint only loads strokes stored in the workflow. An address put there instead was requested by the browser.

## [0.8.1] - 2026-12-28

### Security
- `/imageops/viewmedia` only sends the WebM it makes from a clip. It used to send any other file of the input, output and temp folders as is, so an HTML or SVG file opened through it could run scripts in the ComfyUI page.

### Fixed
- Live preview of m4v, flv, wmv, mpg, mpeg and ogv clips that the browser cannot play: they are now converted like the other formats.

## [0.8.0] - 2026-12-27

### Breaking
- Frame Range and Append are rewritten and their settings changed. Workflows that use them have to be set up again.
- Crop Stitch reads Crop Mask in the crop, like the mask output of Crop, when a box is connected. Set `mask_space` to `original` for a mask of the whole picture.
- Preview is rewritten. `view`, `channels`, `format` and `save_view` replace `preview_target`, `mode` and `compare_mode`.

### Changed
- Node controls are native ComfyUI widgets. The HTML toolbars, tabs and buttons of Color Correct, Roto, Comp, Paint, Append, Keyer, Crop, Pad Out, Frame Range, Grain, Constant and Preview are gone. The live canvas, its handles, the color wheel, the timelines and the video transport stay.
- **Frame Range**: selection by range, by a written list of frames or single frame, step, direction, speed, frame rate, holds, and output length with loop or hold. New mask input, and mask, fps and frame_indices outputs.
- **Append**: timeline to trim, slip, split, duplicate, reorder and delete clips, up to 100 inputs that grow as they are connected, crossfade and fade to black, contain/cover/stretch/center, margin color, volume per clip and a soundtrack. Clips of different sizes, frame rates and sample rates are matched.
- The preview of both nodes shows the exact output frame, and the nodes after them follow the same playback.
- Settings that have no effect in the current mode are hidden, and the node shrinks to fit.
- Example workflow regenerated with room for Color Correct.

### Added
- Crop Stitch: `view` control for the stitched result, the original, the edited crop or the matte. An edited crop made by a sampler is previewed from the last run. A box taken on another size of the picture is scaled.
- `play` control on every preview that moves, also on Space. Playback pauses while a setting or a handle is dragged and resumes on release.
- Preview: one `view` for the live picture and the saved one (A, B, wipe, side by side, difference), channels, mask overlay, exposure, gamma, frame slider, colors under the pointer, contact sheet, and a histogram, waveform, RGB waveform or vectorscope. The split is dragged on the picture. Pictures made by a sampler are viewed and compared from the last run.
- Sliders with color gradients for the Color Correct zones, and a Reset button on every node.

### Fixed
- Video in Preview froze after a run, and the nodes after it took the number of saved images for the length of the clip.
- Preview showed the image twice after a run.
- The Preview scopes measured the wipe line and labels, and disappeared on zoom.
- Preview and Crop Stitch lost the pictures of the last run on undo.
- The Crop Stitch preview ignored the box of Crop and stretched the crop over the whole picture. It now matches the output.
- The mask of Crop connected to Crop Stitch landed in the wrong place.
- Dragging the handles of Crop, Comp, Pad Out and Ramp did not pause the playback, and the nodes after them only followed on release.
- Dragging a handle jumped once the preview switched to its editing resolution (Comp, Crop, Pad Out).
- Handles were drawn in render pixels and were too small to grab. They now keep the same size at any preview resolution.
- The live preview stayed at its editing resolution after a change. It returns to full resolution once editing stops.
- Frame Range and Append read the length of Noise, Grain, Camera Shake, Ramp and Constant clips.
- Roto handles stopped responding after a workflow was loaded.

## [0.7.0] - 2026-12-22

Rework of the 31 nodes. Node IDs, input names, widget order and outputs are unchanged and new widgets come last, so saved workflows load. Several results change, see Breaking.

### Breaking
- **Requires ComfyUI 0.36.0 or newer.**
- Blur, Bloom and Defocus mix light in linear by default. Set `working_space` to `srgb` for the previous look.
- Filters use `mask` as an effect mask. Geometry nodes move it with the picture and no longer apply it to the picture.
- Comp returns an opaque picture over its background color.
- Crop Stitch feathers toward the inside of the crop.
- Spherize projections, and the look of Grain and Noise for a given seed, changed.
- Camera Shake returns its input unchanged when bypassed.
- Preview shows at most 16 stills or 240 animated frames.

### Added in the rework
- Color Correct: exposure, blackpoint, whitepoint, lift, gain, multiply and offset.
- Keyer: `chroma` mode, clip black and white, grow, despill mode and matte output.
- Transform: separate X and Y scale, skew, pivot and flip.
- Frontend tests compare the live preview with outputs of the real nodes (`tests/golden/nodes.json`).

### Fixed in the rework
- Interface widgets were saved in workflows, so a file written without them loaded with every value shifted by one. They are no longer saved, and older files are converted when they open.
- Crop, Pad Out, Paint and Corner Pin read their picture from input 0, which is a widget slot in current frontends. Crop and Pad Out showed nothing and Paint ignored its input.
- Animated previews kept rendering when their node was out of view.
- The Color Correct curve could not be reopened, and stayed open in Nodes 2.0.
- The Transform outline follows X and Y scale, skew, pivot and flip.

### Removed
- One-off migration scripts and the `ts-morph` dev dependency.

### Added
- Frame Range optionally uses ComfyUI's native `VIDEO_EDIT` widget, with a dedicated VIDEO source socket and the interactive editor retained for existing workflows.
- Pad Out follows core Resize And Pad Image with native Format/Width/Height/Image scale widgets, a live preview, source corner handles and video playback controls. Extra options use advanced inputs, and irrelevant widgets are hidden for the active mode.
- **`ImageOpsRoto`**: Nuke-style vector roto node with bezier, ellipse, rectangle and freehand tools, add/subtract/intersect, feather/expand, keyframe animation, undo/redo and a live-preview editor. Backed by the new `nodes/core/roto.py`.
- **Lens / compositing effect nodes**: `ImageOpsVignette`, `ImageOpsChromaticAberration`, `ImageOpsBloom` (HDR-safe).
- **`ImageOpsDefocus`**: depth-driven defocus/bokeh with shaped aperture kernels (circle, hexagon, octagon, custom) and highlight bloom.
- **A/B compare on `ImageOpsPreview`**: optional second input to compare against the main image.
- **`ImageOpsFrameRange`**: trim, hold and repeat (loop / bounce / reverse) a frame range, backed by the new `nodes/core/timeline.py`.
- **Documentation**: specification of the live compositing correction patches (`docs/`).
- `ImageOpsColorAjust` takes an optional core `CURVE` input (master curve), mirrored in the live preview and checked against ComfyUI's curve samples.
- `ImageOpsCrop` outputs a core `BOUNDING_BOX` (`bounding_box`, appended after `bbox`); `ImageOpsCropStitch` accepts one.
- `ImageOpsComp` outputs its layers as a core `LAYERS` document.
- All nodes set `essentials_category` (Image Tools, or Video Tools for Append and Frame Range).
- **Example workflow regenerated**: `example/All Nodes MIO.json` holds all nodes wired to inputs and runs end to end in ComfyUI. `scripts/generate_example_workflow.py` builds it from the node schemas, and an integration test fails when it goes stale.
- ImageOps settings (preview sizes, refresh delay, graph limit) and an "ImageOps: Refresh all live previews" command.

### Changed
- Crop is restored to its original interactive editor, input schema and execution path; the added native VideoEdit mode and duplicate video socket are removed.
- Pad Out processes video frames in bounded chunks, accounts for the final IMAGE and MASK plus scratch memory, and builds the mask without full-batch clamp/inversion copies. Long 1024px videos can fit the existing 8 GB budget without raising it.
- Native video surfaces play beneath the Pad Out editing overlay; playback does not depend on how often the graph redraws.
- Crop and Pad Out previews stay within the preview resolution budget. Live playback skips unchanged decoded frames, video seeks bypass static caches, and cache keys include the preview size.
- Frame Range slices already-decoded VIDEO tensors directly instead of converting them through 8-bit AV frames.
- Progress goes through `ComfyAPISync().execution.set_progress`, which reads the executing node from the graph run, so the nodes no longer declare the hidden `unique_id` input.
- Extension loading is V3 only. The package no longer exposes `NODE_CLASS_MAPPINGS`, which made ComfyUI skip `comfy_entrypoint`.
- `ImageOpsPadOut`, `ImageOpsFrameRange` and `ImageOpsAppend` set `has_intermediate_output`, so their backend-computed values reach the preview again on cached runs and page refreshes.
- Color Correct, Vignette, Clamp, Invert, Chromatic Aberration, Bloom, Grain, Camera Shake, Transform, Spherize and Corner Pin process on ComfyUI's torch device when the frames fit in free memory. `IMAGEOPS_COMPUTE_DEVICE=cpu` disables it.
- `ImageOpsMerge` offers `subtract`, `divide`, `hard_light`, `linear_burn`, `linear_light`, `vivid_light`, `pin_light`, `hard_mix`, `grain_extract` and `grain_merge`; `ImageOpsComp` offers `hard_light`. Blend math lives in `nodes/core/blend.py` only, with golden vectors shared with the preview.
- `/imageops/viewmedia` transcodes with PyAV instead of an external ffmpeg process, caches results, limits concurrent transcodes and serves files with range support.
- Live preview renders at higher resolution (idle 1024 px, playback 640 px, interaction 448 px) with high-quality image smoothing.

### Fixed
- `ImageOpsCrop` lost its saved output size after a workflow reload: `syncCropWidgets` recomputed `height` from `width` and a preset aspect ratio on every resync (including the one `onConfigure` runs on load), overwriting the restored value whenever `sync_dimensions` was on. It now only refreshes internal aspect-ratio bookkeeping on a resync and leaves the widget values alone.
- `ImageOpsComp` raised `NameError: to_display_range` for any layer with a rotation, and image previews saved by `ImageOpsPreview` hit the same error. `to_display_range` is defined again (clamps to 0-1 for 8-bit previews only).
- `/imageops/viewmedia` and node replacements were never registered because ComfyUI skipped `comfy_entrypoint`; animated previews now load. `server.py` is now `routes.py` so it no longer shadows ComfyUI's `server` module.
- Masked Transform and Camera Shake with `mirror` or `expand` fill sampled the matte with different padding than the color, producing RGB values in the thousands at the edges.
- CI: `nodes/core/timeline.py` was never committed, which broke the import of `nodes` (and every integration test).
- CI: removed `tests/__init__.py`, which the unit-test isolation check rejects.

## [0.1.7] and earlier

### Added
- **Professional compositing engines**: `ImageOpsMerge` (linear-light blend modes), `ImageOpsComp` (multi-layer compositor), `ImageOpsKeyer` (chroma/luma key with despill), `ImageOpsCornerPin`, `ImageOpsDistort`, `ImageOpsSpherize`, `ImageOpsPadOut`, `ImageOpsCropStitch`.
- **Generators**: `ImageOpsNoise` (Perlin/value, seamless tiling, 3D animation), `ImageOpsConstant`, `ImageOpsRamp`, `ImageOpsGrain`, `ImageOpsCameraShake`, `ImageOpsText`, `ImageOpsDraw`.
- **Native `VIDEO` support** and `ImageOpsAppend` for concatenating clips.
- **HDR handling**: `input_space` option (`srgb` / `linear`) on color correction.
- **Live preview** embedded in the nodes (no queue), with histogram, waveform, vectorscope and zebra/false-color overlays on `ImageOpsPreview`.
- `bypass` option on every processing node.
- Core processing nodes: Color Correct (with shadows/midtones/highlights wheels), Blur, Channels, Mask Convert, Resize/Crop, Transform, Invert, Clamp.

### Fixed
- Preview/backend WYSIWYG mismatches and dead code cleanup across the pack.
