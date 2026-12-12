// Shared mutable pipeline state (read every frame by the GL loop, written by React).

export const DEFAULT_ADJ = {
  exposure: 0,        // -2..2 stops
  brightness: 0,      // -1..1
  contrast: 0,        // -1..1
  highlights: 0,      // -1..1 (positive = recover)
  shadows: 0,         // -1..1 (positive = lift)
  whites: 0,          // -1..1
  blacks: 0,          // -1..1
  temperature: 0,     // -1..1 (warm+)
  tint: 0,            // -1..1 (green+)
  hue: 0,             // -180..180 deg
  saturation: 0,      // -1..1
  vibrance: 0,        // -1..1
  gamma: 1,           // 0.5..2
  sharpness: 0,       // 0..1
  // Per-channel lift / gamma / gain (curves-style grading)
  liftR: 0, liftG: 0, liftB: 0,     // -0.5..0.5
  gammaR: 1, gammaG: 1, gammaB: 1,  // 0.5..2
  gainR: 1, gainG: 1, gainB: 1,     // 0.5..2
  skinProtect: 0,     // 0..1 — protects skin tones from vibrance/saturation
  lowLight: 0         // 0..1 — temporal-free denoise + shadow lift for dark scenes
};

export const DEFAULT_FX = {
  blurBg: false,
  blurAmount: 50,     // 0..100
  bgMode: 'off',      // off | blur | image  (image = virtual background)
  faceZoom: false,
  faceZoomLevel: 1.6, // 1..3
  faceSmooth: 60,     // 0..100
  headroom: 30,       // 0..100 — face sits this far below the top (auto-framing)
  cropOn: false,
  cropZoom: 1.5,      // 1..4
  cropX: 0.5,         // normalized source-space center (GL y-up)
  cropY: 0.5,
  cropAspect: 'free', // free | 16:9 | 9:16 | 4:3 | 3:4 | 1:1 | 21:9
  outAspect: '16:9',  // output/preview shape: auto | 16:9 | 9:16 | 4:3 | 3:4 | 1:1 | 21:9
  fitMode: 'crop',    // crop = fill & crop to the output shape · blur = full feed + blurred bars
  vignette: 0,        // 0..1
  grain: 0,           // 0..1
  mirror: false,
  rotate: 0,          // 0..3 (x90deg)
  grid: false,
  gestures: false,    // hand-gesture control
  smooth: false       // jitter-buffered preview pacing
};

export const PRESETS = {
  Natural: {},
  Vivid: { vibrance: 0.45, contrast: 0.12, saturation: 0.1 },
  Warm: { temperature: 0.35, tint: -0.05, shadows: 0.1 },
  Cool: { temperature: -0.35, tint: 0.05, contrast: 0.08 },
  Cinematic: { contrast: 0.22, shadows: 0.18, highlights: 0.15, saturation: -0.12, temperature: 0.12, vignette: 0.35 },
  Mono: { saturation: -1, contrast: 0.15 },
  'Low light': { exposure: 0.7, shadows: 0.4, brightness: 0.12, sharpness: 0.25, lowLight: 0.6 }
};

export const pipeline = {
  adj: { ...DEFAULT_ADJ },
  fx: { ...DEFAULT_FX },
  bypass: false,
  splitCompare: false,   // left = original, right = processed
  splitPos: 0.5,
  // face crop (source-space center + scale), smoothed by the GL loop
  faceCenter: [0.5, 0.5],
  faceScale: 1,
  faceTarget: null, // [cx, cy] normalized or null
  // rotation carried by the stream itself (H.264 path); added to fx.rotate
  streamRotate: 0,
  // virtual background image (ImageBitmap) + LUT (3D texture data)
  bgImage: null,
  lut: null,          // { data: Float32Array, size }
  lutOn: false,
  lutName: '',
  // stats written by the pipeline
  stats: { fps: 0, decodeMs: 0, width: 0, height: 0, latencyEst: 0, rtt: 0, jitter: 0 },
  // output
  vcamActive: false,
  recording: false
};

