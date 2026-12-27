# 🎨 ComfyUI‑Majoor‑ImageOps

**Advanced image processing nodes for ComfyUI** with a centralized live preview module (no queue required), batch-first behavior, and comprehensive interop adapters.

---

## ✨ Features

- **📦 Batch-First Architecture**: `IMAGE` inputs/outputs are treated as batches (frames friendly) - perfect for video and animation workflows
- **🛡️ Fail-Soft Interop**: Unsupported upstream nodes don't break the graph or preview - graceful degradation
- **👁️ Live Preview Widget**: Real-time preview on ImageOps nodes without queuing (single frontend module)
- **🎚️ Native controls**: Settings use ComfyUI's own sliders, combos, toggles, color pickers and buttons, in the classic canvas and in Nodes 2.0. The node hides what does not apply to the current mode
- **🎛️ Preview Pro UI** (only on `ImageOpsPreview`): 
  - 📊 Histogram, 🌊 waveform (luma/RGB) and 🎯 vectorscope
  - ↔️ A/B comparison: B, wipe and difference
- **🔀 Optional Bypass**: All processing nodes expose `bypass` (boolean) - when enabled, the node returns input unchanged and live preview skips applying the operation

## 📋 Requirements

- **ComfyUI**: Version 0.36.0 or newer (V3 node schema)
- **Python**: 3.10+ (3.11/3.12 recommended)
- **Frontend**: Modern browser with ES2022 support

---

## 📥 Installation

1. **Clone/Place** this folder in `ComfyUI/custom_nodes/ComfyUI-Majoor-ImageOps`
2. **Restart** ComfyUI
3. **Hard refresh** the browser: `Ctrl+F5` (or `Cmd+Shift+R` on macOS)

### Example workflow
`example/All Nodes MIO.json` uses all 31 nodes, each wired to an input: `Load Image` (`example.png`, shipped with ComfyUI) plus the Constant, Ramp and Noise generators feed the rest, and Crop feeds Crop Stitch. Drag the file onto the canvas to open it.

The file is generated from the node schemas. After changing a node, run this in a ComfyUI Python environment (a test fails while the file is stale):
```bash
python scripts/generate_example_workflow.py
```

---

## 🧩 Nodes (`image/imageops`)

### 🔧 Processing Nodes

| Node | Internal ID | Description |
|------|-------------|-------------|
| **ImageOps Color Correct** | `ImageOpsColorAjust` | Grade and color correction in linear light, global or by shadows, midtones and highlights, with a master curve. |
| **ImageOps Blur** | `ImageOpsBlur` | Gaussian, box, lens or edge-preserving blur. Transparent images blur premultiplied, without dark edges. |
| **ImageOps Channels** | `ImageOpsChannel` | Read one channel as image and mask, or rebuild an RGBA image from any channels. |
| **ImageOps Mask Convert** | `ImageOpsMaskConvert` | Turn a mask into an image, or build a mask from a channel of an image. |
| **ImageOps Resize/Crop** | `ImageOpsCrop` | Crop to a ratio and resize to a format. Crop Stitch puts the result back in place. |
| **ImageOps Distort** | `ImageOpsDistort` | Displace pixels by a map, or read them at the positions of an STMap. |
| **ImageOps Transform** | `ImageOpsTransform` | Move, rotate, scale, skew and flip around a pivot, in one resampling. |
| **ImageOps Corner Pin** | `ImageOpsCornerPin` | Pin the four corners of the picture in perspective. Corners are fractions of the frame. |
| **ImageOps Pad Out** | `ImageOpsPadOut` | Fit an image or video inside a target frame, like Resize And Pad Image. Move the image and drag its corners in the live preview. |
| **ImageOps Invert** | `ImageOpsInvert` | Invert RGB, and optionally alpha. |
| **ImageOps Spherize** | `ImageOpsSpherize` | Sphere, fisheye, lens distortion and 360 panorama projections. |
| **ImageOps Clamp** | `ImageOpsClamp` | Limit RGB values to a range. Alpha is kept. |
| **ImageOps Merge** | `ImageOpsMerge` | Composite a foreground on a background with a blend mode or an alpha operator (under, in, out, atop, xor, mask, stencil). |
| **ImageOps Noise** | `ImageOpsNoise` | Animated procedural noise between two colors. The mask is the noise itself. |
| **ImageOps Paint** | `ImageOpsDraw` | Paint on an image, a clip or a blank canvas, directly in the node. |
| **ImageOps Comp** | `ImageOpsComp` | Layer compositor. The first layer is at the back. |
| **ImageOps Grain** | `ImageOpsGrain` | Film grain, identical on every device for a given seed. |
| **ImageOps Camera Shake** | `ImageOpsCameraShake` | Handheld camera motion on a clip, or on a still turned into a clip. |
| **ImageOps Keyer** | `ImageOpsKeyer` | Pull a matte from a screen color or from luma, clean it, and despill the foreground. |
| **ImageOps Text** | `ImageOpsText` | Draw text over an image or a clip. |
| **ImageOps Frame Range** | `ImageOpsFrameRange` | Choose the frames of a clip, their order, speed and length. The audio follows. |
| **ImageOps Append** | `ImageOpsAppend` | Edit clips on a timeline: trim, split, reorder, transitions and audio. |
| **ImageOps Constant** | `ImageOpsConstant` | Flat color, checkerboard or grid. |
| **ImageOps Ramp** | `ImageOpsRamp` | Linear or radial gradient between two colors. |
| **ImageOps Crop Stitch** | `ImageOpsCropStitch` | Put an edited crop back in the original, at the place given by the bbox or the mask. |
| **ImageOps Vignette** | `ImageOpsVignette` | Darken or tint the frame edges with a round falloff. |
| **ImageOps Chromatic Aberration** | `ImageOpsChromaticAberration` | Lateral chromatic aberration: scales red and blue in opposite directions around a center. |
| **ImageOps Bloom** | `ImageOpsBloom` | Glow that spreads from the highlights and adds to the image. |
| **ImageOps Defocus** | `ImageOpsDefocus` | Depth of field from a depth map, with shaped bokeh and near blur spreading over the focus. |
| **ImageOps Roto** | `ImageOpsRoto` | Draw and animate bezier shapes to cut a matte. |

### 📤 Output Nodes

| Node | Internal ID | Description |
|------|-------------|-------------|
| **ImageOps Preview** | `ImageOpsPreview` | Viewer: A/B, wipe, side by side and difference, channels, exposure and gamma, scopes, frame slider. Saves images, a contact sheet or an animated WebP/GIF |

---

## 🎛️ Node Details

### 🎨 ImageOps Color Correct

![ImageOps Color Correct preview](docs/OpsColorCorect.gif)

Grade and color correction in linear light, global or by shadows, midtones and highlights, with a master curve.

**Inputs:**
- `image` (IMAGE/VIDEO, optional): IMAGE batch or VIDEO.
- `mask` (MASK, optional): Limits the effect: 0 keeps the source, 1 shows the result.
- `curve` (CURVE, optional): Master curve, applied last. HDR values outside 0-1 keep their overshoot.

