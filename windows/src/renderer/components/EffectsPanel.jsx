import React from 'react';
import { Card, Slider, Toggle, Segmented, pct } from './controls.jsx';
import Icon from './icons.jsx';

export default function EffectsPanel({ fx, setFx }) {
  const set = (key) => (v) => setFx({ [key]: v });
  return (
    <div>
      <div className="panel-title">Effects</div>

      <Card title="Background blur" icon={<Icon name="droplet" size={14} />}>
        <Toggle
          label="Blur background"
          sub="AI person segmentation — keeps you sharp"
          checked={fx.blurBg}
          onChange={set('blurBg')}
        />
        {fx.blurBg && (
          <Slider label="Blur strength" value={fx.blurAmount} min={0} max={100} step={1} display={`${fx.blurAmount}%`} onChange={set('blurAmount')} onReset={() => set('blurAmount')(50)} />
        )}
        <div className="hint">Runs on your GPU. Works best with even lighting.</div>
      </Card>

      <Card title="Face zoom" icon={<Icon name="face" size={14} />}>
        <Toggle
          label="Auto face zoom"
          sub="Detects your face and keeps it framed"
          checked={fx.faceZoom}
          onChange={set('faceZoom')}
        />
        {fx.faceZoom && (
          <>
            <Slider label="Zoom level" value={fx.faceZoomLevel} min={1} max={3} display={`${fx.faceZoomLevel.toFixed(1)}×`} onChange={set('faceZoomLevel')} onReset={() => set('faceZoomLevel')(1.6)} />
            <Slider label="Smoothing" value={fx.faceSmooth} min={0} max={100} step={1} display={`${fx.faceSmooth}%`} onChange={set('faceSmooth')} onReset={() => set('faceSmooth')(60)} />
          </>
        )}
        <div className="hint">The crop glides smoothly — no jitter when you move.</div>
      </Card>

      <Card title="Crop & framing" icon={<Icon name="crop" size={14} />}>
        <Toggle
          label="Manual crop (pan & scan)"
          sub="Drag the window on the video to reframe anywhere"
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
              <div className="ctl-head"><label>Output aspect</label></div>
              <Segmented
                value={fx.cropAspect}
                options={[
                  { value: 'free', label: 'Free' },
                  { value: '16:9', label: '16:9' },
                  { value: '4:3', label: '4:3' },
                  { value: '1:1', label: '1:1' }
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
          The virtual camera outputs exactly this window — crop a 16:9 frame out of a
          4:3 sensor, or punch in and pan to any corner. Scroll on the video to zoom.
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
        <div className="hint">Use 90° / 270° for portrait (vertical) video.</div>
      </Card>

      <Card title="Film look" icon={<Icon name="sparkles" size={14} />}>
        <Slider label="Vignette" value={fx.vignette} min={0} max={1} display={pct(fx.vignette)} onChange={set('vignette')} onReset={() => set('vignette')(0)} />
        <Slider label="Grain" value={fx.grain} min={0} max={1} display={pct(fx.grain)} onChange={set('grain')} onReset={() => set('grain')(0)} />
      </Card>
    </div>
  );
}