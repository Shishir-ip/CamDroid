import React from 'react';
import { Card, Slider, Toggle, Segmented, pct } from './controls.jsx';
import Icon from './icons.jsx';

export default function EffectsPanel({ fx, setFx, bgName, onPickBg, gesturesAvailable }) {
  const set = (key) => (v) => setFx({ [key]: v });
  const bgMode = fx.bgMode || (fx.blurBg ? 'blur' : 'off');
  return (
    <div>
      <div className="panel-title">Effects</div>

      <Card title="Background" icon={<Icon name="droplet" size={14} />}>
        <div className="ctl">
          <div className="ctl-head"><label>Mode</label></div>
          <Segmented
            value={bgMode}
            options={[
              { value: 'off', label: 'Off' },
              { value: 'blur', label: 'Blur' },
              { value: 'image', label: 'Image' }
            ]}
            onChange={(v) => setFx({ bgMode: v, blurBg: v === 'blur' })}
          />
        </div>
        {bgMode === 'blur' && (
          <Slider label="Blur strength" value={fx.blurAmount} min={0} max={100} step={1} display={`${fx.blurAmount}%`} onChange={set('blurAmount')} onReset={() => set('blurAmount')(50)} />
        )}
        {bgMode === 'image' && (
          <>
            <button className="btn block" onClick={onPickBg}>
              <Icon name="image" size={13} />{bgName ? 'Change image' : 'Choose background image'}
            </button>
            {bgName && <div className="hint">Using: {bgName}</div>}
          </>
        )}
        <div className="hint">AI person segmentation keeps you sharp — blur or replace everything behind you. Runs on your GPU.</div>
      </Card>

      <Card title="Auto-framing" icon={<Icon name="face" size={14} />}>
        <Toggle
          label="Follow my face"
          sub="Detects your face and keeps it framed as you move"
          checked={fx.faceZoom}
          onChange={set('faceZoom')}
        />
        {fx.faceZoom && (
          <>
            <Slider label="Zoom level" value={fx.faceZoomLevel} min={1} max={3} display={`${fx.faceZoomLevel.toFixed(1)}×`} onChange={set('faceZoomLevel')} onReset={() => set('faceZoomLevel')(1.6)} />
            <Slider label="Headroom" value={fx.headroom ?? 30} min={10} max={50} step={1} display={`${fx.headroom ?? 30}%`} onChange={set('headroom')} onReset={() => set('headroom')(30)} />
            <Slider label="Smoothing" value={fx.faceSmooth} min={0} max={100} step={1} display={`${fx.faceSmooth}%`} onChange={set('faceSmooth')} onReset={() => set('faceSmooth')(60)} />
          </>
        )}
        <div className="hint">A dead-zone ignores tiny movements, so the frame glides instead of jittering. Headroom places your face in the upper third.</div>
      </Card>

      <Card title="Gesture control" icon={<Icon name="gesture" size={14} />}>
        <Toggle
          label="Hands-free gestures"
          sub={gesturesAvailable ? 'Control CamDroid with hand signs' : 'Gesture model unavailable on this device'}
          checked={fx.gestures}
          onChange={set('gestures')}
        />
        {fx.gestures && (
          <div className="gesture-legend">
            <div><b>✋ Open palm</b><span>Lock phone screen</span></div>
            <div><b>✌️ Victory</b><span>Take a snapshot</span></div>
            <div><b>👍 Thumbs up</b><span>Toggle background blur</span></div>
          </div>
        )}
        <div className="hint">Hold the sign steady for a moment. Actions are rate-limited so they don’t fire repeatedly.</div>
      </Card>

      <Card title="Crop & framing" icon={<Icon name="crop" size={14} />}>
        <div className="ctl">
          <div className="ctl-head"><label>Output shape</label></div>
          <Segmented
            value={fx.outAspect || '16:9'}
            options={[
              { value: 'auto', label: 'Auto' },
              { value: '16:9', label: '16:9' },
              { value: '9:16', label: '9:16' },
              { value: '4:3', label: '4:3' },
              { value: '3:4', label: '3:4' },
              { value: '1:1', label: '1:1' },
              { value: '21:9', label: '21:9' }
            ]}
            onChange={set('outAspect')}
          />
        </div>
        <div className="ctl">
          <div className="ctl-head"><label>Fit</label></div>
          <Segmented
            value={fx.fitMode || 'crop'}
            options={[
              { value: 'crop', label: 'Crop to fill' },
              { value: 'blur', label: 'Blur fill' }
            ]}
            onChange={set('fitMode')}
          />
        </div>
        <div className="hint">
          {(fx.fitMode || 'crop') === 'crop'
            ? 'The feed fills the output shape by cropping — never squeezed. Portrait phone + 16:9 output crops the middle.'
            : 'The full feed stays visible in the middle; gaps are filled with a blurred copy of the video.'}
        </div>
        <Toggle
          label="Manual crop (pan & scan)"
          sub="Scroll on the video to zoom, drag to reposition"
          checked={fx.cropOn}
          onChange={set('cropOn')}
        />
        {fx.cropOn && (
          <>
            <Slider
              label="Zoom" value={fx.cropZoom} min={1} max={4}
              display={`${fx.cropZoom.toFixed(1)}×`}
              onChange={set('cropZoom')} onReset={() => set('cropZoom')(1.5)}
            />
            <div className="ctl">
              <div className="ctl-head"><label>Crop window aspect</label></div>
              <Segmented
                value={fx.cropAspect}
                options={[
                  { value: 'free', label: 'Free' },
                  { value: '16:9', label: '16:9' },
                  { value: '9:16', label: '9:16' },
                  { value: '4:3', label: '4:3' },
                  { value: '3:4', label: '3:4' },
                  { value: '1:1', label: '1:1' },
                  { value: '21:9', label: '21:9' }
                ]}
                onChange={set('cropAspect')}
              />
            </div>
            <button
              className="btn block"
              onClick={() => setFx({ cropX: 0.5, cropY: 0.5, cropZoom: 1.5 })}
            >
              <Icon name="move" size={13} />Recenter
            </button>
          </>
        )}
        <div className="hint">
          With manual crop on, the virtual camera outputs exactly the crop window.
          Scroll on the video to zoom, drag to pan — no need to open this panel.
        </div>
      </Card>

      <Card title="Framing" icon={<Icon name="grid" size={14} />}>
        <Toggle label="Mirror" sub="Flip horizontally" checked={fx.mirror} onChange={set('mirror')} />
        <div className="ctl">
          <div className="ctl-head"><label>Rotation</label><span className="val">{fx.rotate * 90}°</span></div>
          <Segmented
            value={String(fx.rotate)}
            options={[
              { value: '0', label: '0°' },
              { value: '1', label: '90°' },
              { value: '2', label: '180°' },
              { value: '3', label: '270°' }
            ]}
            onChange={(v) => set('rotate')(parseInt(v))}
          />
        </div>
        <Toggle label="Rule-of-thirds grid" checked={fx.grid} onChange={set('grid')} />
        <Toggle label="Smooth playback" sub="Jitter buffer for bursty Wi-Fi (preview only)" checked={!!fx.smooth} onChange={set('smooth')} />
        <div className="hint">Use 90° / 270° for portrait (vertical) video. Smooth playback trades a little latency for steadier motion.</div>
      </Card>

      <Card title="Film look" icon={<Icon name="sparkles" size={14} />}>
        <Slider label="Vignette" value={fx.vignette} min={0} max={1} display={pct(fx.vignette)} onChange={set('vignette')} onReset={() => set('vignette')(0)} />
        <Slider label="Grain" value={fx.grain} min={0} max={1} display={pct(fx.grain)} onChange={set('grain')} onReset={() => set('grain')(0)} />
      </Card>
    </div>
  );
}