| Parameter | Values | Default | |
|---|---|---|---|
| `bypass` | boolean | `False` |  |
| `temperature` | -100.0 to 100.0 | `0.0` |  |
| `tint` | -100.0 to 100.0 | `0.0` |  |
| `hue` | -180.0 to 180.0 | `0.0` |  |
| `brightness` | -100.0 to 100.0 | `0.0` |  |
| `contrast` | -100.0 to 100.0 | `0.0` |  |
| `saturation` | -100.0 to 100.0 | `0.0` |  |
| `vibrance` | -100.0 to 100.0 | `0.0` |  |
| `gamma` | 0.2 to 2.2 | `1.0` |  |
| `input_space` | `srgb`, `linear` | `srgb` | Encoding of the image. Use linear for scene-linear or HDR sources. |
| `shadows_hue`, `midtones_hue`, `highlights_hue` | -180.0 to 180.0 | `0.0` |  |
| `shadows_amount`, `midtones_amount`, `highlights_amount` | 0.0 to 100.0 | `0.0` |  |
| `shadows_temperature`, `midtones_temperature`, `highlights_temperature` | -100.0 to 100.0 | `0.0` |  |
| `shadows_tint`, `midtones_tint`, `highlights_tint` | -100.0 to 100.0 | `0.0` |  |
| `shadows_contrast`, `midtones_contrast`, `highlights_contrast` | -100.0 to 100.0 | `0.0` |  |
| `shadows_saturation`, `midtones_saturation`, `highlights_saturation` | -100.0 to 100.0 | `0.0` |  |
| `shadows_vibrance`, `midtones_vibrance`, `highlights_vibrance` | -100.0 to 100.0 | `0.0` |  |
| `shadows_gamma`, `midtones_gamma`, `highlights_gamma` | 0.2 to 2.2 | `1.0` |  |
| `shadows_brightness`, `midtones_brightness`, `highlights_brightness` | -100.0 to 100.0 | `0.0` |  |
| `invert_mask` | boolean | `False` |  |
| `exposure` | -10.0 to 10.0 | `0.0` | Exposure in stops. |
| `blackpoint` | -1.0 to 1.0 | `0.0` | Linear value sent to 0. |
| `whitepoint` | 0.01 to 10.0 | `1.0` | Linear value sent to 1. |
| `lift` | -1.0 to 1.0 | `0.0` | Raises black, keeps white. |
| `gain` | 0.0 to 10.0 | `1.0` | Scales white, keeps black. |
| `multiply` | 0.0 to 10.0 | `1.0` | Multiplies linear values. |
| `offset` | -1.0 to 1.0 | `0.0` | Added to linear values. |

**Outputs:** `image` (IMAGE), `mask` (MASK), `video` (VIDEO)

The `zone` control chooses what the wheel and the sliders edit: global, shadows, midtones or highlights. Every zone is applied, whichever one is shown. Positive tint goes to green, negative to magenta.

---

### 🌫️ ImageOps Blur

![ImageOps Blur preview](docs/OpsBlur.gif)

Gaussian, box, lens or edge-preserving blur. Transparent images blur premultiplied, without dark edges.

**Inputs:**
- `image` (IMAGE/VIDEO, optional): IMAGE batch or VIDEO.
- `mask` (MASK, optional): Limits the effect: 0 keeps the source, 1 shows the result.

| Parameter | Values | Default | |
|---|---|---|---|
| `bypass` | boolean | `False` |  |
| `blur_type` | `gaussian`, `box`, `defocus`, `surface` | `gaussian` |  |
| `radius` | 0 to 128 | `3` | Reach of the blur in pixels. surface stops at 16. |
| `sigma` | 0.0 to 64.0 | `0.0` | gaussian: standard deviation in pixels, 0 = radius / 3. surface: color difference that still blurs, 0 = 0.15. Unused by box and defocus. |
| `invert_mask` | boolean | `False` |  |
| `working_space` | `linear`, `srgb` | `linear` | linear mixes pixels like light, so highlights spread and edges keep their brightness. srgb mixes the encoded values. |

**Outputs:** `image` (IMAGE), `mask` (MASK), `video` (VIDEO)

---

### 🔴 ImageOps Channels

![ImageOps Channels preview](docs/OpsChannels.gif)

Read one channel as image and mask, or rebuild an RGBA image from any channels.

**Inputs:**
- `image` (IMAGE/VIDEO, optional): IMAGE batch or VIDEO.
- `mask` (MASK, optional): The 'Mask' source of shuffle mode.

| Parameter | Values | Default | |
|---|---|---|---|
| `bypass` | boolean | `False` |  |
| `mode` | `extract`, `shuffle` | `extract` | extract reads one channel. shuffle routes a source to each output channel. |
| `channel` | `Red`, `Green`, `Blue`, `Alpha` | `Red` | Used in extract mode. |
| `out_r` | `R`, `G`, `B`, `A`, `Luma`, `Zero`, `One`, `Mask` | `R` | Used in shuffle mode. |
| `out_g` | `R`, `G`, `B`, `A`, `Luma`, `Zero`, `One`, `Mask` | `G` | Used in shuffle mode. |
| `out_b` | `R`, `G`, `B`, `A`, `Luma`, `Zero`, `One`, `Mask` | `B` | Used in shuffle mode. |
| `out_a` | `R`, `G`, `B`, `A`, `Luma`, `Zero`, `One`, `Mask` | `A` | Used in shuffle mode. |

**Outputs:** `image` (IMAGE), `mask` (MASK), `video` (VIDEO)

---

### 🎚️ ImageOps Mask Convert

![ImageOps Mask Convert preview](docs/OpsMaskConvert.gif)

Turn a mask into an image, or build a mask from a channel of an image.

**Inputs:**
- `image` (IMAGE/VIDEO, optional): Used for image -> mask.
- `mask` (MASK, optional): Used for mask -> image.

| Parameter | Values | Default | |
|---|---|---|---|
| `reverse` | boolean | `False` |  |
| `mask_source` | `auto`, `luma`, `max_rgb`, `saturation`, `red`, `green`, `blue`, `alpha` | `auto` | auto reads the alpha of a transparent image, else luma. |
| `black_point` | 0.0 to 1.0 | `0.0` | This level and below become 0. |
| `white_point` | 0.0 to 1.0 | `1.0` | This level and above become 1. |
| `antialias_radius` | 0.0 to 4.0 | `0.0` | Softens the edge before the levels, in pixels. |

**Outputs:** `image` (IMAGE), `mask` (MASK), `video` (VIDEO)

---

### ✂️ ImageOps Resize/Crop

![ImageOps Resize/Crop preview](docs/OpsCrop.gif)

Crop to a ratio and resize to a format. Crop Stitch puts the result back in place.

**Inputs:**
- `image` (IMAGE/VIDEO, optional): IMAGE batch or VIDEO.
- `mask` (MASK, optional): Matte that moves with the image.

| Parameter | Values | Default | |
|---|---|---|---|
| `bypass` | boolean | `False` |  |
| `aspect_ratio` | `custom`, `1:1`, `3:4`, `4:3`, `16:9`, `9:16` | `1:1` | Shape of the crop. custom uses width and height. |
| `width` | 1 to 8192 | `1024` |  |
| `height` | 1 to 8192 | `1024` |  |
| `sync_dimensions` | boolean | `True` | Keeps width and height at the chosen ratio while editing. |
| `crop_center_x` | 0.0 to 1.0 | `0.5` | Fraction of the source width. |
| `crop_center_y` | 0.0 to 1.0 | `0.5` | Fraction of the source height. |
| `crop_scale` | 0.05 to 1.0 | `1.0` | 1 is the largest crop of this ratio. |

**Outputs:** `image` (IMAGE), `mask` (MASK), `bbox` (IMAGEOPS_BBOX), `bounding_box` (BOUNDING_BOX), `video` (VIDEO)

---

### 🌀 ImageOps Distort

![ImageOps Distort preview](docs/OpsDistort.gif)

Displace pixels by a map, or read them at the positions of an STMap.

**Inputs:**
- `image` (IMAGE/VIDEO, optional): IMAGE batch or VIDEO.
- `displacement` (IMAGE/VIDEO, optional): Displacement map or STMap. Without it, those map sources leave the image unchanged.
- `mask` (MASK, optional): Displacement map in mask mode, else a matte that moves with the image.

| Parameter | Values | Default | |
|---|---|---|---|
| `bypass` | boolean | `False` |  |
| `map_source` | `source_channel`, `displacement_channel`, `stmap`, `mask` | `source_channel` | source_channel: the image itself. displacement_channel: the displacement input. stmap: the displacement input holds positions from 0 to 1. mask: the mask. |
| `x_channel` | `Red`, `Green`, `Blue`, `Alpha`, `Luma` | `Red` |  |
| `y_channel` | `Red`, `Green`, `Blue`, `Alpha`, `Luma` | `Green` |  |
| `strength_x` | -2048.0 to 2048.0 | `40.0` | Shift in pixels for a full map value. Unused by stmap. |
| `strength_y` | -2048.0 to 2048.0 | `40.0` | Shift in pixels for a full map value. Unused by stmap. |
| `blur_map` | 0.0 to 200.0 | `0.0` | Smooths the map, in pixels. |
| `centered_map` | boolean | `True` | Mid grey does not move, darker and brighter push in opposite directions. |
| `invert_map` | boolean | `False` |  |
| `filter` | `nearest`, `bilinear`, `bicubic` | `bilinear` |  |
| `edge_mode` | `border`, `reflection`, `zeros` | `border` | What is read outside the picture: edge pixels, a mirror, or nothing. |
| `invert_mask` | boolean | `False` |  |
| `flip_v` | boolean | `False` | For STMaps with V rising from the bottom, as Nuke and most 3D software write them. |

