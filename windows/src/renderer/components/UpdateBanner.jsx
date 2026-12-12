import React, { useEffect, useState } from 'react';
import Icon from './icons.jsx';
import { toast } from './toastBus.js';

/** Update banner + download progress. Checks on mount and every 6h. */
export default function UpdateBanner({ compact }) {
  const [info, setInfo] = useState(null);
  const [progress, setProgress] = useState(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let off = null;
    window.camdroid.updateCheck(false).then(setInfo);
    const t = setInterval(() => window.camdroid.updateCheck(true).then(setInfo), 6 * 3600 * 1000);
    off = window.camdroid.onUpdateProgress(setProgress);
    return () => { clearInterval(t); off?.(); };
  }, []);

  if (!info || !info.available) return null;

  const download = async () => {
    setBusy(true);
    setProgress({ received: 0, total: info.size || 0 });
    const res = await window.camdroid.updateDownload();
    setBusy(false);
    setProgress(null);
    if (!res.ok) toast.error('Update failed: ' + res.error);
    else if (res.installing) toast.info('Launching installer — CamDroid will close');
    else toast.success('Installer downloaded. Run it when ready.');
  };

  const pct = progress && progress.total ? Math.round((progress.received / progress.total) * 100) : null;
  const mb = (n) => (n / 1048576).toFixed(1);

  if (compact) {
    return (
      <>
        <button className="update-pill" onClick={download} disabled={busy} title={`Download CamDroid ${info.version}`}>
          <Icon name="update" size={13} />
          {busy ? (pct != null ? `${pct}%` : '…') : `Update ${info.version}`}
        </button>
        {busy && (
          <div className="update-progress-card" role="status">
            <div className="upc-head">
              <Icon name="update" size={14} />
              <b>Downloading CamDroid {info.version}</b>
            </div>
            <div className="ub-bar"><div style={{ width: `${pct ?? 0}%` }} /></div>
            <div className="upc-meta">
              <span>{pct != null ? `${pct}%` : 'Starting…'}</span>
              {progress && progress.total > 0 && (
                <span>{mb(progress.received)} / {mb(progress.total)} MB</span>
              )}
            </div>
            <div className="upc-note">The installer will ask before anything is installed.</div>
          </div>
        )}
      </>
    );
  }

  return (
    <div className="update-banner">
      <Icon name="update" size={16} />
      <div className="ub-text">
        <b>CamDroid {info.version} is available</b>
        <span>You have {info.current}. Both apps should stay in sync.</span>
      </div>
      {progress ? (
        <div className="ub-progress">
          <div className="ub-bar"><div style={{ width: `${pct ?? 0}%` }} /></div>
          <span>{pct != null ? `${pct}%` : 'Downloading…'}</span>
        </div>
      ) : (
        <div className="ub-actions">
          <button className="btn" onClick={() => window.camdroid.updateOpenPage()}>Notes</button>
          <button className="btn primary" onClick={download} disabled={busy}>
            <Icon name="download" size={13} />{busy ? 'Downloading…' : 'Download & install'}
          </button>
        </div>
      )}
    </div>
  );
}