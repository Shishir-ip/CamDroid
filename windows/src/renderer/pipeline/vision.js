// Vision proxy: runs MediaPipe in a Web Worker (off the render thread) with a
// main-thread fallback. Face detection → auto-framing, segmentation → background
// blur/replace, gesture recognition → hands-free control.
import { FaceDetector, ImageSegmenter, FilesetResolver } from '@mediapipe/tasks-vision';
import { pipeline } from '../store.js';

let worker = null;
let workerReady = false;
let gesturesOk = false;
let initPromise = null;
let frameId = 0;
let latestMask = null;
let gestureCb = null;
let lastFaceTs = 0, lastSegTs = 0;
let lastTarget = null;

// fallback main-thread instances
let faceDetector = null, segmenter = null;

const copyCanvas = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(256, 144) : null;

export function visionReady() { return workerReady || !!(faceDetector && segmenter); }
export function gesturesAvailable() { return gesturesOk; }
export function onGesture(cb) { gestureCb = cb; }
export function consumeMask() { const m = latestMask; latestMask = null; return m; }

function applyFace(box) {
  // box = [cx, cyTop] normalized. Dead-zone: ignore tiny movements (anti-jitter).
  if (!box) { pipeline.faceTarget = null; lastTarget = null; return; }
  const t = [box[0], 1 - box[1]];
  if (lastTarget) {
    const d = Math.hypot(t[0] - lastTarget[0], t[1] - lastTarget[1]);
    if (d < 0.02) return;
  }
  lastTarget = t;
  pipeline.faceTarget = t;
}

export function initVision() {
  if (initPromise) return initPromise;
  initPromise = (async () => {
    // Try the worker first.
    try {
      worker = new Worker('app://bundle/vision-worker.js');
      const ok = await new Promise((resolve) => {
        const timer = setTimeout(() => resolve(false), 6000);
        worker.onmessage = (e) => {
          const m = e.data;
          if (m.type === 'ready') { clearTimeout(timer); workerReady = true; gesturesOk = !!m.gestures; resolve(true); }
          else if (m.type === 'init-error') { clearTimeout(timer); resolve(false); }
          else if (m.type === 'result') {
            if (m.face !== undefined) applyFace(m.face);
            if (m.mask) latestMask = m.mask;
            if (m.gesture && gestureCb) gestureCb(m.gesture);
          }
        };
        worker.onerror = () => { clearTimeout(timer); resolve(false); };
        worker.postMessage({ type: 'init', wasmBase: 'app://bundle/wasm', modelsBase: 'app://bundle/models' });
      });
      if (ok) return;
      try { worker.terminate(); } catch {}
      worker = null;
    } catch { worker = null; }

    // Fallback: main-thread MediaPipe (face + segmentation only).
    const fileset = await FilesetResolver.forVisionTasks('app://bundle/wasm');
    const make = async (delegate) => {
      faceDetector = await FaceDetector.createFromOptions(fileset, {
        baseOptions: { modelAssetPath: 'app://bundle/models/blaze_face_short_range.tflite', delegate },
        runningMode: 'VIDEO', minDetectionConfidence: 0.5
      });
      segmenter = await ImageSegmenter.createFromOptions(fileset, {
        baseOptions: { modelAssetPath: 'app://bundle/models/selfie_segmenter.tflite', delegate },
        runningMode: 'VIDEO', outputCategoryMask: false, outputConfidenceMasks: true
      });
    };
    try { await make('GPU'); } catch { await make('CPU'); }
  })().catch((e) => {
    console.warn('vision init failed', e);
    initPromise = null;
  });
  return initPromise;
}

function downscale(bitmap) {
  if (!copyCanvas) return null;
  const w = 256;
  const h = Math.max(2, Math.round(bitmap.height * (w / bitmap.width)));
  copyCanvas.width = w; copyCanvas.height = h;
  const ctx = copyCanvas.getContext('2d');
  ctx.drawImage(bitmap, 0, 0, w, h);
  return createImageBitmap(copyCanvas);
}

/**
 * Feed a fresh frame to vision. In worker mode this is async (returns null;
 * mask arrives via consumeMask()). In fallback mode returns the mask directly.
 */
export function processFrame(bitmap, now) {
  const fx = pipeline.fx;
  const needFace = fx.faceZoom;
  const needSeg = (fx.bgMode && fx.bgMode !== 'off') || fx.blurBg;
  const needGesture = fx.gestures && gesturesOk;

  if (worker && workerReady) {
    if (!needFace && !needSeg && !needGesture) return null;
    // Throttle the copy creation to ~30Hz.
    if (now - lastFaceTs < 33) return null;
    lastFaceTs = now;
    downscale(bitmap).then((small) => {
      if (!small) return;
      worker.postMessage({ type: 'frame', id: ++frameId, bitmap: small, now, needFace, needSeg, needGesture }, [small]);
    }).catch(() => {});
    return null;
  }

  // ---- fallback (main thread)
  if (needFace && faceDetector && now - lastFaceTs > 120) {
    lastFaceTs = now;
    try {
      const res = faceDetector.detectForVideo(bitmap, now);
      const b = res.detections?.[0]?.boundingBox;
      applyFace(b ? [(b.originX + b.width / 2) / bitmap.width, (b.originY + b.height / 2) / bitmap.height] : null);
    } catch {}
  } else if (!needFace) {
    pipeline.faceTarget = null;
  }
  if (needSeg && segmenter && now - lastSegTs > 33) {
    lastSegTs = now;
    try {
      const res = segmenter.segmentForVideo(bitmap, now);
      const mask = res.confidenceMasks?.[0];
      if (mask) {
        const f32 = mask.getAsFloat32Array();
        const bytes = new Uint8Array(f32.length);
        for (let i = 0; i < f32.length; i++) bytes[i] = Math.max(0, Math.min(255, (f32[i] * 255) | 0));
        const out = { bytes, w: mask.width, h: mask.height };
        mask.close();
        return out;
      }
    } catch {}
  }
  return null;
}