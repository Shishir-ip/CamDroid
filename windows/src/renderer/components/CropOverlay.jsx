import React, { useEffect, useRef } from 'react';
import { pipeline, cropRegion } from '../store.js';
import { computeFit, displayToSource, cropRectDisplay, activeCrop } from '../pipeline/framing.js';

/**
 * Pan & scan crop overlay (Camo-style): a draggable viewport over the full
 * sensor frame. Drag to move the crop anywhere; scroll to zoom anchored at the
 * cursor. The virtual-camera output is exactly this window.
 */
export default function CropOverlay({ fx, setFx, canvasRef, tick }) {
  const dragRef = useRef(null);
  const canvas = canvasRef.current;
  const srcW = pipeline.stats.width;
  const srcH = pipeline.stats.height;

  // Wheel zoom must be a non-passive native listener to prevent page scroll.
  useEffect(() => {
    const el = canvasRef.current;
    if (!el || !fx.cropOn) return;
    const onWheel = (e) => {
      e.preventDefault();
      const c = canvasRef.current;
      const sw = pipeline.stats.width, sh = pipeline.stats.height;
      if (!c || !sw) return;
      const f = pipeline.fx;
      const rect = c.getBoundingClientRect();
      const nx = (e.clientX - rect.left) / rect.width;
      const ny = (e.clientY - rect.top) / rect.height;
      const srcPt = displayToSource(nx, ny, c.width, c.height, sw, sh, f);
      const factor = e.deltaY < 0 ? 1.12 : 1 / 1.12;
      const nz = Math.min(4, Math.max(1, (f.cropZoom || 1) * factor));
      const nf = { ...f, cropZoom: nz };
      const reg = cropRegion(sw, sh, nf);
      const { fitX, fitY } = computeFit(c.width, c.height, sw, sh, f.rotate);
      const sx = (reg.w / sw) / Math.max(fitX, 1e-6);
      const sy = (reg.h / sh) / Math.max(fitY, 1e-6);
      const old = activeCrop(c.width, c.height, sw, sh, f);
      const ncx = srcPt[0] - (srcPt[0] - old.cx) * (sx / old.sx);
      const ncy = srcPt[1] - (srcPt[1] - old.cy) * (sy / old.sy);
      const r = cropRegion(sw, sh, { ...nf, cropX: ncx, cropY: ncy });
      setFx({ cropZoom: nz, cropX: r.cx, cropY: r.cy });
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [fx.cropOn, canvasRef, setFx]);

  if (!fx.cropOn || !canvas || !srcW || !srcH) return null;

  const r = cropRectDisplay(canvas.width, canvas.height, srcW, srcH, fx);
  const pct = (v) => `${(v * 100).toFixed(3)}%`;
  const L = r.left, T = r.top, W = r.width, H = r.height;

  const onPointerDown = (e) => {
    e.preventDefault();
    const c = canvasRef.current;
    const sw = pipeline.stats.width, sh = pipeline.stats.height;
    if (!c || !sw) return;
    const rect = c.getBoundingClientRect();
    const nx = (e.clientX - rect.left) / rect.width;
    const ny = (e.clientY - rect.top) / rect.height;
    const grab = displayToSource(nx, ny, c.width, c.height, sw, sh, pipeline.fx);
    dragRef.current = { grab, rect, cw: c.width, ch: c.height, sw, sh };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const onPointerMove = (e) => {
    const d = dragRef.current;
    if (!d) return;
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
    dragRef.current = null;
    try { e.currentTarget.releasePointerCapture(e.pointerId); } catch {}
  };

  return (
    <div className="crop-overlay" data-tick={tick}>
      {/* shade outside the crop window */}
      <div className="crop-shade" style={{ left: 0, top: 0, width: '100%', height: pct(T) }} />
      <div className="crop-shade" style={{ left: 0, top: pct(T + H), width: '100%', bottom: 0 }} />
      <div className="crop-shade" style={{ left: 0, top: pct(T), width: pct(L), height: pct(H) }} />
      <div className="crop-shade" style={{ left: pct(L + W), top: pct(T), right: 0, height: pct(H) }} />
      <div
        className="crop-rect"
        style={{ left: pct(L), top: pct(T), width: pct(W), height: pct(H) }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
      >
        <span className="corner c-tl" /><span className="corner c-tr" />
        <span className="corner c-bl" /><span className="corner c-br" />
      </div>
      <div className="crop-hint">Drag to reframe · scroll to zoom</div>
    </div>
  );
}