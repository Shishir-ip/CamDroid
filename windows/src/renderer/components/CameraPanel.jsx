import React from 'react';
import { Card, Slider, Toggle, Select, Segmented } from './controls.jsx';
import Icon from './icons.jsx';
import { sendSet } from '../pipeline/mjpeg.js';

export default function CameraPanel({ device, info, refreshInfo, onLock }) {
  if (!device || !info) {
    return (
      <div>
        <div className="panel-title">Phone camera</div>
        <Card><div className="hint">Connect your phone to control its camera from here.</div></Card>
      </div>
    );
  }
  const send = async (obj) => {
    await sendSet(device.host, device.port, obj);
    setTimeout(refreshInfo, 400);
  };
  const lenses = (info.lenses || []).map((l) => ({ value: l.key, label: l.label }));
  const presetOptions = [
    { value: 'sd', label: 'SD (640)' },
    { value: 'hd', label: 'HD (1280)' },
    { value: 'fhd', label: 'Full HD (1920)' },
    { value: 'qhd', label: 'QHD (2560)' },
    { value: 'uhd', label: 'UHD / 4K (3840)' }
  ];
  const zoomMin = info.zoomMin ?? 1;
  const zoomMax = info.zoomMax ?? 1;
  const expMin = info.exposureMin ?? 0;
  const expMax = info.exposureMax ?? 0;
  const mode = info.latencyMode || 'normal';
  const managed = mode !== 'normal';
  const capW = info.captureWidth ?? info.width;
  const capH = info.captureHeight ?? info.height;

  return (
    <div>
      <div className="panel-title">Phone camera</div>

      <Card title="Lens" icon={<Icon name="camera" size={14} />}>
        <Select value={info.lens || ''} options={lenses} onChange={(v) => send({ lens: v })} />
        <div className="hint">Every camera on your phone — ultra-wide, main, tele, front.</div>
        {info.torchAvailable && (
          <Toggle label="Torch / flash" checked={!!info.torchOn} onChange={(v) => send({ torch: v })} />
        )}
      </Card>

      <Card title="Optics" icon={<Icon name="focus" size={14} />}>
        {zoomMax > zoomMin && (
          <Slider
            label="Zoom" value={info.zoom ?? 1} min={zoomMin} max={zoomMax}
            display={`${(info.zoom ?? 1).toFixed(1)}×`}
            onChange={(v) => send({ zoom: v })}
          />
        )}
        {expMax > expMin && (
          <Slider
            label="Exposure compensation" value={info.exposure ?? 0} min={expMin} max={expMax} step={1}
            display={`${info.exposure > 0 ? '+' : ''}${info.exposure ?? 0}`}
            onChange={(v) => send({ exposure: Math.round(v) })}
          />
        )}
        {info.focusSupported ? (
          <>
            <div className="ctl">
              <div className="ctl-head"><label>Focus</label></div>
              <Segmented
                value={info.focusMode || 'auto'}
                options={[
                  { value: 'auto', label: 'Auto' },
                  { value: 'manual', label: 'Manual' }
                ]}
                onChange={(v) => send({ focusMode: v })}
              />
            </div>
            {(info.focusMode === 'manual') && (
              <Slider
                label="Focus distance" value={info.focusDistance ?? 0} min={0} max={1} step={0.01}
                display={`${Math.round((info.focusDistance ?? 0) * 100)}%`}
                onChange={(v) => send({ focusDistance: v })}
                onReset={() => send({ focusDistance: 0 })}
              />
            )}
            <div className="hint">
              {info.focusMode === 'manual'
                ? '0% = infinity · 100% = closest focus. Slide to rack focus.'
                : 'Tap the video to focus on a spot, or switch to Manual for a focus slider.'}
            </div>
          </>
        ) : (
          <div className="hint">This lens has fixed focus — tap the video to trigger autofocus.</div>
        )}
      </Card>

      <Card title="Image" icon={<Icon name="wand" size={14} />}>
        {info.wbSupported ? (
          <>
            <div className="ctl">
              <div className="ctl-head"><label>White balance</label></div>
              <Segmented
                value={info.wbMode || 'auto'}
                options={[{ value: 'auto', label: 'Auto' }, { value: 'manual', label: 'Manual' }]}
                onChange={(v) => send({ wbMode: v })}
              />
            </div>
            {info.wbMode === 'manual' && (
              <Slider
                label="Color temperature" value={info.wbTemp ?? 5500} min={2500} max={10000} step={50}
                display={`${info.wbTemp ?? 5500} K`}
                onChange={(v) => send({ wbTemp: Math.round(v) })}
                onReset={() => send({ wbTemp: 5500 })}
              />
            )}
          </>
        ) : (
          <div className="hint">This lens handles white balance automatically.</div>
        )}
        <div className="ctl">
          <div className="ctl-head"><label>Anti-flicker</label></div>
          <Segmented
            value={info.antibanding || 'auto'}
            options={[
              { value: 'auto', label: 'Auto' },
              { value: '50', label: '50 Hz' },
              { value: '60', label: '60 Hz' },
              { value: 'off', label: 'Off' }
            ]}
            onChange={(v) => send({ antibanding: v })}
          />
        </div>
        <div className="hint">Fixes striped banding under office lighting (50 Hz EU/Asia, 60 Hz US).</div>
      </Card>

      <Card title="Audio" icon={<Icon name="mic" size={14} />}>
        {info.audioAvailable ? (
          <Toggle
            label="Stream phone microphone"
            sub="Adds the phone mic to recordings and monitoring"
            checked={!!info.audioOn}
            onChange={(v) => send({ audio: v })}
          />
        ) : (
          <div className="hint">Grant microphone permission on the phone to stream audio.</div>
        )}
        <div className="hint">Monitor and record it from the Output tab. (A virtual microphone device needs an OS driver, which CamDroid does not install.)</div>
      </Card>

      <Card title="Screen lock" icon={<Icon name="lock" size={14} />}>
        <button className="btn block" onClick={onLock} disabled={!info.lockSupported}>
          <Icon name="lock" size={13} />Lock phone screen
        </button>
        <div className="hint">
          {info.lockSupported
            ? 'Turns the phone screen off while the camera keeps streaming. The phone verifies it locked and retries if needed.'
            : 'On the phone, enable lock control once (Settings → Lock control) to use this.'}
        </div>
      </Card>

      <Card title="Stream" icon={<Icon name="video" size={14} />}>
        <div className="ctl">
          <div className="ctl-head"><label>Latency mode</label></div>
          <Segmented
            value={mode}
            options={[
              { value: 'normal', label: 'Normal' },
              { value: 'minimal', label: 'Minimal' },
              { value: 'auto', label: 'Auto' }
            ]}
            onChange={(v) => send({ mode: v })}
          />
        </div>
        <div className="hint">
          {mode === 'minimal' && 'Lowest latency & heat: 640×480 · 24 fps · quality 55.'}
          {mode === 'auto' && 'Normal quality; steps down when the phone heats up, battery is low, or the Wi-Fi link is slow.'}
          {mode === 'normal' && 'Your chosen resolution, frame rate and quality.'}
        </div>

        {info.h264Available && (
          <>
            <div className="ctl">
              <div className="ctl-head"><label>Video codec</label></div>
              <Segmented
                value={info.codec || 'mjpeg'}
                options={[
                  { value: 'mjpeg', label: 'MJPEG' },
                  { value: 'h264', label: 'H.264' }
                ]}
                onChange={(v) => send({ codec: v })}
              />
            </div>
            <div className="hint">
              {(info.codec || 'mjpeg') === 'h264'
                ? 'Hardware H.264 — far less bandwidth and heat, decoded on your GPU. Falls back to MJPEG automatically if the link fails.'
                : 'MJPEG — simplest and most compatible. Switch to H.264 for lower bandwidth on Wi-Fi.'}
            </div>
          </>
        )}

        <div className="ctl">
          <div className="ctl-head"><label>Orientation</label></div>
          <Segmented
            value={info.orientation || 'auto'}
            options={[
              { value: 'auto', label: 'Auto' },
              { value: 'portrait', label: 'Portrait' },
              { value: 'landscape', label: 'Landscape' }
            ]}
            onChange={(v) => send({ orientation: v })}
          />
        </div>
        <div className="hint">
          {(info.orientation || 'auto') === 'auto' && 'Follows how you hold the phone — upright gives vertical video.'}
          {info.orientation === 'portrait' && 'Output is always vertical.'}
          {info.orientation === 'landscape' && 'Output is always horizontal.'}
        </div>

        <div className="ctl">
          <div className="ctl-head"><label>Resolution</label></div>
          <Select
            value={info.preset || 'fhd'} options={presetOptions} disabled={managed}
            onChange={(v) => send({ preset: v })}
          />
        </div>
        <div className="ctl">
          <div className="ctl-head"><label>Aspect ratio</label></div>
          <Segmented
            value={info.aspect || '16:9'}
            options={[
              { value: '16:9', label: '16:9' },
              { value: '4:3', label: '4:3' }
            ]}
            onChange={(v) => send({ aspect: v })}
          />
        </div>
        <div className="hint">
          Capturing {capW}×{capH} from the phone{managed ? ' (set by ' + mode + ' mode)' : ''}.
          Orientation flips this to portrait when selected.
        </div>
        <div className="ctl">
          <div className="ctl-head"><label>Frame rate</label></div>
          <Select
            value={String(info.fpsTarget ?? 30)} disabled={managed}
            options={[15, 24, 30, 60].map((f) => ({ value: String(f), label: `${f} fps` }))}
            onChange={(v) => send({ fps: parseInt(v) })}
          />
        </div>
        <Slider
          label="JPEG quality" value={info.quality ?? 70} min={10} max={95} step={1}
          display={`${info.quality ?? 70}%`} disabled={managed}
          onChange={(v) => send({ quality: Math.round(v) })}
        />
        {managed && <div className="hint">Managed by {mode} mode — changing a value switches back to Normal.</div>}
      </Card>

      <Card title="Phone status" icon={<Icon name="phone" size={14} />}>
        <div className="kv"><span>Device</span><b>{info.model}</b></div>
        <div className="kv"><span>Android</span><b>{info.android}</b></div>
        <div className="kv"><span>Battery</span><b>{info.battery >= 0 ? `${info.battery}%${info.charging ? ' ⚡' : ''}` : '—'}</b></div>
        <div className="kv"><span>Stream</span><b>{info.width}×{info.height} @ {info.fps} fps</b></div>
        <div className="kv"><span>Bitrate</span><b>{((info.kbps ?? 0) / 1000).toFixed(1)} Mbit/s</b></div>
        <div className="kv"><span>Viewers</span><b>{info.clients}</b></div>
      </Card>
    </div>
  );
}