**Outputs:** `image` (IMAGE), `mask` (MASK), `video` (VIDEO)

---

### 🔄 ImageOps Transform

![ImageOps Transform preview](docs/OpsTransform.gif)

Move, rotate, scale, skew and flip around a pivot, in one resampling.

**Inputs:**
- `image` (IMAGE/VIDEO, optional): IMAGE batch or VIDEO.
- `mask` (MASK, optional): Matte that moves with the image.

| Parameter | Values | Default | |
|---|---|---|---|
| `bypass` | boolean | `False` |  |
| `translate_x` | -4096 to 4096 | `0` |  |
| `translate_y` | -4096 to 4096 | `0` |  |
| `rotate_deg` | -180.0 to 180.0 | `0.0` | Clockwise. |
| `scale` | 0.01 to 8.0 | `1.0` |  |
| `flip` | `none`, `horizontal`, `vertical`, `both` | `none` |  |
| `filter` | `nearest`, `bilinear`, `bicubic` | `bicubic` |  |
| `expand` | boolean | `False` | Resize the frame to hold the whole transformed picture. |
| `fill_mode` | `transparent`, `mirror`, `stretch`, `expand`, `color` | `transparent` | Area outside the picture. transparent: empty. mirror: reflected. stretch: the untransformed picture. expand: edge pixels. color: fill_color. |
| `fill_color` | color | `#000000` |  |
| `invert_mask` | boolean | `False` |  |
| `pivot_x` | -2.0 to 3.0 | `0.5` | Center of rotation and scale, as a fraction of the width. |
| `pivot_y` | -2.0 to 3.0 | `0.5` | Center of rotation and scale, as a fraction of the height. |
| `scale_x` | 0.01 to 8.0 | `1.0` | Multiplies scale horizontally. |
| `scale_y` | 0.01 to 8.0 | `1.0` | Multiplies scale vertically. |
| `skew_x` | -80.0 to 80.0 | `0.0` | Horizontal slant in degrees. |
| `skew_y` | -80.0 to 80.0 | `0.0` | Vertical slant in degrees. |

**Outputs:** `image` (IMAGE), `mask` (MASK), `video` (VIDEO)

---

### 📐 ImageOps Corner Pin

![ImageOps Corner Pin preview](docs/OpsCornerPin.gif)

Pin the four corners of the picture in perspective. Corners are fractions of the frame.

**Inputs:**
- `image` (IMAGE/VIDEO, optional): IMAGE batch or VIDEO.
- `mask` (MASK, optional): Matte that moves with the image.

| Parameter | Values | Default | |
|---|---|---|---|
| `bypass` | boolean | `False` |  |
| `tl_x` | -2.0 to 2.0 | `0.0` |  |
| `tl_y` | -2.0 to 2.0 | `0.0` |  |
| `tr_x` | -2.0 to 2.0 | `1.0` |  |
| `tr_y` | -2.0 to 2.0 | `0.0` |  |
| `bl_x` | -2.0 to 2.0 | `0.0` |  |
| `bl_y` | -2.0 to 2.0 | `1.0` |  |
| `br_x` | -2.0 to 2.0 | `1.0` |  |
| `br_y` | -2.0 to 2.0 | `1.0` |  |
| `filter` | `nearest`, `bilinear`, `bicubic` | `bilinear` |  |
| `supersample` | 1 to 4 | `1` | Renders larger, then reduces. Cleans strong perspective. |
| `fill_mode` | `transparent`, `mirror`, `stretch`, `expand`, `color` | `transparent` |  |
| `fill_color` | color | `#000000` |  |
| `invert_mask` | boolean | `False` | Without a mask, inverts the mask output. |

**Outputs:** `image` (IMAGE), `mask` (MASK), `video` (VIDEO)

---

### 🧱 ImageOps Pad Out

![ImageOps Pad Out preview](docs/OpsPadOut.gif)

Fit an image or video inside a target frame, like Resize And Pad Image. Move the image and drag its corners in the live preview.

**Inputs:**
- `image` (IMAGE/VIDEO, optional): IMAGE batch or VIDEO.

| Parameter | Values | Default | |
|---|---|---|---|
| `bypass` | boolean | `False` |  |
| `pad_left` | 0 to 4096 | `128` |  |
| `pad_top` | 0 to 4096 | `128` |  |
| `pad_right` | 0 to 4096 | `128` |  |
| `pad_bottom` | 0 to 4096 | `128` |  |
| `target_format` | `custom`, `1:1`, `3:4`, `4:3`, `16:9`, `9:16` | `custom` | Custom uses width and height. A ratio derives the height from the width. |
| `fill_mode` | `constant`, `edge_extend`, `reflect`, `blurry` | `constant` |  |
| `fill_color` | color | `#000000` |  |
| `blur_radius` | 0 to 512 | `32` |  |
| `invert_mask` | boolean | `False` | The mask normally marks the padded area as white. |
| `canvas_mode` | `fixed`, `legacy_padding` | `fixed` | Fixed uses the target dimensions. Legacy padding uses explicit margins, for older workflows. |
| `canvas_width` | 1 to 16384 | `1024` |  |
| `canvas_height` | 1 to 16384 | `1024` |  |
| `image_scale` | 0.001 to 1.0 | `1.0` | 1 fits the image inside the frame; 0.5 is half that size. You can also drag the corners in the live preview. |
| `position_x` | 0.0 to 1.0 | `0.5` | Drag the image in the live preview. 0 = left, 0.5 = center, 1 = right. |
| `position_y` | 0.0 to 1.0 | `0.5` | Drag the image in the live preview. 0 = top, 0.5 = center, 1 = bottom. |

**Outputs:** `image` (IMAGE), `mask` (MASK), `width` (INT), `height` (INT), `video` (VIDEO)

Pad Out follows the core **Resize And Pad Image** layout, with ComfyUI's native
**Format**, **Width**, **Height**, and **Image scale** widgets below the live
preview. A ratio such as `1:1` derives the height from the width and hides the
height widget. `custom` exposes both dimensions. A scale of 1 fits the image;
0.5 uses half that size. Drag the image to move it or drag a cyan corner to resize
it inside the fixed output frame. Fit image, Center and Reset view are separate
actions.

Padding color/mode, position coordinates, mask inversion and the legacy sizing
mode are advanced inputs. Controls that do not apply to the current mode stay
hidden: explicit margins in fixed mode, canvas dimensions in legacy padding mode,
color for non-constant fills, and blur radius for non-blurred fills. Saved input
IDs and values remain compatible. The mask marks padding as 1.

---

### 🎭 ImageOps Invert

![ImageOps Invert preview](docs/OpsInvert.gif)

Invert RGB, and optionally alpha.

**Inputs:**
- `image` (IMAGE/VIDEO, optional): IMAGE batch or VIDEO.
- `mask` (MASK, optional): Limits the effect: 0 keeps the source, 1 shows the result.

| Parameter | Values | Default | |
|---|---|---|---|
| `bypass` | boolean | `False` |  |
| `invert_mask` | boolean | `False` |  |
| `invert_alpha` | boolean | `False` | Also invert the alpha channel of RGBA images. |

**Outputs:** `image` (IMAGE), `mask` (MASK), `video` (VIDEO)

---

### 🔮 ImageOps Spherize

![ImageOps Spherize preview](docs/OpsSpherize.gif)

Sphere, fisheye, lens distortion and 360 panorama projections.

**Inputs:**
- `image` (IMAGE/VIDEO, optional): IMAGE batch or VIDEO.
- `mask` (MASK, optional): Matte that moves with the image.

