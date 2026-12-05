// MediaPipe vision worker: face detection, person segmentation, hand gestures.
// Runs off the main render thread. Receives downscaled ImageBitmaps, returns
// normalized face center, mask bytes and recognized gesture.
import { FaceDetector, ImageSegmenter, GestureRecognizer, FilesetResolver } from '@mediapipe/tasks-vision';

let face = null, seg = null, gest = null;
let ready = false;
let lastFaceTs = 0, lastSegTs = 0, lastGestTs = 0;

async function init(wasmBase, modelsBase) {
  const fileset = await FilesetResolver.forVisionTasks(wasmBase);
  const make = async (delegate) => {
    face = await FaceDetector.createFromOptions(fileset, {
      baseOptions: { modelAssetPath: `${modelsBase}/blaze_face_short_range.tflite`, delegate },
      runningMode: 'VIDEO', minDetectionConfidence: 0.5
    });
    seg = await ImageSegmenter.createFromOptions(fileset, {
      baseOptions: { modelAssetPath: `${modelsBase}/selfie_segmenter.tflite`, delegate },
      runningMode: 'VIDEO', outputCategoryMask: false, outputConfidenceMasks: true
    });
    try {
      gest = await GestureRecognizer.createFromOptions(fileset, {
        baseOptions: { modelAssetPath: `${modelsBase}/gesture_recognizer.task`, delegate },
        runningMode: 'VIDEO', numHands: 1
      });
    } catch { gest = null; }
  };
  try { await make('GPU'); } catch { await make('CPU'); }
  ready = true;
  self.postMessage({ type: 'ready', gestures: !!gest });
}

self.onmessage = async (e) => {
  const m = e.data;
  if (m.type === 'init') {
    try { await init(m.wasmBase, m.modelsBase); }
    catch (err) { self.postMessage({ type: 'init-error', error: String(err && err.message || err) }); }
    return;
  }
  if (m.type === 'frame') {
    const bmp = m.bitmap;
    const now = m.now;
    const out = { type: 'result', id: m.id };
    try {
      if (m.needFace && face && now - lastFaceTs > 100) {
        lastFaceTs = now;
        const res = face.detectForVideo(bmp, now);
        const b = res.detections?.[0]?.boundingBox;
        if (b) {
          out.face = [(b.originX + b.width / 2) / bmp.width, (b.originY + b.height / 2) / bmp.height];
        } else out.face = null;
      }
      if (m.needSeg && seg && now - lastSegTs > 33) {
        lastSegTs = now;
        const res = seg.segmentForVideo(bmp, now);
        const mask = res.confidenceMasks?.[0];
        if (mask) {
          const f32 = mask.getAsFloat32Array();
          const bytes = new Uint8Array(f32.length);
          for (let i = 0; i < f32.length; i++) bytes[i] = Math.max(0, Math.min(255, (f32[i] * 255) | 0));
          out.mask = { bytes, w: mask.width, h: mask.height };
          mask.close();
        }
      }
      if (m.needGesture && gest && now - lastGestTs > 200) {
        lastGestTs = now;
        const res = gest.recognizeForVideo(bmp, now);
        const g = res.gestures?.[0]?.[0];
        if (g && g.score > 0.6) out.gesture = g.categoryName;
      }
    } catch (err) {
      out.error = String(err && err.message || err);
    }
    bmp.close();
    const transfer = out.mask ? [out.mask.bytes.buffer] : [];
    self.postMessage(out, transfer);
  }
};