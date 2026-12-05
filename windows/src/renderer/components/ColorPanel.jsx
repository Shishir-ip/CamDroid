import React, { useRef } from 'react';
import { Card, Slider, Toggle, pct, signed } from './controls.jsx';
import Icon from './icons.jsx';
import Scopes from './Scopes.jsx';
import { PRESETS, DEFAULT_ADJ, pipeline } from '../store.js';

export default function ColorPanel({
  adj, setAdj, preset, setPreset,
  onUndo, onRedo, canUndo, canRedo,
  userPresets, onSaveLook, onApplyLook, onDeleteLook,
  split, setSplit, splitPos, setSplitPos,
  sampleFn, live, lutName, onLoadLut, onClearLut
}) {
  const set = (key) => (v) => { setAdj({ [key]: v }); setPreset('Custom'); };
  const resetAll = () => { setAdj({ ...DEFAULT_ADJ }); setPreset('Natural'); };
  const lutInput = useRef(null);

  return (
    <div>
      <div className="panel-title">Color studio</div>

      <Card title="Presets" icon={<Icon name="sparkles" size={14} />}>
        <div className="preset-grid">
          {Object.keys(PRESETS).map((name) => (
            <button key={name} className={preset === name ? 'active' : ''} onClick={() => setPreset(name)}>
              {name}
            </button>
          ))}
        </div>
        {userPresets.length > 0 && (
          <div className="preset-grid" style={{ marginTop: 8 }}>
            {userPresets.map((p) => (
              <span key={p.name} className="user-preset">
                <button className={preset === p.name ? 'active' : ''} onClick={() => onApplyLook(p)}>{p.name}</button>
                <button className="up-del" title="Delete look" onClick={() => onDeleteLook(p.name)}><Icon name="x" size={10} /></button>
              </span>
            ))}
          </div>
        )}
        <div className="btn-row" style={{ marginTop: 10 }}>
          <button className="btn" onClick={resetAll}><Icon name="refresh" size={13} />Reset</button>
          <button className="btn" onClick={onSaveLook}><Icon name="save" size={13} />Save look</button>
        </div>
        <div className="btn-row" style={{ marginTop: 8 }}>
          <button className="btn" disabled={!canUndo} onClick={onUndo} title="Undo (Ctrl+Z)"><Icon name="undo" size={13} />Undo</button>
          <button className="btn" disabled={!canRedo} onClick={onRedo} title="Redo (Ctrl+Shift+Z)"><Icon name="redo" size={13} />Redo</button>
          <button
            className="btn"
            onPointerDown={() => { pipeline.bypass = true; }}
            onPointerUp={() => { pipeline.bypass = false; }}
            onPointerLeave={() => { pipeline.bypass = false; }}
            title="Hold to see the original"
          >
            <Icon name="eye" size={13} />Original
          </button>
        </div>
      </Card>

      <Card title="Compare" icon={<Icon name="split" size={14} />}>
        <Toggle label="Split before / after" sub="Left = original, right = graded" checked={split} onChange={setSplit} />
        {split && (
          <Slider label="Divider position" value={splitPos} min={0.1} max={0.9} display={`${Math.round(splitPos * 100)}%`} onChange={setSplitPos} onReset={() => setSplitPos(0.5)} />
        )}
      </Card>

      <Card title="Light" icon={<Icon name="sun" size={14} />}>
        <Slider label="Exposure" value={adj.exposure} min={-2} max={2} display={`${signed(adj.exposure)} EV`} onChange={set('exposure')} onReset={() => set('exposure')(0)} />
        <Slider label="Brightness" value={adj.brightness} min={-1} max={1} display={pct(adj.brightness)} onChange={set('brightness')} onReset={() => set('brightness')(0)} />
        <Slider label="Contrast" value={adj.contrast} min={-1} max={1} display={pct(adj.contrast)} onChange={set('contrast')} onReset={() => set('contrast')(0)} />
        <Slider label="Highlights" value={adj.highlights} min={-1} max={1} display={pct(adj.highlights)} onChange={set('highlights')} onReset={() => set('highlights')(0)} />
        <Slider label="Shadows" value={adj.shadows} min={-1} max={1} display={pct(adj.shadows)} onChange={set('shadows')} onReset={() => set('shadows')(0)} />
        <Slider label="Whites" value={adj.whites} min={-1} max={1} display={pct(adj.whites)} onChange={set('whites')} onReset={() => set('whites')(0)} />
        <Slider label="Blacks" value={adj.blacks} min={-1} max={1} display={pct(adj.blacks)} onChange={set('blacks')} onReset={() => set('blacks')(0)} />
        <Slider label="Gamma" value={adj.gamma} min={0.5} max={2} display={adj.gamma.toFixed(2)} onChange={set('gamma')} onReset={() => set('gamma')(1)} />
      </Card>

      <Card title="Color" icon={<Icon name="droplet" size={14} />}>
        <Slider label="Temperature" value={adj.temperature} min={-1} max={1} display={pct(adj.temperature)} onChange={set('temperature')} onReset={() => set('temperature')(0)} />
        <Slider label="Tint" value={adj.tint} min={-1} max={1} display={pct(adj.tint)} onChange={set('tint')} onReset={() => set('tint')(0)} />
        <Slider label="Hue" value={adj.hue} min={-180} max={180} step={1} display={`${Math.round(adj.hue)}°`} onChange={set('hue')} onReset={() => set('hue')(0)} />
        <Slider label="Saturation" value={adj.saturation} min={-1} max={1} display={pct(adj.saturation)} onChange={set('saturation')} onReset={() => set('saturation')(0)} />
        <Slider label="Vibrance" value={adj.vibrance} min={-1} max={1} display={pct(adj.vibrance)} onChange={set('vibrance')} onReset={() => set('vibrance')(0)} />
        <Slider label="Protect skin tones" value={adj.skinProtect || 0} min={0} max={1} display={pct(adj.skinProtect || 0)} onChange={set('skinProtect')} onReset={() => set('skinProtect')(0)} />
        <div className="hint">Skin protection keeps faces natural while you boost vibrance/saturation.</div>
      </Card>

      <Card title="Curves (RGB)" icon={<Icon name="sliders" size={14} />}>
        {['R', 'G', 'B'].map((ch) => {
          const k = ch.toLowerCase();
          return (
            <div key={ch} className="curve-group">
              <div className={'curve-ch ch-' + k}>{ch}</div>
              <div className="curve-sliders">
                <Slider label="Lift" value={adj['lift' + ch] || 0} min={-0.5} max={0.5} display={signed(adj['lift' + ch] || 0)} onChange={set('lift' + ch)} onReset={() => set('lift' + ch)(0)} />
                <Slider label="Gamma" value={adj['gamma' + ch] || 1} min={0.5} max={2} display={(adj['gamma' + ch] || 1).toFixed(2)} onChange={set('gamma' + ch)} onReset={() => set('gamma' + ch)(1)} />
                <Slider label="Gain" value={adj['gain' + ch] || 1} min={0.5} max={2} display={(adj['gain' + ch] || 1).toFixed(2)} onChange={set('gain' + ch)} onReset={() => set('gain' + ch)(1)} />
              </div>
            </div>
          );
        })}
        <div className="hint">Per-channel lift / gamma / gain — the classic grading curve controls.</div>
      </Card>

      <Card title="Detail & low light" icon={<Icon name="focus" size={14} />}>
        <Slider label="Sharpness" value={adj.sharpness} min={0} max={1} display={pct(adj.sharpness)} onChange={set('sharpness')} onReset={() => set('sharpness')(0)} />
        <Slider label="Low-light enhance" value={adj.lowLight || 0} min={0} max={1} display={pct(adj.lowLight || 0)} onChange={set('lowLight')} onReset={() => set('lowLight')(0)} />
        <div className="hint">Low-light denoises dark areas and gently lifts shadows. Double-click any slider label to reset it.</div>
      </Card>

      <Card title="LUT" icon={<Icon name="image" size={14} />}>
        <input ref={lutInput} type="file" accept=".cube" style={{ display: 'none' }}
          onChange={(e) => { const f = e.target.files?.[0]; if (f) onLoadLut(f); e.target.value = ''; }} />
        <div className="btn-row">
          <button className="btn" onClick={() => lutInput.current?.click()}><Icon name="download" size={13} />Import .cube</button>
          {lutName && <button className="btn" onClick={onClearLut}><Icon name="x" size={13} />Remove</button>}
        </div>
        {lutName && <div className="hint">Active LUT: {lutName}</div>}
        <div className="hint">Drop in a film look exported from DaVinci Resolve, Premiere or any .cube 3D LUT.</div>
      </Card>

      <Scopes sampleFn={sampleFn} active={live} />
    </div>
  );
}