| Parameter | Values | Default | |
|---|---|---|---|
| `bypass` | boolean | `False` |  |
| `mode` | `spherize`, `fisheye`, `defisheye`, `latlong`, `unlatlong`, `lens` | `spherize` | spherize: bulge in a circle. fisheye: flat to fisheye. defisheye: fisheye to flat. latlong: view inside a 360 panorama. unlatlong: place a view in a panorama. lens: k1 and k2 distortion. |
| `strength` | 0.0 to 2.0 | `1.0` | Amount of the bulge. For fisheye and panorama modes, field of view: 1 = 90 degrees. |
| `invert` | boolean | `False` | Apply the opposite projection. |
| `filter` | `bilinear`, `bicubic`, `nearest` | `bilinear` |  |
| `edge_mode` | `border`, `reflection`, `zeros` | `border` | What is read outside the picture: edge pixels, a mirror, or nothing. |
| `size_mode` | `from_input`, `custom` | `from_input` |  |
| `width` | 64 to 8192 | `512` |  |
| `height` | 64 to 8192 | `512` |  |
| `k1` | -1.0 to 1.0 | `0.0` | lens mode: main radial distortion. Positive is barrel. |
| `k2` | -1.0 to 1.0 | `0.0` | lens mode: radial distortion toward the corners. |
| `yaw` | -180.0 to 180.0 | `0.0` | Panorama modes: look right. |
| `pitch` | -90.0 to 90.0 | `0.0` | Panorama modes: look up. |

**Outputs:** `image` (IMAGE), `mask` (MASK), `video` (VIDEO)

---

### 📏 ImageOps Clamp

![ImageOps Clamp preview](docs/OpsClamp.gif)

Limit RGB values to a range. Alpha is kept.

**Inputs:**
- `image` (IMAGE/VIDEO, optional): IMAGE batch or VIDEO.
- `mask` (MASK, optional): Limits the effect: 0 keeps the source, 1 shows the result.

| Parameter | Values | Default | |
|---|---|---|---|
| `bypass` | boolean | `False` |  |
| `min_v` | -10.0 to 10.0 | `0.0` | Values below are raised to this. |
| `max_v` | -10.0 to 10.0 | `1.0` | Values above are lowered to this. |
| `invert_mask` | boolean | `False` |  |

**Outputs:** `image` (IMAGE), `mask` (MASK), `video` (VIDEO)

---

### 🔀 ImageOps Merge

![ImageOps Merge preview](docs/OpsMerge.gif)

Composite a foreground on a background with a blend mode or an alpha operator (under, in, out, atop, xor, mask, stencil).

**Inputs:**
- `A` (IMAGE/VIDEO): Sets the size, length, audio and frame rate.
- `B` (IMAGE/VIDEO): Loops when shorter than the background.
- `mask` (MASK, optional): Limits the merge: 0 keeps the background.

| Parameter | Values | Default | |
|---|---|---|---|
| `bypass` | boolean | `False` |  |
| `mode` | 29 choices | `over` | mask keeps the background inside the foreground alpha, stencil keeps it outside. |
| `mix` | 0.0 to 1.0 | `1.0` |  |
| `foreground_fit` | `stretch`, `contain`, `fit`, `letterbox`, `pad`, `none`, `center`, `original` | `stretch` | contain, fit, letterbox and pad keep the aspect ratio. none, center and original keep the pixel size. |
| `blend_space` | `linear`, `srgb` | `linear` | linear mixes light. srgb matches design tools for modes such as overlay or soft light. |
| `invert_mask` | boolean | `False` |  |

**Outputs:** `image` (IMAGE), `mask` (MASK), `video` (VIDEO)

---

### 🌫️ ImageOps Noise

![ImageOps Noise preview](docs/OpsNoise.gif)

Animated procedural noise between two colors. The mask is the noise itself.

| Parameter | Values | Default | |
|---|---|---|---|
| `width` | 64 to 8192 | `1024` |  |
| `height` | 64 to 8192 | `1024` |  |
| `frame_length` | 1 to 256 | `1` | Number of frames to generate. |
| `fps` | 1.0 to 120.0 | `12.0` | Playback rate of the preview. |
| `seed` | 0 to 2147483647 | `0` |  |
| `basis` | `perlin`, `value`, `white` | `perlin` |  |
| `fractal_mode` | `none`, `fbm`, `turbulence`, `ridged` | `fbm` |  |
| `scale` | 1.0 to 4096.0 | `160.0` | Size of the largest features in pixels. |
| `octaves` | 1 to 12 | `5` | Layers of detail, each twice as fine. |
| `gain` | 0.0 to 1.0 | `0.5` | Strength of each octave relative to the previous one. |
| `offset_z` | -65536.0 to 65536.0 | `0.0` | Position in the evolution of the noise. |
| `animation_speed` | 0.0 to 512.0 | `1.0` | Evolution per frame. |
| `seamless` | boolean | `False` | Tile without visible seams. |
| `contrast` | 0.0 to 4.0 | `1.0` |  |
| `invert` | boolean | `False` |  |
| `low_color` | color | `#000000` | Color of the low values. |
| `high_color` | color | `#ffffff` | Color of the high values. |

**Outputs:** `image` (IMAGE), `mask` (MASK)

---

### 🖌️ ImageOps Paint

![ImageOps Paint preview](docs/OpsPaint.gif)

Paint on an image, a clip or a blank canvas, directly in the node.

**Inputs:**
- `image` (IMAGE/VIDEO, optional): Background to paint on.

| Parameter | Values | Default | |
|---|---|---|---|
| `bypass` | boolean | `False` |  |
| `width` | 64 to 4096 | `1024` | Canvas size when no image is connected. |
| `height` | 64 to 4096 | `1024` | Canvas size when no image is connected. |
| `sync_dimensions` | boolean | `True` |  |
| `bg_color` | color | `#000000` | Canvas color when no image is connected. |
| `tool` | `brush`, `eraser` | `brush` |  |
| `brush_edge` | `hard`, `soft` | `hard` |  |
| `brush_softness` | 0.0 to 1.0 | `0.5` | Falloff of the soft brush. |
| `brush_color` | color | `#FFFFFF` |  |
| `brush_opacity` | 0.0 to 1.0 | `1.0` |  |
| `brush_size` | 1 to 256 | `10` |  |
| `brush_pressure_size` | boolean | `True` |  |
| `brush_pressure_opacity` | boolean | `True` |  |
| `brush_tilt_size` | boolean | `False` |  |
| `overlay_format` | `png`, `webp` | `png` | Storage of the strokes in the workflow. |
| `overlay_data` | string |  |  |
| `overlay_layers` | string |  |  |
| `invert_mask` | boolean | `False` |  |

**Outputs:** `image` (IMAGE), `source_image` (IMAGE), `mask` (MASK), `video` (VIDEO)

Mouse wheel changes the brush size, Ctrl+Z undoes, Ctrl+drag pans and Ctrl+wheel zooms. **Clear strokes** empties the paint layer.

The node still accepts older full-frame Base64 PNG `overlay_data` values. New preview payloads are cropped to the visible painted bounds and can use WebP when the browser supports it; `overlay_layers` accepts `{"layers":[{"data":"...","opacity":1,"enabled":true}]}` for non-destructive multi-layer overlays.

---

### 🎬 ImageOps Comp

![ImageOps Comp preview](docs/OpsComp.gif)

Layer compositor. The first layer is at the back.

| Parameter | Values | Default | |
|---|---|---|---|
| `bypass` | boolean | `False` |  |
| `use_first_layer_size` | boolean | `True` | Format of the comp: the first connected layer, or width and height. |
| `auto_layering` | boolean | `False` | Use the size of the largest layer instead. |
| `width` | 1 to 8192 | `1024` |  |
| `height` | 1 to 8192 | `1024` |  |
| `background_color` | color | `#000000` |  |
| `layers_json` | string | `{"version":1,"layers":[]}` |  |
| `invert_mask` | boolean | `False` |  |
| `background` | `color`, `transparent` | `color` | color: opaque picture over background_color. transparent: RGBA picture, to composite again. |

