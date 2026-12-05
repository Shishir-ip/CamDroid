import React, { useEffect, useRef, useState } from 'react';
import { Card } from './controls.jsx';
import Icon from './icons.jsx';

/**
 * Live luma histogram + waveform + clipping warning.
 * sampleFn() returns { data: Uint8Array RGBA, w, h } (downsampled raw frame).
 */
export default function Scopes({ sampleFn, active }) {
  const histRef = useRef(null);
  const waveRef = useRef(null);
  const [clip, setClip] = useState({ low: 0, high: 0 });

  useEffect(() => {
    if (!active) return;
    let timer = 0;
    const draw = () => {
      const s = sampleFn?.();
      if (!s) { timer = setTimeout(draw, 400); return; }
      const { data, w, h } = s;
      const bins = new Array(64).fill(0);
      const colMin = new Array(w).fill(255);
      const colMax = new Array(w).fill(0);
      let low = 0, high = 0, total = w * h;
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const i = (y * w + x) * 4;
          const l = (0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]) | 0;
          bins[Math.min(63, l >> 2)]++;
          if (l < colMin[x]) colMin[x] = l;
          if (l > colMax[x]) colMax[x] = l;
          if (l <= 4) low++;
          if (l >= 251) high++;
        }
      }
      setClip({ low: (low / total) * 100, high: (high / total) * 100 });

      const hc = histRef.current;
      if (hc) {
        const ctx = hc.getContext('2d');
        const W = hc.width, H = hc.height;
        ctx.clearRect(0, 0, W, H);
        const max = Math.max(...bins, 1);
        ctx.fillStyle = 'rgba(91,140,255,0.85)';
        const bw = W / 64;
        for (let i = 0; i < 64; i++) {
          const bh = (bins[i] / max) * (H - 4);
          ctx.fillRect(i * bw, H - bh, bw - 0.5, bh);
        }
      }
      const wc = waveRef.current;
      if (wc) {
        const ctx = wc.getContext('2d');
        const W = wc.width, H = wc.height;
        ctx.clearRect(0, 0, W, H);
        ctx.fillStyle = 'rgba(34,197,94,0.7)';
        const cw = W / w;
        for (let x = 0; x < w; x++) {
          const y0 = H - (colMax[x] / 255) * H;
          const y1 = H - (colMin[x] / 255) * H;
          ctx.fillRect(x * cw, y0, Math.max(1, cw - 0.3), Math.max(1, y1 - y0));
        }
      }
      timer = setTimeout(draw, 350);
    };
    draw();
    return () => clearTimeout(timer);
  }, [active, sampleFn]);

  if (!active) return null;
  const clipping = clip.low > 2 || clip.high > 2;
  return (
    <Card title="Scopes" icon={<Icon name="histogram" size={14} />}>
      <div className="scope-label">Histogram (luma)</div>
      <canvas ref={histRef} width={264} height={64} className="scope-canvas" />
      <div className="scope-label">Waveform</div>
      <canvas ref={waveRef} width={264} height={64} className="scope-canvas" />
      <div className={'hint' + (clipping ? ' clip-warn' : '')}>
        {clipping
          ? `Clipping: ${clip.low.toFixed(1)}% crushed blacks · ${clip.high.toFixed(1)}% blown highlights`
          : 'No significant clipping'}
      </div>
    </Card>
  );
}