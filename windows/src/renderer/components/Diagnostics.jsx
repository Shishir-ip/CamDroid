import React, { useState } from 'react';
import Icon from './icons.jsx';

const STATUS_ICON = { pass: 'check', warn: 'alert', fail: 'x', info: 'alert' };

/** Runs connection diagnostics against a target and explains the result. */
export default function Diagnostics({ host, port }) {
  const [result, setResult] = useState(null);
  const [busy, setBusy] = useState(false);

  const run = async () => {
    if (!host) return;
    setBusy(true);
    const r = await window.camdroid.diagnose(host, port || 8765);
    setResult(r);
    setBusy(false);
  };

  return (
    <div className="diag">
      <button className="btn block" onClick={run} disabled={busy || !host}>
        <Icon name="alert" size={13} />{busy ? 'Diagnosing…' : 'Diagnose connection'}
      </button>
      {result && (
        <div className="diag-list">
          {result.checks.map((c) => (
            <div key={c.id} className={'diag-item ' + c.status}>
              <Icon name={STATUS_ICON[c.status] || 'alert'} size={13} />
              <div>
                <b>{c.label}</b>
                <div className="diag-detail">{c.detail}</div>
                {c.hint && <div className="diag-hint">{c.hint}</div>}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}