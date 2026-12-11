import React, { useEffect, useRef, useState } from 'react';
import qrcode from 'qrcode-generator';
import Icon from './icons.jsx';
import { pairPhone, setAuthToken } from '../pipeline/mjpeg.js';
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
 * A 6-digit code entry stays available as a fallback when a device is known.
 */
export default function PairDialog({ device, onPaired, onClose }) {
  const [qr, setQr] = useState(null);       // { dataUrl, ip, port }
  const [err, setErr] = useState(null);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [codeErr, setCodeErr] = useState(null);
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

  const submitCode = async () => {
    if (!device || code.trim().length < 6 || busy) return;
    setBusy(true); setCodeErr(null);
    const res = await pairPhone(device.host, device.port, code.trim());
    setBusy(false);
    if (res.ok) finish(device.host, device.port, res.token, device.name);
    else setCodeErr(res.error || 'Wrong code — check the phone screen.');
  };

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
          {qr && <div className="hint" style={{ textAlign: 'center' }}>PC address: {qr.ip}:{qr.port} · same Wi-Fi required</div>}
          {device && (
            <>
              <div className="pair-divider"><span>or enter the phone’s code</span></div>
              <input
                className="text-input pair-code"
                value={code}
                inputMode="numeric"
                maxLength={6}
                placeholder="••••••"
                aria-label="6-digit pairing code"
                onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                onKeyDown={(e) => e.key === 'Enter' && submitCode()}
              />
              {codeErr && <div className="hint" style={{ color: 'var(--danger)' }}>{codeErr}</div>}
              <button className="btn block" disabled={code.length < 6 || busy} onClick={submitCode}>
                {busy ? 'Pairing…' : 'Pair with code'}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