export function applyPreset(name) {
  const p = PRESETS[name] || {};
  pipeline.adj = { ...DEFAULT_ADJ, ...p };
  if (p.vignette !== undefined) pipeline.fx = { ...pipeline.fx, vignette: p.vignette };
  return { adj: { ...pipeline.adj }, fx: { ...pipeline.fx } };
}

const CROP_ASPECTS = { '16:9': 16 / 9, '9:16': 9 / 16, '4:3': 4 / 3, '3:4': 3 / 4, '1:1': 1, '21:9': 21 / 9 };

/** Output aspect choices ('auto' follows the rotated source). */
export const OUT_ASPECTS = { '16:9': 16 / 9, '9:16': 9 / 16, '4:3': 4 / 3, '3:4': 3 / 4, '1:1': 1, '21:9': 21 / 9 };

/**
 * Crop region in source pixels for the current framing settings.
 * At zoom 1 a fixed aspect gives the largest centered rectangle of that aspect;
 * 'free' gives the whole frame. Higher zoom shrinks the region (pan & scan).
 * Returns { w, h, cx, cy } with cx/cy the clamped normalized source center.
 */
export function cropRegion(srcW, srcH, fx) {
  const z = Math.min(4, Math.max(1, fx.cropZoom || 1));
  let w, h;
  const a = CROP_ASPECTS[fx.cropAspect];
  if (a) {
    const srcA = srcW / srcH;
    let maxW, maxH;
    if (srcA > a) { maxH = srcH; maxW = srcH * a; }
    else { maxW = srcW; maxH = srcW / a; }
    w = maxW / z; h = maxH / z;
  } else {
    w = srcW / z; h = srcH / z;
  }
  const halfW = w / (2 * srcW);
  const halfH = h / (2 * srcH);
  const cx = Math.min(1 - halfW, Math.max(halfW, fx.cropX ?? 0.5));
  const cy = Math.min(1 - halfH, Math.max(halfH, fx.cropY ?? 0.5));
  return { w, h, cx, cy };
}

/** Effective rotation = user rotation + stream-carried rotation. */
export function effRotate(fx) {
  return ((fx.rotate | 0) + (pipeline.streamRotate | 0)) % 4;
}

/**
 * Output dimensions (virtual camera / recording) for the current framing.
 * Manual crop: the crop window itself, rotated upright. Otherwise the largest
 * rectangle of the selected output aspect inside the rotated source — the
 * image is cropped or blur-filled to this shape, never squeezed.
 */
export function outputDims(srcW, srcH, fx) {
  const rot = effRotate(fx);
  const ew = rot % 2 ? srcH : srcW;
  const eh = rot % 2 ? srcW : srcH;
  let w, h;
  if (fx.cropOn) {
    const r = cropRegion(srcW, srcH, fx);
    w = rot % 2 ? r.h : r.w;
    h = rot % 2 ? r.w : r.h;
  } else {
    const a = OUT_ASPECTS[fx.outAspect] || ew / eh;
    if (a >= ew / eh) { w = ew; h = ew / a; } else { h = eh; w = eh * a; }
  }
  w = Math.min(3840, Math.round(w)); h = Math.min(2160, Math.round(h));
  w -= w % 2; h -= h % 2;
  return { w: Math.max(64, w), h: Math.max(64, h) };
}

/** Aspect (w/h) the preview canvas should have for the current framing. */
export function previewAspect(srcW, srcH, fx) {
  const rot = effRotate(fx);
  if (fx.cropOn) {
    const r = cropRegion(srcW, srcH, fx);
    return rot % 2 ? r.h / r.w : r.w / r.h;
  }
  const ew = rot % 2 ? srcH : srcW;
  const eh = rot % 2 ? srcW : srcH;
  return OUT_ASPECTS[fx.outAspect] || ew / eh;
}