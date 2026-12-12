import React, { useEffect, useRef } from 'react';
import { pipeline, cropRegion, effRotate } from '../store.js';
import { computeFit, contentDims, displayToSource, cropRectDisplay, activeCrop } from '../pipeline/framing.js';

/**
 * Direct framing on the live video: scroll to zoom (enters pan & scan crop),
 * drag to reposition the crop window, tap to focus. The virtual-camera output
 * is exactly this window.
 */
export default function CropOverlay({ fx, setFx, canvasRef, tick, onTap }) {
  const dragRef = useRef(null);
  const canvas = canvasRef.current;
  const srcW = pipeline.stats.width;
  const srcH = pipeline.stats.height;

  // Wheel zoom must be a non-passive native listener to prevent page scroll.
  // Attached to the holder so it fires over the overlay surface too.
  useEffect(() => {
    const el = canvasRef.current?.parentElement;
    if (!el) return;
    const onWheel = (e) => {
      e.preventDefault();
      const c = canvasRef.current;
      const sw = pipeline.stats.width, sh = pipeline.stats.height;
      if (!c || !sw) return;
      let f = pipeline.fx;
      // First scroll enters manual crop at zoom 1, then zooms from there.
      if (!f.cropOn) f = { ...f, cropOn: true, cropZoom: 1, cropX: 0.5, cropY: 0.5, faceZoom: false };
      const rect = c.getBoundingClientRect();
      const nx = (e.clientX - rect.left) / rect.width;
      const ny = (e.clientY - rect.top) / rect.height;
      const srcPt = displayToSource(nx, ny, c.width, c.height, sw, sh, f);
      const factor = e.deltaY < 0 ? 1.12 : 1 / 1.12;
      const nz = Math.min(4, Math.max(1, (f.cropZoom || 1) * factor));
      const nf = { ...f, cropZoom: nz };
      const reg = cropRegion(sw, sh, nf);
      const cd = contentDims(sw, sh, f);
      const { fitX, fitY } = computeFit(c.width, c.height, cd.w, cd.h, effRotate(f));
      const sx = (reg.w / sw) / Math.max(fitX, 1e-6);
      const sy = (reg.h / sh) / Math.max(fitY, 1e-6);
      const old = activeCrop(c.width, c.height, sw, sh, f);
      const ncx = srcPt[0] - (srcPt[0] - old.cx) * (sx / old.sx);
      const ncy = srcPt[1] - (srcPt[1] - old.cy) * (sy / old.sy);
      const r = cropRegion(sw, sh, { ...nf, cropX: ncx, cropY: ncy });
      setFx({ cropOn: true, faceZoom: false, cropZoom: nz, cropX: r.cx, cropY: r.cy });
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [canvasRef, setFx]);

  if (!canvas || !srcW || !srcH) return null;

  const onPointerDown = (e) => {
    e.preventDefault();
    const c = canvasRef.current;
    const sw = pipeline.stats.width, sh = pipeline.stats.height;
    if (!c || !sw) return;
    const rect = c.getBoundingClientRect();
    const nx = (e.clientX - rect.left) / rect.width;
    const ny = (e.clientY - rect.top) / rect.height;
    const f = pipeline.fx;
    const grab = displayToSource(nx, ny, c.width, c.height, sw, sh, f);
    dragRef.current = {
      grab, rect, cw: c.width, ch: c.height, sw, sh,
      startX: e.clientX, startY: e.clientY, moved: false,
      wasCrop: f.cropOn, nx, ny
    };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const onPointerMove = (e) => {
    const d = dragRef.current;
    if (!d) return;
    if (Math.abs(e.clientX - d.startX) + Math.abs(e.clientY - d.startY) > 5) d.moved = true;
    if (!d.wasCrop) return; // pan only once zoomed in (crop mode)
    const f = pipeline.fx;
    const nx = (e.clientX - d.rect.left) / d.rect.width;
    const ny = (e.clientY - d.rect.top) / d.rect.height;
    const cur = displayToSource(nx, ny, d.cw, d.ch, d.sw, d.sh, f);
    const ncx = f.cropX + (d.grab[0] - cur[0]);
    const ncy = f.cropY + (d.grab[1] - cur[1]);
    const reg = cropRegion(d.sw, d.sh, { ...f, cropX: ncx, cropY: ncy });
    setFx({ cropX: reg.cx, cropY: reg.cy });
  };
  const onPointerUp = (e) => {
    const d = dragRef.current;
    dragRef.current = null;
    try { e.currentTarget.releasePointerCapture(e.pointerId); } catch {}
    // A clean tap (no drag) outside crop mode = tap-to-focus.
    if (d && !d.moved && !d.wasCrop) onTap?.(d.nx, d.ny);
  };

  const r = fx.cropOn ? cropRectDisplay(canvas.width, canvas.height, srcW, srcH, fx) : null;
  const pct = (v) => `${(v * 100).toFixed(3)}%`;

  return (
    <div className="crop-overlay" data-tick={tick}>
      {fx.cropOn && r && (
        <>
          <div className="crop-shade" style={{ left: 0, top: 0, width: '100%', height: pct(Math.max(0, r.top)) }} />
          <div className="crop-shade" style={{ left: 0, top: pct(r.top + r.height), width: '100%', bottom: 0 }} />
          <div className="crop-shade" style={{ left: 0, top: pct(r.top), width: pct(Math.max(0, r.left)), height: pct(r.height) }} />
          <div className="crop-shade" style={{ left: pct(r.left + r.width), top: pct(r.top), right: 0, height: pct(r.height) }} />
          <div
            className="crop-rect"
            style={{ left: pct(r.left), top: pct(r.top), width: pct(r.width), height: pct(r.height), pointerEvents: 'none' }}
          >
            <span className="corner c-tl" /><span className="corner c-tr" />
            <span className="corner c-bl" /><span className="corner c-br" />
          </div>
        </>
      )}
      <div
        className="crop-touch"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
      />
      <div className="crop-hint">
        {fx.cropOn ? 'Drag to reframe · scroll to zoom' : 'Scroll to zoom · drag to pan · tap to focus'}
      </div>
    </div>
  );
}