import React, { useEffect, useRef, useState } from 'react';
import jsQR from 'jsqr';
import Icon from './icons.jsx';

/**
 * Webcam QR scanner modal. onResult(text) fires once with the decoded string.
 * Works with any PC camera; shows a clear message when none is available.
 */
export default function QrScanner({ onResult, onClose }) {
  const videoRef = useRef(null);
  const canvasRef = useRef(null);
  const [error, setError] = useState(null);
  const [scanning, setScanning] = useState(false);
  const doneRef = useRef(false);

  useEffect(() => {
    let stream = null;
    let raf = 0;
    let stopped = false;
    const video = videoRef.current;
    const canvas = canvasRef.current;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });

    (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: 'environment', width: { ideal: 1280 }, height: { ideal: 720 } },
          audio: false
        });
        if (stopped) { stream.getTracks().forEach((t) => t.stop()); return; }
        video.srcObject = stream;
        await video.play();
        setScanning(true);
        const tick = () => {
          if (stopped || doneRef.current) return;
          if (video.readyState >= 2) {
            canvas.width = video.videoWidth;
            canvas.height = video.videoHeight;
            ctx.drawImage(video, 0, 0);
            const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
            const code = jsQR(img.data, img.width, img.height, { inversionAttempts: 'dontInvert' });
            if (code && code.data) {
              doneRef.current = true;
              onResult(code.data);
              return;
            }
          }
          raf = requestAnimationFrame(tick);
        };
        raf = requestAnimationFrame(tick);
      } catch (e) {
        setError(
          e.name === 'NotFoundError' ? 'No camera found on this PC. Use the 6-digit code instead.'
          : e.name === 'NotAllowedError' ? 'Camera permission denied. Allow camera access or use the 6-digit code.'
          : 'Could not start the camera: ' + e.message
        );
      }
    })();

    return () => {
      stopped = true;
      cancelAnimationFrame(raf);
      if (stream) stream.getTracks().forEach((t) => t.stop());
    };
  }, [onResult]);

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal qr-modal" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Scan QR code">
        <div className="modal-head">
          <b><Icon name="qr" size={15} /> Scan the phone’s QR code</b>
          <button className="icon-btn" onClick={onClose}><Icon name="x" size={15} /></button>
        </div>
        <div className="qr-stage">
          <video ref={videoRef} muted playsInline />
          <canvas ref={canvasRef} style={{ display: 'none' }} />
          {scanning && <div className="qr-frame"><span /><span /><span /><span /></div>}
          {error && <div className="qr-error"><Icon name="alert" size={18} />{error}</div>}
          {!scanning && !error && <div className="qr-error">Starting camera…</div>}
        </div>
        <div className="hint" style={{ padding: '0 16px 14px' }}>
          On the phone: main screen → QR icon. Point this PC’s camera at it.
        </div>
      </div>
    </div>
  );
}