**Outputs:** `image` (IMAGE), `mask` (MASK), `layers` (LAYERS)

`layers` is a core `LAYERS` document for the core layered image editor: first frame of each layer, without corner pin.

---

### ImageOps Grain

Film grain, identical on every device for a given seed.

**Inputs:**
- `image` (IMAGE/VIDEO, optional): IMAGE batch or VIDEO.
- `mask` (MASK, optional): Limits the effect: 0 keeps the source, 1 shows the result.

| Parameter | Values | Default | |
|---|---|---|---|
| `bypass` | boolean | `False` |  |
| `amount` | 0.0 to 1.0 | `0.08` |  |
| `blend_mode` | `add`, `overlay`, `soft_light` | `add` |  |
| `size` | 1.0 to 8.0 | `1.0` | Size of the grain in pixels. |
| `luma_response` | 0.0 to 1.0 | `0.0` | 0 is uniform. 1 keeps the grain in the midtones, as film does. |
| `monochrome` | boolean | `True` |  |
| `animated` | boolean | `True` | New grain on every frame. |
| `frame_length` | 1 to 256 | `1` | Frames to produce from a single image. |
| `fps` | 1.0 to 120.0 | `12.0` | Frame rate of the output when the input is not a VIDEO. |
| `seed` | 0 to 18446744073709551615 | `12345` |  |
| `invert_mask` | boolean | `False` |  |

**Outputs:** `image` (IMAGE), `mask` (MASK), `video` (VIDEO)

---

### ImageOps Camera Shake

Handheld camera motion on a clip, or on a still turned into a clip.

**Inputs:**
- `image` (IMAGE/VIDEO, optional): IMAGE batch or VIDEO.
- `mask` (MASK, optional): Matte that moves with the image.

| Parameter | Values | Default | |
|---|---|---|---|
| `bypass` | boolean | `False` |  |
| `translate_px` | 0.0 to 512.0 | `12.0` | Largest shift in pixels. |
| `rotate_deg` | 0.0 to 45.0 | `1.5` | Largest rotation in degrees. |
| `zoom` | 0.0 to 1.0 | `0.03` | Largest scale change. |
| `smoothing` | 0.0 to 0.98 | `0.65` | Inertia of the motion. |
| `shake_frequency` | 0.05 to 8.0 | `1.0` | Speed of the motion. |
| `frame_length` | 1 to 4096 | `24` | Frames to produce from a single image. |
| `fps` | 1.0 to 120.0 | `12.0` | Frame rate of the output when the input is not a VIDEO. |
| `seed` | 0 to 18446744073709551615 | `12345` |  |
| `filter` | `nearest`, `bilinear`, `bicubic` | `bilinear` |  |
| `fill_mode` | `transparent`, `mirror`, `stretch`, `expand`, `color` | `mirror` |  |
| `fill_color` | color | `#000000` |  |
| `invert_mask` | boolean | `False` |  |

**Outputs:** `image` (IMAGE), `mask` (MASK), `video` (VIDEO)

---

### ImageOps Keyer

Pull a matte from a screen color or from luma, clean it, and despill the foreground.

**Inputs:**
- `image` (IMAGE/VIDEO, optional): IMAGE batch or VIDEO.
- `mask` (MASK, optional): Garbage matte: areas at 0 are removed whatever the key.

| Parameter | Values | Default | |
|---|---|---|---|
| `bypass` | boolean | `False` |  |
| `mode` | `color`, `luma`, `chroma` | `color` | color: RGB distance. chroma: hue and saturation only, for unevenly lit screens. luma: brightness. |
| `key_color` | color | `#00ff00` |  |
| `key_colors` | string |  | Colors picked in the preview, as a JSON list. |
| `tolerance` | 0.0 to 1.0 | `0.25` | Distance to the key that is fully transparent. |
| `softness` | 0.0 to 1.0 | `0.1` | Width of the transition after the tolerance. |
| `gain` | 0.0 to 4.0 | `1.0` | Multiplies the matte. |
| `blur` | 0.0 to 64.0 | `0.0` | Softens the matte, in pixels. |
| `despill` | 0.0 to 1.0 | `0.0` | Removes the screen color reflected on the foreground. |
| `invert` | boolean | `False` | Keep the keyed color instead. |
| `invert_mask` | boolean | `False` |  |
| `clip_black` | 0.0 to 1.0 | `0.0` | Matte values below become transparent. |
| `clip_white` | 0.0 to 1.0 | `1.0` | Matte values above become opaque. |
| `grow` | -64 to 64 | `0` | Expands the matte in pixels. Negative values erode it. |
| `despill_mode` | `average`, `max`, `min` | `average` | Limit of the screen channel: average, highest or lowest of the two others. |
| `output` | `straight`, `premultiplied`, `matte` | `straight` | straight for ImageOps Merge and Comp. premultiplied shows the subject on black. matte shows the key. |

**Outputs:** `image` (IMAGE), `mask` (MASK), `video` (VIDEO)

`color` measures the RGB distance to the key colors. `chroma` ignores brightness, for unevenly lit screens. `luma` keys on brightness. Ctrl+click with Pick adds a key color, Alt+click removes the nearest one.

---

### ImageOps Text

Draw text over an image or a clip.

**Inputs:**
- `image` (IMAGE/VIDEO, optional): IMAGE batch or VIDEO.
- `mask` (MASK, optional): Limits the effect: 0 keeps the source, 1 shows the result.

| Parameter | Values | Default | |
|---|---|---|---|
| `bypass` | boolean | `False` |  |
| `text` | string | `ImageOps Text` |  |
| `x` | -2.0 to 3.0 | `0.5` | Fraction of the width. |
| `y` | -2.0 to 3.0 | `0.5` | Fraction of the height, at the top of the text. |
| `font_size` | 1 to 512 | `64` |  |
| `supersample` | 1 to 4 | `1` | Renders larger, then reduces, for smoother edges. |
| `color` | color | `#ffffff` |  |
| `opacity` | 0.0 to 1.0 | `1.0` |  |
| `align` | `left`, `center`, `right` | `center` |  |
| `line_spacing` | 0 to 256 | `4` |  |
| `stroke_width` | 0 to 64 | `0` |  |
| `stroke_color` | color | `#000000` |  |
| `invert_mask` | boolean | `False` |  |
| `font_path` | string |  | File name of a font placed in the fonts folder of this pack. |

**Outputs:** `image` (IMAGE), `mask` (MASK), `video` (VIDEO)

---

### ImageOps Frame Range

Choose the frames of a clip, then their order, speed, holds and length. The audio follows the frames.

**Inputs:**
- `image` (IMAGE/VIDEO, optional): IMAGE batch or VIDEO.
- `mask` (MASK, optional): Matte of the clip. It goes through the same frames.
- `video` (VIDEO, optional): Connect the VIDEO source here for the native Video Edit player.
- `video_edit` (VIDEO_EDIT, optional)

| Parameter | Values | Default | |
|---|---|---|---|
| `bypass` | boolean | `False` |  |
| `select` | `range`, `frames`, `single_frame` | `range` | range: from trim_start to trim_end. frames: a written list. single_frame: one frame, held by the length. |
| `trim_start` | -10000000 to 10000000 | `0` | First frame kept. -24 starts 24 frames before the end. |
| `trim_end` | -10000000 to 10000000 | `-1` | Last frame kept. -1 is the last frame of the clip. |
| `step` | 1 to 10000 | `1` | Keep one frame out of this many. |
| `frames` | string | `0-23` | Frames and ranges in playing order: 0-10, 24, 30-90:5. -1 is the last frame, 20-10 plays backwards, ~8 spreads 8 frames evenly. |
| `single_frame` | -10000000 to 10000000 | `0` | Frame kept. -1 is the last frame of the clip. |
| `direction` | `forward`, `reverse`, `bounce` | `forward` | bounce plays forward then backwards, without doubling the ends so it loops. |
| `speed` | 0.05 to 100.0 | `1.0` | 2 plays twice as fast. Frames are dropped or repeated, never blended. |
| `fps` | 0.0 to 1000.0 | `0.0` | Frame rate of the result, for the same duration. 0 keeps the rate of the clip. |
| `hold_start` | 0 to 10000000 | `0` | Extra copies of the first frame, before the clip. |
| `hold_end` | 0 to 10000000 | `0` | Extra copies of the last frame, after the clip. |
| `length_mode` | `selection`, `source`, `custom` | `selection` | selection: as many frames as chosen. source: the length of the input clip. custom: the length below. |
| `length` | 1 to 10000000 | `24` | Frames of the result. A longer clip is cut. |
| `fill` | `loop`, `hold` | `loop` | A clip shorter than the length starts again, or holds its last frame. |
| `editor_mode` | `interactive`, `video_edit` | `interactive` | video_edit sets the range with ComfyUI's own video player. Connect the source to video. |
| `image_fps` | 1.0 to 1000.0 | `24.0` | Frame rate of an IMAGE batch. |

