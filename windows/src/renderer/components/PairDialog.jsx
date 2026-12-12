import React, { useEffect, useRef, useState } from 'react';
import qrcode from 'qrcode-generator';
import Icon from './icons.jsx';
import { setAuthToken } from '../pipeline/mjpeg.js';
import { toast } from './toastBus.js';

function qrDataUrl(text) {
  const qr = qrcode(0, 'M');
  qr.addData(text);
  qr.make();
  return qr.createDataURL(5, 2);
}

/**
 * Pair with a phone. The PC shows a QR code; the phone app scans it
 * (main screen → "Scan PC QR code") and both sides connect automatically.
 * The QR carries every PC address, so pairing also works over the laptop's
 * own hotspot.
 */
export default function PairDialog({ device, onPaired, onClose }) {
  const [qr, setQr] = useState(null);       // { dataUrl, ip, port }
  const [err, setErr] = useState(null);
  const doneRef = useRef(false);

  const finish = (host, port, token, name) => {
    if (doneRef.current) return;
    doneRef.current = true;
    setAuthToken(host, port, token);
    toast.success('Paired with ' + (name || device?.name || 'phone'));
    onPaired({ host, port, token, name });
    onClose();
  };

  useEffect(() => {
    let cancelled = false;
    window.camdroid.pairStart().then((res) => {
      if (cancelled) return;
      if (res.ok) setQr({ dataUrl: qrDataUrl(res.qrText), ip: res.ip, port: res.port });
      else setErr(res.error || 'Could not start pairing');
    });
    const off = window.camdroid.onPairReceived((p) => finish(p.host, p.port, p.token, p.name));
    return () => {
      cancelled = true;
      off();
      window.camdroid.pairStop();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Pair with phone">
        <div className="modal-head">
          <b><Icon name="qr" size={15} /> Pair with your phone</b>
          <button className="icon-btn" onClick={onClose}><Icon name="x" size={15} /></button>
        </div>
        <div className="modal-body">
          <div className="pair-qr-wrap">
            {qr && <img className="pair-qr" src={qr.dataUrl} alt="CamDroid pairing QR code" width={220} height={220} />}
            {!qr && !err && <div className="hint">Preparing QR…</div>}
            {err && <div className="hint" style={{ color: 'var(--danger)' }}>{err}</div>}
          </div>
          <p className="hint" style={{ textAlign: 'center', marginTop: 10 }}>
            On your phone: open CamDroid → tap <b>“Scan PC QR code to pair”</b> and point it at this screen.
            Both apps connect automatically.
          </p>
          {qr && (
            <div className="hint" style={{ textAlign: 'center' }}>
              Works on the same Wi-Fi, or with the phone connected to this PC’s hotspot.
            </div>
          )}
        </div>
      </div>
    </div>
  );
}