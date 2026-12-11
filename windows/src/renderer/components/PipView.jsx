import React, { useEffect, useRef, useState } from 'react';
import Icon from './icons.jsx';
import { startStream, withToken, sendSet } from '../pipeline/mjpeg.js';

/**
 * Picture-in-picture preview of a SECOND phone (raw feed, no effects).
 * Lets you monitor/switch between two paired phones.
 */
export default function PipView({ device, onClose, onMakeMain }) {
  const canvasRef = useRef(null);
  const [corner, setCorner] = useState('br');
  const [live, setLive] = useState(false);

  useEffect(() => {
    if (!device) return;
    const ctrl = new AbortController();
    let cancelled = false;
    (async () => {
      while (!cancelled) {
        try {
          // PiP always consumes MJPEG — make sure the phone publishes full-rate
          // JPEGs even if its main viewer switched it to H.264.
          await sendSet(device.host, device.port, { codec: 'mjpeg' });
          let latest = null;
          let decoding = false;
          const drain = async () => {
            if (decoding) return;
            decoding = true;
            while (latest && !cancelled) {
              const jpeg = latest;
              latest = null;
              const canvas = canvasRef.current;
              if (!canvas) continue;
              try {
                const bmp = await createImageBitmap(new Blob([jpeg], { type: 'image/jpeg' }));
                if (canvas.width !== bmp.width || canvas.height !== bmp.height) {
                  canvas.width = bmp.width; canvas.height = bmp.height;
                }
                canvas.getContext('2d').drawImage(bmp, 0, 0);
                bmp.close();
              } catch {}
            }
            decoding = false;
          };
          await startStream(withToken(`http://${device.host}:${device.port}/stream`, device.host, device.port), {
            onOpen: () => setLive(true),
            onFrame: (jpeg) => { latest = jpeg; drain(); }
          }, ctrl.signal);
        } catch {}
        if (cancelled) break;
        setLive(false);
        await new Promise((r) => setTimeout(r, 1500));
      }
    })();
    return () => { cancelled = true; ctrl.abort(); };
  }, [device?.host, device?.port]);

  if (!device) return null;
  return (
    <div className={'pip pip-' + corner}>
      <div className="pip-head">
        <span className={'pip-dot' + (live ? ' live' : '')} />
        <span className="pip-name">{device.name || 'Phone 2'}</span>
        <button className="pip-btn" title="Cycle corner" onClick={() => setCorner({ br: 'bl', bl: 'tl', tl: 'tr', tr: 'br' }[corner])}>
          <Icon name="move" size={11} />
        </button>
        <button className="pip-btn" title="Make this the main camera" onClick={() => onMakeMain?.(device)}>
          <Icon name="pip" size={11} />
        </button>
        <button className="pip-btn" title="Close" onClick={onClose}><Icon name="x" size={11} /></button>
      </div>
      <canvas ref={canvasRef} />
    </div>
  );
}