**Outputs:** `image` (IMAGE), `frame_count` (INT), `video` (VIDEO), `mask` (MASK), `fps` (FLOAT), `frame_indices` (STRING)

Under the preview, drag the ends of the bar to set the range, or its middle to move it. Click the ruler to stop on a frame. **Start at the current frame** and **End at the current frame** use the frame on screen. With the timeline focused, Space plays, the arrows move by one frame (ten with Shift), Home and End go to the ends.

- The choice is applied in this order: selection, direction, speed, holds, length.
- `mask` output: the same frames of the mask input, or the alpha of the clip.
- `frame_indices` lists the source frame of every output frame.
- Audio follows cuts, speed (the pitch changes with it), reverse and loops. Held frames are silent.
- `editor_mode=video_edit` uses ComfyUI's own video player to set the range. Connect the source to `video`. Direction, speed, holds and length still apply.

---

### ImageOps Append

Edit clips on a timeline: trim, slip, split, reorder and repeat them, with transitions and their audio. Sizes, frame rates and sample rates are matched.

**Inputs:**
- `clips` (IMAGE/VIDEO): `image_1`, `image_2`… A new socket appears when the last one is connected, up to 100.
- `audio` (AUDIO, optional): Soundtrack for the whole edit.

| Parameter | Values | Default | |
|---|---|---|---|
| `bypass` | boolean | `False` | Return the first connected clip, whole. |
| `edit` | string | `{"version":2,"clips":[]}` | Written by the timeline. Without clips, each connected one plays once. |
| `size` | `first`, `largest` | `first` | Frame size: that of the first clip of the timeline, or the largest width and height. |
| `fit` | `contain`, `cover`, `stretch`, `center` | `contain` | Clips of another size: whole with margins, cropped to fill, stretched, or centered at their own size. |
| `margins` | `color`, `transparent` | `color` | transparent returns RGBA. |
| `margin_color` | color | `#000000` |  |
| `fps` | 0.0 to 1000.0 | `0.0` | Frame rate of the edit; other clips are converted to it. 0 is the rate of the first VIDEO, or image_fps. |
| `transition` | `cut`, `crossfade`, `fade_black` | `cut` | At each cut. A crossfade overlaps the clips, so the edit gets shorter. |
| `transition_frames` | 1 to 10000 | `12` | At most half of each clip. |
| `audio_mode` | `replace`, `mix` | `replace` | The soundtrack replaces the audio of the clips, or plays over it. |
| `audio_gain` | 0.0 to 4.0 | `1.0` | Volume of the soundtrack. |
| `image_fps` | 1.0 to 1000.0 | `24.0` | Frame rate of the IMAGE clips. |
| `still_frames` | 1 to 100000 | `1` | Length of a single IMAGE, in frames at image_fps. |

**Outputs:** `image` (IMAGE), `frame_count` (INT), `width` (INT), `height` (INT), `video` (VIDEO), `fps` (FLOAT)

The timeline under the preview shows the edit. Each connected clip plays once until you change it.

- Drag a clip to reorder it, or its ends to trim it. Alt+drag slides the source under a clip without moving its cuts.
- `clip` chooses the clip that position, first frame, last frame and clip volume change.
- **Split at the current frame**, **Duplicate clip** and **Delete clip** edit the chosen clip. A source can appear several times.
- With the timeline focused: Space plays, the arrows move by one frame (ten with Shift), Home and End go to the ends, I and O trim the clip to the current frame, S splits it, D duplicates it and Delete removes it.
- The preview reads frame counts and rates from video files. The length of a batch made by another node is known after a run.
- Clips with the same size, rate and codec, used whole, are joined without being decoded in the `video` output.

---

### ImageOps Constant

Flat color, checkerboard or grid.

| Parameter | Values | Default | |
|---|---|---|---|
| `mode` | `constant`, `checkerboard`, `grid` | `constant` |  |
| `width` | 1 to 8192 | `1024` |  |
| `height` | 1 to 8192 | `1024` |  |
| `aspect_ratio` | `custom`, `1:1`, `3:4`, `4:3`, `16:9`, `9:16` | `custom` | Shrinks the width or the height to this ratio. |
| `frame_count` | 1 to 4096 | `1` |  |
| `color` | color | `#ffffff` |  |
| `color_b` | color | `#000000` | Second color of the checkerboard, background of the grid. |
| `alpha` | 0.0 to 1.0 | `1.0` |  |
| `tile_size` | 1 to 2048 | `64` | Size of a tile, or spacing of the grid. |
| `offset_x` | -8192 to 8192 | `0` |  |
| `offset_y` | -8192 to 8192 | `0` |  |

**Outputs:** `image` (IMAGE), `mask` (MASK), `width` (INT), `height` (INT), `frame_count` (INT)

---

### ImageOps Ramp

Linear or radial gradient between two colors.

| Parameter | Values | Default | |
|---|---|---|---|
| `width` | 1 to 8192 | `1024` |  |
| `height` | 1 to 8192 | `1024` |  |
| `frame_count` | 1 to 4096 | `1` |  |
| `color_a` | color | `#ffffff` | Color at the start point. |
| `color_b` | color | `#000000` | Color at the end point. |
| `alpha` | 0.0 to 1.0 | `1.0` |  |
| `start_x` | -2.0 to 3.0 | `0.0` | Fraction of the width. |
| `start_y` | -2.0 to 3.0 | `0.5` | Fraction of the height. |
| `end_x` | -2.0 to 3.0 | `1.0` | Fraction of the width. |
| `end_y` | -2.0 to 3.0 | `0.5` | Fraction of the height. |
| `ramp_shape` | `linear`, `radial` | `linear` | radial is a circle centered on the start point. |
| `ramp_mode` | `linear`, `ease_in`, `ease_out`, `smoothstep` | `linear` |  |
| `invert` | boolean | `False` |  |

**Outputs:** `image` (IMAGE), `mask` (MASK), `width` (INT), `height` (INT), `frame_count` (INT)

---

### ImageOps Crop Stitch

Put an edited crop back in the original, at the place given by the bbox or the mask.

**Inputs:**
- `original` (IMAGE/VIDEO): Image or video before the crop.
- `crop` (IMAGE/VIDEO): Edited crop to put back.
- `crop_mask` (MASK, optional): What the patch may cover. `mask_space` tells which picture it was made for.
- `crop_bbox` (IMAGEOPS_BBOX, optional): bbox of ImageOps Crop. Without it, the bounds of Crop Mask are used.
- `bounding_box` (BOUNDING_BOX, optional): Core BOUNDING_BOX in original pixels, used when Crop Bbox is not connected.

| Parameter | Values | Default | |
|---|---|---|---|
| `bypass` | boolean | `False` |  |
| `feather` | 0 to 128 | `0` | Fades the patch toward the inside, in pixels. Edges on the image border stay full. |
| `edge_grow` | -64 to 64 | `0` | Grows or shrinks the patch before the feather, inside the crop. |
| `edge_color_match` | 0.0 to 1.0 | `0.0` | Shifts the color of the patch so its border matches the original. |
| `mask_space` | `crop`, `original` | `crop` | crop: Crop Mask covers the crop, like the mask output of Crop. original: it covers the whole original. Without a box, it always covers the original and its bounds place the patch. |

