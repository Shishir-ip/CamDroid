import React, { useState } from 'react';
import Icon from './icons.jsx';
import QrScanner from './QrScanner.jsx';
import { pairPhone, setAuthToken } from '../pipeline/mjpeg.js';
import { toast } from './toastBus.js';

function parsePairUri(text) {
  try {
    if (!text.startsWith('camdroid://pair')) return null;
    const u = new URL(text);
    const ip = u.searchParams.get('ip');
    const port = parseInt(u.searchParams.get('port') || '8765', 10);
    const token = u.searchParams.get('token');
    const name = u.searchParams.get('name') || 'CamDroid phone';
    if (!ip || !token) return null;
    return { host: ip, port, token, name };
  } catch { return null; }
}

/** Pair with a phone: scan its QR (token) or type the 6-digit code. */
export default function PairDialog({ device, onPaired, onClose }) {
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [err, setErr] = useState(null);

  const finish = (host, port, token, name) => {
    setAuthToken(host, port, token);
    toast.success('Paired with ' + (name || device?.name || 'phone'));
    onPaired({ host, port, token, name });
  };

  const submitCode = async () => {
    if (code.trim().length < 6 || busy) return;
    setBusy(true); setErr(null);
    const res = await pairPhone(device.host, device.port, code.trim());
    setBusy(false);
    if (res.ok) finish(device.host, device.port, res.token, device.name);
    else setErr(res.error || 'Wrong code — check the phone screen.');
  };

  const onQr = (text) => {
    setScanning(false);
    const p = parsePairUri(text);
    if (!p) { toast.error('That QR is not a CamDroid pairing code'); return; }
    finish(p.host, p.port, p.token, p.name);
  };

  if (scanning) return <QrScanner onResult={onQr} onClose={() => setScanning(false)} />;

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Pair with phone">
        <div className="modal-head">
          <b><Icon name="lock" size={15} /> Pair with {device?.name || 'phone'}</b>
          <button className="icon-btn" onClick={onClose}><Icon name="x" size={15} /></button>
        </div>
        <div className="modal-body">
          <p className="hint" style={{ marginTop: 0 }}>
            This phone requires pairing for Wi-Fi access. Scan its QR code or enter the 6-digit code shown on the phone’s main screen.
          </p>
          <button className="btn primary block" onClick={() => setScanning(true)}>
            <Icon name="qr" size={14} /> Scan QR with this PC’s camera
          </button>
          <div className="pair-divider"><span>or enter the code</span></div>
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
          {err && <div className="hint" style={{ color: 'var(--danger)' }}>{err}</div>}
          <button className="btn block" disabled={code.length < 6 || busy} onClick={submitCode}>
            {busy ? 'Pairing…' : 'Pair'}
          </button>
        </div>
      </div>
    </div>
  );
}