// Framing math: map between displayed canvas coordinates (normalized, y-down)
// and source-image coordinates (normalized, GL y-up), accounting for cover
// fit, 90° rotation and the active crop. Shared by the crop overlay drag and
// tap-to-focus so both land on the exact pixel the user clicked.
import { pipeline, cropRegion, effRotate } from '../store.js';

/** Content dimensions in the source frame (crop window when cropping). */
export function contentDims(srcW, srcH, fx) {
  if (fx.cropOn) {
    const r = cropRegion(srcW, srcH, fx);
    return { w: r.w, h: r.h };
  }
  return { w: srcW, h: srcH };
}

/**
 * Cover-fit factors (source frame) for the current canvas vs. the content.
 * Must match the shader: the sampled region matches the canvas aspect, so
 * the image fills by cropping — never by stretching.
 */
export function computeFit(cw, ch, contentW, contentH, rotate) {
  const contentAspect = contentW / contentH;
  const dispSrc = rotate % 2 === 1 ? ch / cw : cw / ch;
  return {
    fitX: Math.min(1, dispSrc / contentAspect),
    fitY: Math.min(1, contentAspect / dispSrc)
  };
}

function rotP(x, y, r) {
  if (r === 1) return [-y, x];
  if (r === 2) return [-x, -y];
  if (r === 3) return [y, -x];
  return [x, y];
}
function invRotP(x, y, r) {
  if (r === 1) return [y, -x];
  if (r === 2) return [-x, -y];
  if (r === 3) return [-y, x];
  return [x, y];
}

/** Current crop scale (vec2) + center in source space, matching the shader. */
export function activeCrop(cw, ch, srcW, srcH, fx) {
  const cd = contentDims(srcW, srcH, fx);
  const { fitX, fitY } = computeFit(cw, ch, cd.w, cd.h, effRotate(fx));
  if (fx.cropOn) {
    const r = cropRegion(srcW, srcH, fx);
    return {
      sx: (r.w / srcW) / fitX,
      sy: (r.h / srcH) / fitY,
      cx: r.cx, cy: r.cy, region: r
    };
  }
  // face zoom / none use the smoothed pipeline values (uniform scale)
  const s = pipeline.faceScale || 1;
  return { sx: s, sy: s, cx: pipeline.faceCenter[0], cy: pipeline.faceCenter[1], region: null };
}

/** Displayed (nx, ny y-down) -> source (sx, sy GL y-up). */
export function displayToSource(nx, ny, cw, ch, srcW, srcH, fx) {
  const rot = effRotate(fx);
  // Blur fill: inside the contain rect the full content is shown undistorted.
  if (fx.fitMode === 'blur' && !fx.cropOn) {
    const srcAspect = srcW / srcH;
    const effA = rot % 2 === 1 ? 1 / srcAspect : srcAspect;
    const dispA = cw / ch;
    const wx = Math.min(1, effA / dispA);
    const wy = Math.min(1, dispA / effA);
    const [px, py] = rotP((nx - 0.5) / wx, (0.5 - ny) / wy, rot);
    const s = pipeline.faceScale || 1;
    return [px * s + pipeline.faceCenter[0], py * s + pipeline.faceCenter[1]];
  }
  const cd = contentDims(srcW, srcH, fx);
  const { fitX, fitY } = computeFit(cw, ch, cd.w, cd.h, rot);
  const c = activeCrop(cw, ch, srcW, srcH, fx);
  const [px, py] = rotP(nx - 0.5, 0.5 - ny, rot);
  const fx_ = px * fitX + 0.5;
  const fy_ = py * fitY + 0.5;
  return [(fx_ - 0.5) * c.sx + c.cx, (fy_ - 0.5) * c.sy + c.cy];
}

/** Source (sx, sy GL y-up) -> displayed (nx, ny y-down). */
export function sourceToDisplay(sx, sy, cw, ch, srcW, srcH, fx) {
  const cd = contentDims(srcW, srcH, fx);
  const { fitX, fitY } = computeFit(cw, ch, cd.w, cd.h, effRotate(fx));
  const c = activeCrop(cw, ch, srcW, srcH, fx);
  const ufx = (sx - c.cx) / c.sx + 0.5;
  const ufy = (sy - c.cy) / c.sy + 0.5;
  const [px, py] = invRotP((ufx - 0.5) / fitX, (ufy - 0.5) / fitY, effRotate(fx));
  return [px + 0.5, 0.5 - py];
}

/** The crop rectangle as display fractions {left,top,width,height} (0..1). */
export function cropRectDisplay(cw, ch, srcW, srcH, fx) {
  const r = cropRegion(srcW, srcH, fx);
  const hw = r.w / (2 * srcW);
  const hh = r.h / (2 * srcH);
  const corners = [
    [r.cx - hw, r.cy - hh], [r.cx + hw, r.cy - hh],
    [r.cx - hw, r.cy + hh], [r.cx + hw, r.cy + hh]
  ].map(([x, y]) => sourceToDisplay(x, y, cw, ch, srcW, srcH, fx));
  const xs = corners.map((c) => c[0]);
  const ys = corners.map((c) => c[1]);
  const left = Math.min(...xs), right = Math.max(...xs);
  const top = Math.min(...ys), bottom = Math.max(...ys);
  return { left, top, width: right - left, height: bottom - top };
}