Connect the `bbox` of Crop to `crop_bbox` and the edited picture to `crop`. A box taken on another size of the picture is scaled, so a crop made on a small copy can be stitched in the full-size original.

The preview shows the stitched result. `view` switches it to the original, the edited crop or the matte. When the edited crop comes from a sampler or another node without a live preview, run the queue once: the preview then stitches the crop of that run, and still follows `feather`, `edge_grow` and `edge_color_match`. The line under it tells when the Crop has moved since.

**Outputs:** `image` (IMAGE), `mask` (MASK), `video` (VIDEO)

---

### 🌑 ImageOps Vignette

Darken or tint the frame edges with a round falloff.

**Inputs:**
- `image` (IMAGE/VIDEO, optional): IMAGE batch or VIDEO.
- `mask` (MASK, optional): Limits the effect: 0 keeps the source, 1 shows the result.

| Parameter | Values | Default | |
|---|---|---|---|
| `bypass` | boolean | `False` |  |
| `amount` | 0.0 to 1.0 | `0.5` |  |
| `size` | 0.0 to 2.0 | `1.0` | Distance from the center, in units of the short side, where the vignette is full. |
| `softness` | 0.01 to 2.0 | `0.6` | Width of the falloff inside size. |
| `center_x` | -1.0 to 2.0 | `0.5` |  |
| `center_y` | -1.0 to 2.0 | `0.5` |  |
| `color` | color | `#000000` | Color the edges fade to. |
| `invert_mask` | boolean | `False` |  |

**Outputs:** `image` (IMAGE), `mask` (MASK), `video` (VIDEO)

---

### 🌈 ImageOps Chromatic Aberration

Lateral chromatic aberration: scales red and blue in opposite directions around a center.

**Inputs:**
- `image` (IMAGE/VIDEO, optional): IMAGE batch or VIDEO.
- `mask` (MASK, optional): Limits the effect: 0 keeps the source, 1 shows the result.

| Parameter | Values | Default | |
|---|---|---|---|
| `bypass` | boolean | `False` |  |
| `amount` | -30.0 to 30.0 | `2.0` | Shift in pixels at the frame corner. Positive moves red outward and blue inward. |
| `center_x` | -1.0 to 2.0 | `0.5` |  |
| `center_y` | -1.0 to 2.0 | `0.5` |  |
| `invert_mask` | boolean | `False` |  |

**Outputs:** `image` (IMAGE), `mask` (MASK), `video` (VIDEO)

---

### ✨ ImageOps Bloom

Glow that spreads from the highlights and adds to the image.

**Inputs:**
- `image` (IMAGE/VIDEO, optional): IMAGE batch or VIDEO.
- `mask` (MASK, optional): Limits the effect: 0 keeps the source, 1 shows the result.

| Parameter | Values | Default | |
|---|---|---|---|
| `bypass` | boolean | `False` |  |
| `threshold` | 0.0 to 4.0 | `0.8` | Image value above which pixels start to glow. |
| `intensity` | 0.0 to 4.0 | `0.5` | Strength of the added glow. |
| `radius` | 0 to 128 | `12` | Reach of the glow in pixels. |
| `invert_mask` | boolean | `False` |  |
| `working_space` | `linear`, `srgb` | `linear` | linear mixes pixels like light, so highlights spread and edges keep their brightness. srgb mixes the encoded values. |

**Outputs:** `image` (IMAGE), `mask` (MASK), `video` (VIDEO)

---

### 🔵 ImageOps Defocus

Depth of field from a depth map, with shaped bokeh and near blur spreading over the focus.

**Inputs:**
- `image` (IMAGE/VIDEO, optional): IMAGE batch or VIDEO.
- `depth` (IMAGE/VIDEO, optional): Depth map, read as luma.
- `shape_texture` (IMAGE/VIDEO, optional): Picture of the bokeh for the custom shape.
- `mask` (MASK, optional): Limits the effect: 0 keeps the source, 1 shows the result.

| Parameter | Values | Default | |
|---|---|---|---|
| `bypass` | boolean | `False` |  |
| `focus_distance` | 0.0 to 1.0 | `0.5` | Depth that stays sharp. 0 is near and 1 is far. |
| `focus_range` | 0.0 to 0.99 | `0.05` | Depth around the focus that stays sharp. |
| `max_blur_radius` | 0 to 128 | `24` | Radius of the bokeh in pixels at the depth farthest from the focus. |
| `num_layers` | 2 to 32 | `8` | Blur levels on each side of the focus. More is smoother and slower. |
| `bokeh_shape` | `circle`, `hexagon`, `octagon`, `custom` | `circle` | custom uses shape_texture, or a circle without it. |
| `highlight_threshold` | 0.0 to 2.0 | `0.9` | Image value above which blurred pixels gain light. |
| `highlight_boost` | 0.0 to 8.0 | `1.5` | Light added to the highlights. |
| `invert_depth` | boolean | `False` | For depth maps where white is near. |
| `invert_mask` | boolean | `False` |  |
| `working_space` | `linear`, `srgb` | `linear` | linear mixes pixels like light, so highlights spread and edges keep their brightness. srgb mixes the encoded values. |

**Outputs:** `image` (IMAGE), `mask` (MASK), `video` (VIDEO)

---

### 🔵 ImageOps Roto

Draw and animate bezier shapes to cut a matte.

**Inputs:**
- `image` (IMAGE/VIDEO, optional): IMAGE batch or VIDEO.

| Parameter | Values | Default | |
|---|---|---|---|
| `bypass` | boolean | `False` |  |
| `feather` | 0.0 to 512.0 | `0.0` | Softens the final matte, in pixels. |
| `expand` | -512.0 to 512.0 | `0.0` | Grows or shrinks every shape, in pixels. |
| `opacity` | 0.0 to 1.0 | `1.0` |  |
| `invert` | boolean | `False` |  |
| `frame_offset` | -1000000 to 1000000 | `0` | Keyframe read by the first frame of the clip. |
| `view` | `overlay`, `matte`, `result` | `overlay` | Live preview only: the matte over the source, the matte, or the source cut by the matte. |
| `width` | 64 to 8192 | `1024` | Matte size when no image is connected. |
| `height` | 64 to 8192 | `1024` | Matte size when no image is connected. |
| `shapes` | string |  |  |

**Outputs:** `image` (IMAGE), `mask` (MASK), `video` (VIDEO)

**Editor (native controls and preview canvas):**
- `tool`: **Select** (V), **Bezier** (B, click to add points and drag to pull handles, click the first point or Enter to close), **Ellipse** (E, Shift for a circle), **Rect** (R, Shift for a square), **Free** (F, the stroke becomes a smooth closed bezier)
- Select tool: drag points and handles (Alt breaks the tangent), drag a shape to move it, double-click a segment to add a point, Delete removes the point or shape, **Smooth** (S) / **Corner** (C) convert the selected point
- `shape` lists the shapes. The controls below it set the operation (`add`, `subtract`, `intersect`), visibility, feather, opacity and draw order of the chosen one
- Keyframes: pick a frame with the **Frame** slider (or **Hold**), then edit. **Set key** (K) makes a shape animated; edits on an animated shape auto-key at the current frame and points are interpolated linearly between keys. Adding or deleting a point applies to every key
- Ctrl+Z / Ctrl+Shift+Z undo and redo; Ctrl+drag pans and Ctrl+wheel zooms the preview

Hold seeks upstream video files by time using the video's frame rate (24 fps when unknown); for exact frame matching connect a source whose frame rate is known.

---

### 👁️ ImageOps Preview

Viewer for an image, a video or a mask. The image, mask and video go through unchanged.

**Inputs:**
- `image` (IMAGE/VIDEO, optional): IMAGE batch or VIDEO.
- `image_b` (IMAGE/VIDEO, optional): Picture to compare with. When it is not connected, the last run is compared.
- `mask` (MASK, optional)

| Parameter | Values | Default | |
|---|---|---|---|
| `view` | `a`, `b`, `wipe`, `side_by_side`, `difference` | `a` | B is fitted to A. A shorter B repeats. |
| `wipe_position` | 0.0 to 1.0 | `0.5` | Place of the split. Drag on the picture to move it. |
| `channels` | `rgb`, `red`, `green`, `blue`, `luma`, `mask`, `mask_overlay` | `rgb` | mask: the connected mask, else the alpha. |
| `exposure` | -10.0 to 10.0 | `0.0` | In stops, after the compare, so it also amplifies a difference. |
| `gamma` | 0.1 to 5.0 | `1.0` | |
| `format` | `images`, `contact_sheet`, `animated_webp`, `animated_gif` | `images` | What a run saves. images: first 16 frames. contact_sheet: 16 frames spread over the clip. animated: up to 240 frames. |
| `save_view` | boolean | `false` | Save what the viewer shows instead of the plain picture. |

**Outputs:** `image` (IMAGE), `mask` (MASK), `video` (VIDEO)

**Live controls**, not saved in the workflow:
- `frame` follows the playback and goes to a frame. Click the picture, then use Left and Right to step and Space to play.
- `scope` draws a histogram, waveform, RGB waveform or vectorscope of the whole picture.
- The line under the picture gives the position and the 8-bit colors of A and B under the pointer.

When the picture comes from a sampler or another node without a live preview, run the queue once: the viewer then plays the pictures of that run, up to 240 frames, and so do the ImageOps nodes after it. While `save_view` is off, changing the view does not run the next nodes again.

---

## 🔧 Bypass Mode

All processing nodes expose a **`bypass`** parameter (boolean). When enabled:
- ✅ Node returns input unchanged
- ✅ Live preview skips applying the operation
- ✅ Useful for A/B comparison and workflow debugging

---

## 🖥️ Live Preview (Frontend)

The browser computes the live preview with the same math as the backend, on a reduced picture. `tests/golden/` holds outputs of the real nodes, and the frontend tests compare the preview with them.

- Values are 8-bit, so what goes above white is clipped in the preview.
- Pixel parameters such as a radius or an offset are scaled to the preview size.
- Defocus shows at most 4 depth slices with a disk aperture. The queued result uses `num_layers` and `bokeh_shape`.

### Interop Support

| Source | Adapters |
|--------|----------|
| **Core** | Basic invert/sharpen/blend (best effort) |
| **WAS** | Heuristics for common nodes |
| **VHS** | Video frame sources |
| **Generic** | Fallback adapter |

> ⚠️ **Fail-Soft**: Unsupported nodes don't break the graph - they simply bypass preview processing.

---

## ⚙️ Configuration

### Playback
Previews that move (videos, image batches, Noise, Grain, Camera Shake, Frame Range, Append and the nodes after them) have a `play` control. Space does the same once the preview is clicked. Previews fed by the same source pause together. `play` is not saved in the workflow. Roto uses its own hold control.

Dragging a setting or a handle pauses playback on the current frame, which keeps updating, and playback resumes on release. A preview you paused stays paused. On the Frame Range and Append timelines, moving the playhead leaves it where you drop it.

### Live Preview Settings
Open ComfyUI settings and search for "ImageOps": idle, playback and editing preview sizes, refresh delay and the graph size limit. The command palette also offers "ImageOps: Refresh all live previews".

Values saved earlier in `localStorage` (for example `localStorage["imageops.preview.canvasSize"] = 512`) still apply until the matching setting is changed.

### Memory Limit
A node refuses to allocate more than this for one result, with an error that names the size.
```bash
IMAGEOPS_MAX_ALLOC_MB=8192  # Default, in MB
```

### Compute Device
Color Correct, Vignette, Clamp, Invert, Chromatic Aberration, Bloom, Grain, Camera Shake, Transform, Spherize and Corner Pin process on ComfyUI's torch device when the frames fit in free memory, then return them to the intermediate device. Otherwise they keep running on the device the frames are on.
```bash
IMAGEOPS_COMPUTE_DEVICE=cpu  # Default: auto. "cpu" keeps every node on the input tensor's device
```

### Animated Preview Transcoding
GIF, animated WebP and video previews are transcoded to VP9 WebM with PyAV (already required by ComfyUI) and cached in ComfyUI's temp folder. No external ffmpeg is needed.

---

## 📝 Notes & Troubleshooting

### ⚠️ Deprecation Warnings
If ComfyUI logs `[DEPRECATION WARNING]`, another extension is using legacy frontend APIs. This doesn't affect ImageOps functionality.

### 🎥 Video/Frame Sources
Some packs expose video via custom types. Best results when upstream provides frames as `IMAGE` batches.

### 🔌 Input Types
- **IMAGE**: Standard ComfyUI image batches `[B, H, W, C]`
- **VIDEO**: Frame sources from video nodes (VHS, etc.)
- **MASK**: Single-channel masks `[B, H, W]`

### 🎨 Blend Modes Reference (ImageOps Merge)

| Mode | Description |
|------|-------------|
| `over` | Standard alpha compositing |
| `add` | Additive blending (brightens) |
| `multiply` | Multiply colors (darkens) |
| `screen` | Screen blend (brightens) |
| `overlay` | Contrast-boosting multiply/screen mix |
| `soft_light` | Softer overlay variant |
| `difference` | Absolute difference |
| `lighten` | Maximum of each channel |
| `darken` | Minimum of each channel |
| `color_dodge` | Brightens base to reflect the blend color |
| `color_burn` | Darkens base to reflect the blend color |
| `exclusion` | Lower-contrast difference |
| `hard_light` | Overlay driven by the blend color |
| `subtract` | Base minus blend color |
| `divide` | Base divided by blend color |
| `linear_burn` | Base plus blend color minus one |
| `linear_light` | Base plus twice the blend color minus one |
| `vivid_light` | Color burn/dodge split at the blend color midpoint |
| `pin_light` | Lighten/darken split at the blend color midpoint |
| `hard_mix` | Binary result from vivid light |
| `grain_extract` | Base minus blend color, centered on 0.5 |
| `grain_merge` | Base plus blend color, centered on 0.5 |

Merge offers every mode. Comp only offers the modes its canvas preview can render (up to `hard_light`).

### 🎛️ Compositor Blend Modes

| Mode | Canvas Operation |
|------|------------------|
| `over` | source-over |
| `add` | lighter |
| `multiply` | multiply |
| `screen` | screen |
| `overlay` | overlay |
| `soft_light` | soft-light |
| `difference` | difference |
| `lighten` | lighten |
| `darken` | darken |
| `color_dodge` | color-dodge |
| `color_burn` | color-burn |
| `exclusion` | exclusion |
| `hard_light` | hard-light |

---

## 🏗️ Technical Details

### Batch Processing
All nodes process batches natively:
- Single images: `[1, H, W, C]`
- Image sequences: `[B, H, W, C]`
- Video frames: `[B, H, W, C]`

### Mask Handling
- Filters (Color Correct, Blur, Grain, Bloom...) use `mask` as an effect mask: the result is mixed with the source.
- Geometry nodes (Transform, Corner Pin, Spherize, Camera Shake, Crop) move `mask` with the picture. They do not apply it to the picture.
- The mask output is the connected mask, or the alpha of the image when none is connected. `invert_mask` inverts it.
- RGBA is straight (not premultiplied) between nodes. Warps, blurs and merges premultiply internally.

### Color Space
- Sockets carry sRGB values as everywhere in ComfyUI. Values outside 0-1 are kept.
- Blur, Bloom, Defocus and Merge mix light in linear by default. Set `working_space` or `blend_space` to `srgb` for the previous look.
- Luma weights: `[0.2126, 0.7152, 0.0722]` (Rec. 709)

### Performance
- Live preview uses optimized canvas rendering
- Recursive render cache limit: 64 nodes

---

## 📄 License

See [LICENSE](LICENSE).

---

## 🙏 Credits

**Author**: Majoor  
**Category**: `image/imageops`

---

## 📋 Changelog

See [CHANGELOG.md](CHANGELOG.md).

---

<div align="center">

**Made with ❤️ for the ComfyUI community**

[Report Issues](https://github.com/MajoorWaldi/ComfyUI-Majoor-ImageOps/issues) • [Request Features](https://github.com/MajoorWaldi/ComfyUI-Majoor-ImageOps/issues)

</div>
