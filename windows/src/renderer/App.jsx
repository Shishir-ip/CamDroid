import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Muxer, ArrayBufferTarget } from 'mp4-muxer';
import Icon from './components/icons.jsx';
import ColorPanel from './components/ColorPanel.jsx';
import EffectsPanel from './components/EffectsPanel.jsx';
import CameraPanel from './components/CameraPanel.jsx';
import OutputPanel from './components/OutputPanel.jsx';
import ConnectPanel from './components/ConnectPanel.jsx';
import CropOverlay from './components/CropOverlay.jsx';
import Toasts from './components/Toasts.jsx';
import CommandPalette from './components/CommandPalette.jsx';
import Onboarding from './components/Onboarding.jsx';
import PairDialog from './components/PairDialog.jsx';
import PipView from './components/PipView.jsx';
import UpdateBanner from './components/UpdateBanner.jsx';
import { toast } from './components/toastBus.js';
import { GlPipeline } from './pipeline/gl.js';
import { startStream, fetchInfo, fetchInfoRetry, sendSet, lockPhone, setAuthToken, getAuthToken, withToken, fetchPhoneLog } from './pipeline/mjpeg.js';
import { startH264, h264Supported } from './pipeline/h264.js';
import { initVision, processFrame, consumeMask, onGesture, gesturesAvailable } from './pipeline/vision.js';
import { loadLutFile } from './pipeline/lut.js';
import { pipeline, DEFAULT_ADJ, DEFAULT_FX, applyPreset, outputDims, previewAspect } from './store.js';
import { displayToSource } from './pipeline/framing.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const TABS = [
  { id: 'color', label: 'Color', icon: 'sliders' },
  { id: 'effects', label: 'Effects', icon: 'layers' },
  { id: 'camera', label: 'Camera', icon: 'camera' },
  { id: 'output', label: 'Output', icon: 'monitor' },
  { id: 'connect', label: 'Link', icon: 'wifi' }
];
const PHONE_KEYS = ['preset', 'aspect', 'orientation', 'latencyMode', 'fpsTarget', 'quality', 'codec', 'focusMode', 'focusDistance', 'wbMode', 'wbTemp', 'antibanding', 'exposure', 'zoom'];

// Stable per-phone key: the phone reports a persistent deviceId, so profiles
// and tokens survive Wi-Fi IP / port changes. Falls back to the address key
// for older phone apps.
const stableKeyOf = (info) => (info?.deviceId ? `phone:${info.deviceId}` : null);

// Rebuild the phone-side settings object from a saved profile (codec is
// negotiated separately by the stream loop).
function phoneSetFromProfile(p) {
  const obj = {};
  if (!p) return obj;
  if (p.preset) obj.preset = p.preset;
  if (p.aspect) obj.aspect = p.aspect;
  if (p.orientation) obj.orientation = p.orientation;
  if (p.latencyMode) obj.mode = p.latencyMode;
  if (p.fpsTarget) obj.fps = p.fpsTarget;
  if (p.quality) obj.quality = p.quality;
  if (p.wbMode) obj.wbMode = p.wbMode;
  if (p.wbTemp) obj.wbTemp = p.wbTemp;
  if (p.antibanding) obj.antibanding = p.antibanding;
  if (p.focusMode) obj.focusMode = p.focusMode;
  if (p.focusDistance !== undefined) obj.focusDistance = p.focusDistance;
  if (p.exposure !== undefined) obj.exposure = p.exposure;
  if (p.zoom) obj.zoom = p.zoom;
  return obj;
}

export default function App() {
  const [settings, setSettings] = useState(null);
  const [theme, setTheme] = useState('dark');
  const [tab, setTab] = useState('color');
  const [devices, setDevices] = useState([]);
  const [current, setCurrent] = useState(null);
  const [status, setStatus] = useState('scanning');
  const [info, setInfo] = useState(null);
  const [adb, setAdb] = useState({ devices: [] });
  const [adj, setAdjState] = useState({ ...DEFAULT_ADJ });
  const [fx, setFxState] = useState({ ...DEFAULT_FX });
  const [preset, setPresetState] = useState('Natural');
  const [vcam, setVcam] = useState({ active: false, registered: false, connected: false, available: true });
  const [recording, setRecording] = useState(false);
  const [recSeconds, setRecSeconds] = useState(0);
  const [recMode, setRecMode] = useState('webm');
  const [hwEnc, setHwEnc] = useState(false);
  const [alwaysOnTop, setAlwaysOnTop] = useState(false);
  const [autoStart, setAutoStart] = useState(false);
  const [stats, setStats] = useState({ fps: 0, decodeMs: 0, latencyEst: 0, rtt: 0 });
  const [canvasTick, setCanvasTick] = useState(0);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [pairTarget, setPairTarget] = useState(null);
  const [pairQrOpen, setPairQrOpen] = useState(false);
  const [pipDevice, setPipDevice] = useState(null);
  const [userPresets, setUserPresets] = useState([]);
  const [split, setSplit] = useState(false);
  const [splitPos, setSplitPos] = useState(0.5);
  const [lutName, setLutName] = useState('');
  const [bgName, setBgName] = useState('');
  const [gestOk, setGestOk] = useState(false);
  const [canUndo, setCanUndo] = useState(false);
  const [canRedo, setCanRedo] = useState(false);
  const [latencyOverlay, setLatencyOverlay] = useState(false);
  // Explicit PC-side codec choice (null = follow the phone). Set immediately on
  // user toggle or H.264 failure so the stream restarts without waiting for polling.
  const [streamCodec, setStreamCodec] = useState(null);
  // Stream-carried rotation (H.264): reshapes the preview when the phone turns.
  const [streamRot, setStreamRot] = useState(0);

  const canvasRef = useRef(null);
  const wrapRef = useRef(null);
  const holderRef = useRef(null);
  const glRef = useRef(null);
  const busyRef = useRef(false);
  const connectingRef = useRef(false);
  const currentRef = useRef(null);
  const infoRef = useRef(null);
  const recorderRef = useRef(null);
  const mp4Ref = useRef(null);
  const chunksRef = useRef([]);
  const camFramesRef = useRef(0);
  const bgInputRef = useRef(null);
  const histRef = useRef({ undo: [], redo: [] });
  const histTimer = useRef(null);
  const profileTimer = useRef(null);
  const gestureCooldown = useRef(0);
  const lastGesture = useRef({ name: null, since: 0 });
  const smoothRef = useRef({ bmp: null, timer: 0 });

  currentRef.current = current;
  infoRef.current = info;

  const showToast = useCallback((msg) => toast.info(msg), []);

  // ---------------------------------------------------------------- crash reporting
  useEffect(() => {
    const onErr = (e) => window.camdroid?.reportCrash({ kind: 'renderer-error', message: e.message, stack: e.error?.stack });
    const onRej = (e) => window.camdroid?.reportCrash({ kind: 'renderer-rejection', message: String(e.reason?.message || e.reason), stack: e.reason?.stack });
    window.addEventListener('error', onErr);
    window.addEventListener('unhandledrejection', onRej);
    return () => { window.removeEventListener('error', onErr); window.removeEventListener('unhandledrejection', onRej); };
  }, []);

  // ---------------------------------------------------------------- settings & devices
  useEffect(() => {
    window.camdroid.getSettings().then((s) => {
      setSettings(s);
      setTheme(s.theme || 'dark');
      setAutoStart(!!s.autoStart);
      setUserPresets(s.userPresets || []);
      setLatencyOverlay(!!s.latencyOverlay);
      for (const [key, tok] of Object.entries(s.deviceTokens || {})) {
        const [host, port] = key.split(':');
        setAuthToken(host, parseInt(port), tok);
      }
    });
    const off = window.camdroid.onDevices((list) => setDevices(list));
    window.camdroid.adbStatus().then(setAdb);
    const adbTimer = setInterval(() => window.camdroid.adbStatus().then(setAdb), 6000);
    initVision().then(() => setGestOk(gesturesAvailable()));
    if (typeof VideoEncoder !== 'undefined') {
      VideoEncoder.isConfigSupported({ codec: 'avc1.42001f', width: 1280, height: 720, hardwareAcceleration: 'prefer-hardware' })
        .then((s) => setHwEnc(!!s.supported)).catch(() => {});
    }
    return () => { off(); clearInterval(adbTimer); };
  }, []);

  useEffect(() => { document.documentElement.setAttribute('data-theme', theme); }, [theme]);
  useEffect(() => { pipeline.splitCompare = split; pipeline.splitPos = splitPos; }, [split, splitPos]);

  const patchSettings = (patch) => window.camdroid.setSettings(patch);

  // ---------------------------------------------------------------- history (undo/redo)
  const snapshot = () => ({ adj: { ...pipeline.adj }, fx: { ...pipeline.fx } });
  const pushHistory = useCallback(() => {
    clearTimeout(histTimer.current);
    histTimer.current = setTimeout(() => {
      const h = histRef.current;
      h.undo.push(snapshot());
      if (h.undo.length > 60) h.undo.shift();
      h.redo = [];
      setCanUndo(true); setCanRedo(false);
    }, 450);
  }, []);
  const applySnap = (s) => {
    pipeline.adj = { ...s.adj }; pipeline.fx = { ...s.fx };
    setAdjState({ ...s.adj }); setFxState({ ...s.fx }); setPresetState('Custom');
    saveProfile(profileKey(), { adj: pipeline.adj, fx: pipeline.fx });
  };
  const undo = useCallback(() => {
    const h = histRef.current;
    if (!h.undo.length) return;
    h.redo.push(snapshot());
    applySnap(h.undo.pop());
    setCanUndo(h.undo.length > 0); setCanRedo(true);
  }, []);
  const redo = useCallback(() => {
    const h = histRef.current;
    if (!h.redo.length) return;
    h.undo.push(snapshot());
    applySnap(h.redo.pop());
    setCanUndo(true); setCanRedo(h.redo.length > 0);
  }, []);

  // ---------------------------------------------------------------- per-device profiles
  const saveProfile = useCallback((deviceId, patch) => {
    if (!deviceId) return;
    clearTimeout(profileTimer.current);
    profileTimer.current = setTimeout(() => {
      window.camdroid.getSettings().then((s) => {
        const profiles = { ...(s.deviceProfiles || {}) };
        profiles[deviceId] = { ...(profiles[deviceId] || {}), ...patch };
        patchSettings({ deviceProfiles: profiles });
      });
    }, 700);
  }, []);

  // Profile key for the live phone: stable deviceId when known, else address.
  const profileKey = useCallback(() => {
    return stableKeyOf(infoRef.current) || currentRef.current?.id || null;
  }, []);

  // ---------------------------------------------------------------- connection
  const connect = useCallback(async (device) => {
    if (connectingRef.current) return;
    connectingRef.current = true;
    setStatus('connecting');
    try {
      const inf = await fetchInfoRetry(device.host, device.port, 3);
      if (inf.app !== 'CamDroid') throw new Error('not CamDroid');
      const key = `${device.host}:${device.port}`;
      const s0 = await window.camdroid.getSettings();
      const stable = stableKeyOf(inf);
      // Token may be stored under the address OR the phone's stable identity
      // (covers DHCP IP changes since the last pairing).
      let tok = s0.deviceTokens?.[key];
      if (!tok && stable) tok = s0.deviceTokens?.[stable];
      if (tok) {
        setAuthToken(device.host, device.port, tok);
        const tokens = { ...(s0.deviceTokens || {}), [key]: tok };
        if (stable) tokens[stable] = tok;
        patchSettings({ deviceTokens: tokens });
      }
      if (inf.pairingRequired && !tok && device.transport !== 'usb') {
        setPairTarget(device);
        setStatus('scanning');
        toast.warn('This phone needs pairing — scan the PC QR code from the phone app');
        return;
      }
      setCurrent(device);
      setInfo(inf);
      patchSettings({ lastDevice: device.id, lastHost: device.host, lastPort: device.port });
      // version handshake
      if ((inf.protocol || 1) < 2) toast.warn('Phone app is outdated — update it for pairing and H.264');
      // restore profile (stable identity first, then legacy address key)
      const s = await window.camdroid.getSettings();
      const prof = (stable && s.deviceProfiles?.[stable]) || s.deviceProfiles?.[device.id];
      if (prof) {
        if (prof.adj) { pipeline.adj = { ...DEFAULT_ADJ, ...prof.adj }; setAdjState({ ...pipeline.adj }); }
        if (prof.fx) { pipeline.fx = { ...DEFAULT_FX, ...prof.fx }; setFxState({ ...pipeline.fx }); }
        if (prof.preset) setPresetState(prof.preset);
        const obj = phoneSetFromProfile(prof.phone);
        if (Object.keys(obj).length) sendSet(device.host, device.port, obj);
        // Migrate a legacy address-keyed profile onto the stable identity.
        if (stable && !s.deviceProfiles?.[stable]) saveProfile(stable, prof);
      }
    } catch {
      toast.error('Could not reach that device — run Diagnostics in the Link tab');
      setStatus('scanning');
    } finally {
      connectingRef.current = false;
    }
  }, [saveProfile]);

  const disconnect = useCallback(() => {
    setCurrent(null); setInfo(null); setStatus('scanning');
    setStreamCodec(null);
  }, []);

  const onPaired = useCallback(({ host, port, token, name }) => {
    const key = `${host}:${port}`;
    window.camdroid.getSettings().then((s) => {
      patchSettings({ deviceTokens: { ...(s.deviceTokens || {}), [key]: token } });
    });
    setPairTarget(null);
    setPairQrOpen(false);
    const dev = devices.find((d) => d.host === host && d.port === port)
      || { id: `wifi:${host}:${port}`, name: name || 'CamDroid phone', host, port, transport: 'wifi' };
    connect(dev);
  }, [devices, connect]);

  // auto-connect
  useEffect(() => {
    if (!settings || !settings.autoConnect || current || devices.length === 0) return;
    const last = devices.find((d) => d.id === settings.lastDevice);
    connect(last || devices[0]);
  }, [devices, settings, current, connect]);

  const triedCachedRef = useRef(false);
  useEffect(() => {
    if (!settings || !settings.autoConnect || triedCachedRef.current) return;
    if (!settings.lastHost || !settings.lastPort) return;
    triedCachedRef.current = true;
    const host = settings.lastHost, port = settings.lastPort;
    (async () => {
      try {
        // Quick probe first so an offline phone doesn't raise a startup error.
        const inf = await fetchInfo(host, port, 2000);
        if (inf.app !== 'CamDroid') return;
        // Full connect path: restores the saved color profile and phone
        // settings, so reopening the PC app remembers everything.
        connect({ id: `wifi:${host}:${port}`, name: inf.model || 'CamDroid phone', host, port, transport: 'wifi' });
      } catch {}
    })();
  }, [settings, connect]);

  // ---------------------------------------------------------------- frame handling
  const pushVcam = useCallback((bmp) => {
    const gl = glRef.current;
    const canvas = canvasRef.current;
    if (!gl || !canvas) return;
    const { w: sw, h: sh } = outputDims(bmp.width, bmp.height, pipeline.fx);
    if (canvas.width !== sw || canvas.height !== sh) { canvas.width = sw; canvas.height = sh; }
    gl.render();                       // upright display pass
    const rgba = gl.renderToOutput(sw, sh); // zero-copy top-down output
    if (rgba) {
      window.camdroid.vcamFrame({ data: rgba.buffer, width: sw, height: sh });
      camFramesRef.current++;
    }
  }, []);

  const handleBitmap = useCallback(async (bmp, t0) => {
    if (busyRef.current) { bmp.close?.(); return; }
    busyRef.current = true;
    try {
      const gl = glRef.current;
      if (gl) {
        const mask = processFrame(bmp, t0) || consumeMask();
        gl.setFrame(bmp);
        if (mask) gl.setMask(mask.bytes, mask.w, mask.h);
        pipeline.stats.width = bmp.width;
        pipeline.stats.height = bmp.height;
        if (pipeline.vcamActive) {
          if (pipeline.fx.smooth) {
            // paced output: keep latest frame, push on a steady timer
            const old = smoothRef.current.bmp;
            smoothRef.current.bmp = bmp;
            old?.close?.();
          } else {
            pushVcam(bmp);
          }
        }
      }
      if (!pipeline.vcamActive || !pipeline.fx.smooth) bmp.close?.();
      pipeline.stats.decodeMs = Math.round(performance.now() - t0);
    } catch {}
    busyRef.current = false;
  }, [pushVcam]);

  // smooth-output pacing timer
  useEffect(() => {
    const t = setInterval(() => {
      if (pipeline.vcamActive && pipeline.fx.smooth && smoothRef.current.bmp && !busyRef.current) {
        const bmp = smoothRef.current.bmp;
        pushVcam(bmp);
      }
    }, 33);
    return () => clearInterval(t);
  }, [pushVcam]);

  const handleBitmapRef = useRef(handleBitmap);
  handleBitmapRef.current = handleBitmap;

  // stream loop (MJPEG or H.264)
  const codec = streamCodec || info?.codec || 'mjpeg';
  useEffect(() => {
    if (!current) return;
    const ctrl = new AbortController();
    let cancelled = false;
    let delayMs = 600;
    const useH264 = codec === 'h264' && h264Supported();
    let fellBack = false;
    let h264Fails = 0;
    (async () => {
      while (!cancelled) {
        try {
          // Keep the phone's encoder in sync with what this PC consumes:
          // MJPEG viewers must force codec=mjpeg, otherwise the phone (in
          // H.264 mode) only publishes 2 fps snapshot JPEGs -> heavy stutter.
          // Also re-apply the saved phone settings (WB, exposure, zoom, …) so
          // a stop/start on the phone comes back exactly as it was.
          const s = await window.camdroid.getSettings().catch(() => null);
          const pk = stableKeyOf(infoRef.current) || current.id;
          const saved = s?.deviceProfiles?.[pk]?.phone || s?.deviceProfiles?.[current.id]?.phone;
          const setObj = { ...phoneSetFromProfile(saved), codec: useH264 ? 'h264' : 'mjpeg' };
          await sendSet(current.host, current.port, setObj);
          if (cancelled) break;
          if (useH264) {
            pipeline.streamRotate = 0;
            setStreamRot(0);
            await startH264(current.host, current.port, {
              onOpen: () => { h264Fails = 0; setStatus('live'); delayMs = 600; },
              onFrame: (bmp, rot) => {
                if (rot !== pipeline.streamRotate) { pipeline.streamRotate = rot; setStreamRot(rot); }
                handleBitmapRef.current(bmp, performance.now());
              },
              onError: (msg) => {
                if (fellBack) return;
                fellBack = true;
                toast.warn('H.264 failed (' + msg + ') — switched to MJPEG');
                sendSet(current.host, current.port, { codec: 'mjpeg' });
                setStreamCodec('mjpeg'); // restarts this loop on the MJPEG path
              }
            }, ctrl.signal);
          } else {
            pipeline.streamRotate = 0;
            setStreamRot(0);
            // Latest-frame-wins decoding: never let async JPEG decodes finish
            // out of order (that shows as jitter/flicker), never queue stale frames.
            let latest = null;
            let decoding = false;
            const drain = async () => {
              if (decoding) return;
              decoding = true;
              while (latest && !cancelled) {
                const jpeg = latest;
                latest = null;
                const t0 = performance.now();
                try {
                  const bmp = await createImageBitmap(new Blob([jpeg], { type: 'image/jpeg' }));
                  handleBitmapRef.current(bmp, t0);
                } catch {}
              }
              decoding = false;
            };
            await startStream(withToken(`http://${current.host}:${current.port}/stream`, current.host, current.port), {
              onOpen: () => { setStatus('live'); delayMs = 600; },
              onFrame: (jpeg) => { latest = jpeg; drain(); }
            }, ctrl.signal);
          }
        } catch {}
        if (cancelled) break;
        // The phone keeps refusing H.264 (encoder unavailable / falls back):
        // stop ping-ponging and settle on MJPEG.
        if (useH264 && !fellBack) {
          h264Fails++;
          if (h264Fails >= 2) {
            toast.warn('H.264 unavailable on this phone — using MJPEG');
            setStreamCodec('mjpeg');
            break;
          }
        }
        setStatus('reconnecting');
        await sleep(delayMs);
        // Cap the backoff low so a phone that was stopped and started again is
        // picked up within ~2s instead of waiting out a long 5s retry window.
        delayMs = Math.min(delayMs * 2, 2000);
      }
    })();
    return () => { cancelled = true; ctrl.abort(); };
  }, [current?.id, current?.host, current?.port, codec]);

  useEffect(() => {
    if (!current) return;
    const exact = devices.find((d) => d.id === current.id);
    // Same phone, new port (server restarted on a different port): follow it.
    const byHost = current.transport === 'wifi'
      ? devices.find((d) => d.transport === 'wifi' && d.host === current.host)
      : null;
    const updated = exact || byHost;
    if (updated && (updated.host !== current.host || updated.port !== current.port || updated.id !== current.id)) {
      setCurrent(updated);
    }
  }, [devices, current]);

  // phone info polling + RTT + profile capture
  const refreshInfo = useCallback(async () => {
    const d = currentRef.current;
    if (!d) return;
    const t0 = performance.now();
    try {
      const inf = await fetchInfo(d.host, d.port);
      const rtt = Math.round(performance.now() - t0);
      pipeline.stats.rtt = rtt;
      setInfo(inf);
      const phone = {};
      for (const k of PHONE_KEYS) if (inf[k] !== undefined) phone[k] = inf[k];
      saveProfile(profileKey(), { phone, name: inf.model });
      // Remember the pairing token under the phone's stable identity too, so
      // an IP change never forces re-pairing.
      const stable = stableKeyOf(inf);
      const tok = getAuthToken(d.host, d.port);
      if (stable && tok) {
        const s = await window.camdroid.getSettings();
        if (s.deviceTokens?.[stable] !== tok) {
          patchSettings({ deviceTokens: { ...(s.deviceTokens || {}), [stable]: tok } });
        }
      }
    } catch {}
  }, [saveProfile, profileKey]);

  useEffect(() => {
    if (!current) return;
    const t = setInterval(refreshInfo, 3000);
    return () => clearInterval(t);
  }, [current?.id, refreshInfo]);

  // gestures
  useEffect(() => {
    onGesture((name) => {
      if (!pipeline.fx.gestures) return;
      const now = Date.now();
      if (now < gestureCooldown.current) return;
      if (lastGesture.current.name !== name) { lastGesture.current = { name, since: now }; return; }
      if (now - lastGesture.current.since < 600) return;
      gestureCooldown.current = now + 2500;
      lastGesture.current = { name: null, since: 0 };
      if (name === 'Open_Palm') { toast.info('Gesture: locking phone'); onLockPhoneRef.current?.(); }
      else if (name === 'Victory') { toast.info('Gesture: snapshot'); onSnapshotRef.current?.(); }
      else if (name === 'Thumb_Up') {
        const next = !(pipeline.fx.bgMode === 'blur' || pipeline.fx.blurBg);
        setFx({ bgMode: next ? 'blur' : 'off', blurBg: next });
        toast.info('Gesture: blur ' + (next ? 'on' : 'off'));
      }
    });
  }, []);

  // ---------------------------------------------------------------- GL + render loop
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let gl;
    try { gl = new GlPipeline(canvas); } catch (e) { toast.error(e.message); return; }
    glRef.current = gl;
    if (pipeline.bgImage) gl.setBg(pipeline.bgImage);
    if (pipeline.lut) gl.setLut(pipeline.lut.data, pipeline.lut.size);

    let raf = 0, timer = 0, stopped = false, frameCount = 0, lastStat = performance.now();
    const tick = () => {
      if (stopped) return;
      const g = glRef.current;
      if (g) {
        if (!pipeline.vcamActive) { g.render(); frameCount++; }
        else { frameCount += camFramesRef.current; camFramesRef.current = 0; }
      }
      const now = performance.now();
      if (now - lastStat >= 1000) {
        pipeline.stats.fps = frameCount;
        const fps = frameCount || 1;
        const lat = Math.round(pipeline.stats.rtt / 2 + pipeline.stats.decodeMs + 1000 / fps / 2);
        pipeline.stats.latencyEst = lat;
        setStats({ fps: frameCount, decodeMs: pipeline.stats.decodeMs, latencyEst: lat, rtt: pipeline.stats.rtt });
        frameCount = 0; lastStat = now;
      }
      schedule();
    };
    const schedule = () => {
      if (stopped) return;
      if (document.visibilityState === 'visible') raf = requestAnimationFrame(tick);
      else timer = setTimeout(tick, 33);
    };
    const onVisibility = () => { cancelAnimationFrame(raf); clearTimeout(timer); schedule(); };
    document.addEventListener('visibilitychange', onVisibility);
    const onLost = (e) => { e.preventDefault(); glRef.current = null; };
    const onRestored = () => {
      try {
        glRef.current = new GlPipeline(canvas);
        if (pipeline.bgImage) glRef.current.setBg(pipeline.bgImage);
        if (pipeline.lut) glRef.current.setLut(pipeline.lut.data, pipeline.lut.size);
      } catch (e) { toast.error(e.message); }
    };
    canvas.addEventListener('webglcontextlost', onLost);
    canvas.addEventListener('webglcontextrestored', onRestored);
    schedule();
    return () => {
      stopped = true; cancelAnimationFrame(raf); clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisibility);
      canvas.removeEventListener('webglcontextlost', onLost);
      canvas.removeEventListener('webglcontextrestored', onRestored);
      glRef.current = null;
    };
  }, []);

  // canvas sizing — the preview always has the selected output shape (or the
  // crop window's shape), so the feed is never squeezed into the container.
  useEffect(() => {
    const wrap = wrapRef.current;
    const canvas = canvasRef.current;
    if (!wrap || !canvas) return;
    const apply = () => {
      const srcW = pipeline.stats.width || 1280;
      const srcH = pipeline.stats.height || 720;
      let nw, nh;
      if (pipeline.vcamActive) {
        const d = outputDims(srcW, srcH, pipeline.fx);
        nw = d.w; nh = d.h;
      } else {
        const a = previewAspect(srcW, srcH, pipeline.fx);
        const r = wrap.getBoundingClientRect();
        let tw, th;
        if (r.width / r.height > a) { th = r.height; tw = th * a; }
        else { tw = r.width; th = tw / a; }
        let scale = Math.min(window.devicePixelRatio || 1, 2);
        if (tw * scale > 2560) scale = 2560 / tw;
        if (th * scale > 1440) scale = 1440 / th;
        nw = Math.max(2, Math.round(tw * scale));
        nh = Math.max(2, Math.round(th * scale));
      }
      // Assign only on change: writing canvas.width clears the bitmap.
      if (canvas.width !== nw) canvas.width = nw;
      if (canvas.height !== nh) canvas.height = nh;
      setCanvasTick((t) => t + 1);
    };
    apply();
    const ro = new ResizeObserver(apply);
    ro.observe(wrap);
    return () => ro.disconnect();
  }, [vcam.active, fx.cropOn, fx.cropAspect, fx.cropZoom, fx.outAspect, fx.fitMode, fx.rotate, streamRot, status, info?.width, info?.height]);

  // ---------------------------------------------------------------- state sync
  const setAdj = (patch) => {
    pipeline.adj = { ...pipeline.adj, ...patch };
    setAdjState({ ...pipeline.adj });
    pushHistory();
    saveProfile(profileKey(), { adj: pipeline.adj });
  };
  const setFx = (patch) => {
    if (patch.cropOn === true) patch = { ...patch, faceZoom: false };
    if (patch.faceZoom === true) patch = { ...patch, cropOn: false };
    pipeline.fx = { ...pipeline.fx, ...patch };
    setFxState({ ...pipeline.fx });
    pushHistory();
    saveProfile(profileKey(), { fx: pipeline.fx });
  };
  const setPreset = (name) => {
    if (name === 'Custom') { setPresetState('Custom'); return; }
    const { adj: a, fx: f } = applyPreset(name);
    setAdjState(a); setFxState(f); setPresetState(name);
    pushHistory();
    saveProfile(profileKey(), { adj: a, fx: f, preset: name });
  };

  // ---------------------------------------------------------------- virtual camera
  const refreshVcam = useCallback(async () => {
    const s = await window.camdroid.vcamStatus();
    setVcam(s); pipeline.vcamActive = s.active;
    return s;
  }, []);
  useEffect(() => { refreshVcam(); const t = setInterval(refreshVcam, 2500); return () => clearInterval(t); }, [refreshVcam]);

  const onVcamToggle = async (on) => {
    if (on) {
      const canvas = canvasRef.current;
      toast.info('Enabling virtual camera… (admin prompt may appear)');
      const s = await window.camdroid.vcamEnable({ width: canvas?.width || 1280, height: canvas?.height || 720, fps: 30 });
      setVcam(s); pipeline.vcamActive = s.active;
      if (s.active) toast.success(s.backend === 'mf' ? 'Virtual camera live — pick “CamDroid” in your app' : 'Virtual camera live — pick “DirectShow Softcam”');
      else if (s.error) toast.error(s.error);
    } else {
      const s = await window.camdroid.vcamDisable();
      setVcam(s); pipeline.vcamActive = false;
    }
  };

  // ---------------------------------------------------------------- recording / snapshot
  useEffect(() => {
    if (!recording) return;
    const t = setInterval(() => setRecSeconds((s) => s + 1), 1000);
    return () => clearInterval(t);
  }, [recording]);

  const finishSave = async (blob, ext, mimeLabel) => {
    const data = await blob.arrayBuffer();
    const name = `CamDroid_${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)}.${ext}`;
    const res = await window.camdroid.saveFile({ name, data, filters: [{ name: mimeLabel, extensions: [ext] }] });
    if (res.ok) toast.success('Recording saved');
  };

  const stopMp4 = async () => {
    const m = mp4Ref.current;
    if (!m) return;
    mp4Ref.current = null;
    try {
      m.trackReader?.cancel();
      await m.encoder.flush();
      m.encoder.close();
      m.muxer.finalize();
      const blob = new Blob([m.target.buffer], { type: 'video/mp4' });
      await finishSave(blob, 'mp4', 'MP4 video');
    } catch (e) { toast.error('MP4 finalize failed: ' + e.message); }
    setRecording(false);
  };

  const startMp4 = async (canvas) => {
    const fps = 30;
    const w = canvas.width - (canvas.width % 2);
    const h = canvas.height - (canvas.height % 2);
    const target = new ArrayBufferTarget();
    const muxer = new Muxer({
      target,
      video: { codec: 'avc', width: w, height: h, frameRate: fps },
      fastStart: 'in-memory'
    });
    const encoder = new VideoEncoder({
      output: (chunk, meta) => muxer.addVideoChunk(chunk, meta),
      error: (e) => toast.error('Encoder: ' + e.message)
    });
    encoder.configure({
      codec: 'avc1.42001f', width: w, height: h, bitrate: 8_000_000, framerate: fps,
      hardwareAcceleration: 'prefer-hardware', latencyMode: 'realtime'
    });
    const stream = canvas.captureStream(fps);
    const track = stream.getVideoTracks()[0];
    const reader = new MediaStreamTrackProcessor({ track }).readable.getReader();
    let frames = 0;
    (async () => {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!mp4Ref.current) { value.close(); break; }
        encoder.encode(value, { keyFrame: frames % 60 === 0 });
        value.close();
        frames++;
      }
    })();
    mp4Ref.current = { encoder, muxer, target, trackReader: reader };
    setRecSeconds(0); setRecording(true);
  };

  const onRecordToggle = async () => {
    if (recording) {
      if (recMode === 'mp4') await stopMp4();
      else recorderRef.current?.stop();
      return;
    }
    const canvas = canvasRef.current;
    if (!canvas || status !== 'live') { toast.warn('Connect your phone first'); return; }
    try {
      if (recMode === 'mp4' && typeof VideoEncoder !== 'undefined' && typeof MediaStreamTrackProcessor !== 'undefined') {
        await startMp4(canvas);
        return;
      }
      const stream = canvas.captureStream(30);
      const mime = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'].find((m) => MediaRecorder.isTypeSupported(m));
      const rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 8_000_000 });
      chunksRef.current = [];
      rec.ondataavailable = (e) => { if (e.data.size) chunksRef.current.push(e.data); };
      rec.onstop = async () => {
        setRecording(false);
        const blob = new Blob(chunksRef.current, { type: 'video/webm' });
        await finishSave(blob, 'webm', 'WebM video');
      };
      rec.start(1000);
      recorderRef.current = rec;
      setRecSeconds(0); setRecording(true);
    } catch (e) { toast.error('Recording failed: ' + e.message); }
  };

  const onSnapshot = async () => {
    const canvas = canvasRef.current;
    if (!canvas || status !== 'live') { toast.warn('Connect your phone first'); return; }
    const blob = await new Promise((r) => canvas.toBlob(r, 'image/png'));
    const data = await blob.arrayBuffer();
    const name = `CamDroid_${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)}.png`;
    const res = await window.camdroid.saveFile({ name, data, filters: [{ name: 'PNG image', extensions: ['png'] }] });
    if (res.ok) toast.success('Snapshot saved');
  };
  const onSnapshotRef = useRef(onSnapshot); onSnapshotRef.current = onSnapshot;

  // ---------------------------------------------------------------- misc handlers
  // Tap-to-focus, routed from the framing overlay (normalized canvas coords).
  const focusAt = (nx, ny) => {
    const d = currentRef.current;
    if (!d || status !== 'live' || pipeline.fx.cropOn) return;
    const canvas = canvasRef.current;
    const sw = pipeline.stats.width, sh = pipeline.stats.height;
    if (!canvas || !sw) return;
    const src = displayToSource(nx, ny, canvas.width, canvas.height, sw, sh, pipeline.fx);
    const x = Math.min(1, Math.max(0, src[0]));
    const y = Math.min(1, Math.max(0, 1 - src[1]));
    sendSet(d.host, d.port, { focus: { x, y } });
    toast.info('Focusing…');
  };

  const onLockPhone = async () => {
    const d = currentRef.current;
    if (!d) { toast.warn('Connect your phone first'); return; }
    if (infoRef.current && !infoRef.current.lockSupported) { toast.warn('Enable lock control on the phone first (Settings)'); return; }
    const res = await lockPhone(d.host, d.port);
    if (res.ok) toast.success('Locking phone screen — camera keeps streaming');
    else toast.error(res.error === 'pairing required' ? 'Pair with the phone first' : 'Could not lock the phone');
    setTimeout(refreshInfo, 900);
  };
  const onLockPhoneRef = useRef(onLockPhone); onLockPhoneRef.current = onLockPhone;

  const toggleTheme = () => { const next = theme === 'dark' ? 'light' : 'dark'; setTheme(next); patchSettings({ theme: next }); };
  const togglePin = async () => { const next = !alwaysOnTop; setAlwaysOnTop(await window.camdroid.setAlwaysOnTop(next)); };
  const onAutoStart = async (on) => setAutoStart(await window.camdroid.setAutoStart(on));
  const onAutoConnect = (on) => patchSettings({ autoConnect: on }).then(setSettings);

  // LUT + background
  const onLoadLut = async (file) => {
    try {
      const lut = await loadLutFile(file);
      pipeline.lut = lut; pipeline.lutOn = true; pipeline.lutName = file.name;
      glRef.current?.setLut(lut.data, lut.size);
      setLutName(file.name);
      toast.success('LUT loaded: ' + file.name);
    } catch (e) { toast.error('LUT error: ' + e.message); }
  };
  const onClearLut = () => { pipeline.lut = null; pipeline.lutOn = false; setLutName(''); toast.info('LUT removed'); };
  const onPickBg = () => bgInputRef.current?.click();
  const onBgFile = async (e) => {
    const f = e.target.files?.[0]; e.target.value = '';
    if (!f) return;
    try {
      const bmp = await createImageBitmap(f);
      pipeline.bgImage = bmp;
      glRef.current?.setBg(bmp);
      setBgName(f.name);
      setFx({ bgMode: 'image', blurBg: false });
      toast.success('Background set');
    } catch { toast.error('Could not load that image'); }
  };

  // saved looks
  const onSaveLook = () => {
    const name = `My look ${userPresets.length + 1}`;
    const entry = { name, adj: { ...pipeline.adj }, fx: { ...pipeline.fx } };
    const next = [...userPresets, entry];
    setUserPresets(next); patchSettings({ userPresets: next });
    toast.success('Saved “' + name + '”');
  };
  const onApplyLook = (p) => {
    pipeline.adj = { ...DEFAULT_ADJ, ...p.adj }; pipeline.fx = { ...DEFAULT_FX, ...p.fx };
    setAdjState({ ...pipeline.adj }); setFxState({ ...pipeline.fx }); setPresetState(p.name);
    pushHistory();
    saveProfile(profileKey(), { adj: pipeline.adj, fx: pipeline.fx, preset: p.name });
  };
  const onDeleteLook = (name) => {
    const next = userPresets.filter((p) => p.name !== name);
    setUserPresets(next); patchSettings({ userPresets: next });
  };

  // export logs
  const onExportLogs = async () => {
    const pc = await window.camdroid.exportLogs();
    let phone = '';
    const d = currentRef.current;
    if (d) phone = (await fetchPhoneLog(d.host, d.port)) || '(phone log unavailable)';
    const bundle = pc + '\n\n=== Phone log ===\n' + phone;
    const data = new TextEncoder().encode(bundle);
    const res = await window.camdroid.saveFile({ name: 'CamDroid-diagnostics.txt', data, filters: [{ name: 'Text', extensions: ['txt'] }] });
    if (res.ok) toast.success('Diagnostics exported');
  };

  // ---------------------------------------------------------------- hotkeys + palette
  useEffect(() => {
    const onKey = (e) => {
      const tag = e.target?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') {
        if (e.key === 'Escape') e.target.blur();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setPaletteOpen((o) => !o); return; }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); return; }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') { e.preventDefault(); redo(); return; }
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      switch (e.key.toLowerCase()) {
        case 's': onSnapshot(); break;
        case 'r': onRecordToggle(); break;
        case 'l': onLockPhone(); break;
        case 'b': pipeline.bypass = true; break;
        case '1': setTab('color'); break;
        case '2': setTab('effects'); break;
        case '3': setTab('camera'); break;
        case '4': setTab('output'); break;
        case '5': setTab('connect'); break;
        case 'escape': setPaletteOpen(false); break;
      }
    };
    const onUp = (e) => { if (e.key.toLowerCase() === 'b') pipeline.bypass = false; };
    window.addEventListener('keydown', onKey);
    window.addEventListener('keyup', onUp);
    return () => { window.removeEventListener('keydown', onKey); window.removeEventListener('keyup', onUp); };
  }, [undo, redo]);

  const commands = [
    { id: 'blur', label: 'Toggle background blur', icon: 'droplet', keywords: 'blur background', run: () => { const n = !(pipeline.fx.bgMode === 'blur'); setFx({ bgMode: n ? 'blur' : 'off', blurBg: n }); } },
    { id: 'face', label: 'Toggle auto-framing', icon: 'face', keywords: 'face zoom follow', run: () => setFx({ faceZoom: !pipeline.fx.faceZoom }) },
    { id: 'lock', label: 'Lock phone screen', icon: 'lock', keywords: 'lock screen off', run: onLockPhone },
    { id: 'snap', label: 'Take snapshot', icon: 'camera', keywords: 'screenshot photo', hint: 'S', run: onSnapshot },
    { id: 'rec', label: 'Start / stop recording', icon: 'video', keywords: 'record video', hint: 'R', run: onRecordToggle },
    { id: 'vcam', label: 'Toggle virtual camera', icon: 'monitor', keywords: 'webcam output', run: () => onVcamToggle(!vcam.active) },
    { id: 'split', label: 'Toggle before / after split', icon: 'split', keywords: 'compare', run: () => setSplit((s) => !s) },
    { id: 'theme', label: 'Toggle light / dark theme', icon: 'sun', keywords: 'theme dark light', run: toggleTheme },
    { id: 'undo', label: 'Undo', icon: 'undo', hint: 'Ctrl+Z', run: undo },
    { id: 'redo', label: 'Redo', icon: 'redo', hint: 'Ctrl+Shift+Z', run: redo },
    { id: 'logs', label: 'Export diagnostics', icon: 'log', keywords: 'logs crash export', run: onExportLogs },
    ...['sd', 'hd', 'fhd', 'qhd', 'uhd'].map((p) => ({
      id: 'res-' + p, label: `Resolution: ${p.toUpperCase()}`, icon: 'video', keywords: 'resolution ' + p,
      run: () => { const d = currentRef.current; if (d) sendSet(d.host, d.port, { preset: p }); }
    })),
    ...TABS.map((t, i) => ({ id: 'tab-' + t.id, label: 'Go to ' + t.label, icon: t.icon, hint: String(i + 1), run: () => setTab(t.id) }))
  ];

  const live = status === 'live';
  const pillText = live
    ? `${current?.name || 'Phone'} · ${current?.transport === 'usb' ? 'USB' : 'Wi-Fi'}`
    : status === 'connecting' ? 'Connecting…'
    : status === 'reconnecting' ? 'Reconnecting…'
    : 'Looking for your phone…';

  const sampleFn = useCallback(() => glRef.current?.sampleSmall(), []);

  // ---------------------------------------------------------------- render
  return (
    <div className="app">
      <div className="topbar">
        <div className="logo"><span className="logo-mark"><Icon name="aperture" size={16} /></span>CamDroid</div>
        <div className={'device-pill' + (live ? ' live' : '')}>
          <span className="dot" />
          {live && <Icon name={current?.transport === 'usb' ? 'usb' : 'wifi'} size={13} />}
          {pillText}
        </div>
        <div className="spacer" />
        <UpdateBanner compact />
        <button className="icon-btn" title="Command palette (Ctrl+K)" onClick={() => setPaletteOpen(true)}><Icon name="command" size={16} /></button>
        <button className="icon-btn" title="Toggle theme" onClick={toggleTheme}><Icon name={theme === 'dark' ? 'sun' : 'moon'} size={16} /></button>
        <button className={'icon-btn' + (alwaysOnTop ? ' on' : '')} title="Always on top" onClick={togglePin}><Icon name="pin" size={16} /></button>
        <button className="icon-btn" title="Minimize" onClick={() => window.camdroid.minimize()}><Icon name="minimize" size={16} /></button>
      </div>

      <div className="main">
        <div className="stage">
          <div className="video-wrap" ref={wrapRef}>
            <div className="canvas-holder" ref={holderRef}>
              <canvas ref={canvasRef} />
              {fx.grid && live && (
                <div className="grid-overlay">
                  <div className="gl" style={{ left: '33.3%', top: 0, bottom: 0, width: 1 }} />
                  <div className="gl" style={{ left: '66.6%', top: 0, bottom: 0, width: 1 }} />
                  <div className="gl" style={{ top: '33.3%', left: 0, right: 0, height: 1 }} />
                  <div className="gl" style={{ top: '66.6%', left: 0, right: 0, height: 1 }} />
                </div>
              )}
              {live && <CropOverlay fx={fx} setFx={setFx} canvasRef={canvasRef} tick={canvasTick} onTap={focusAt} />}
            </div>
            {live && (
              <>
                <div className="video-overlay-tl">
                  <span className="chip">{pipeline.stats.width}×{pipeline.stats.height}</span>
                  <span className="chip">{stats.fps} fps</span>
                  {latencyOverlay && <span className="chip">~{stats.latencyEst} ms</span>}
                  {fx.faceZoom && <span className="chip"><Icon name="face" size={12} />auto-frame</span>}
                  {fx.cropOn && <span className="chip"><Icon name="crop" size={12} />crop {fx.cropZoom.toFixed(1)}×</span>}
                  {(fx.bgMode === 'blur' || fx.blurBg) && <span className="chip"><Icon name="droplet" size={12} />blur</span>}
                  {fx.bgMode === 'image' && <span className="chip"><Icon name="image" size={12} />bg</span>}
                  {info?.codec === 'h264' && <span className="chip">H.264</span>}
                </div>
                {recording && (
                  <div className="video-overlay-tr">
                    <span className="chip rec"><span className="rec-dot" />REC {String(Math.floor(recSeconds / 60)).padStart(2, '0')}:{String(recSeconds % 60).padStart(2, '0')}</span>
                  </div>
                )}
              </>
            )}
            <AnimatePresence>
              {!live && (
                <motion.div className="empty-state" style={{ position: 'absolute' }}
                  initial={{ opacity: 0, scale: 0.96 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.96 }}
                  transition={{ type: 'spring', stiffness: 300, damping: 26 }}>
                  <div className="radar"><Icon name="phone" size={30} /></div>
                  <h2>{status === 'reconnecting' ? 'Reconnecting to your phone' : 'Looking for your phone'}</h2>
                  <p>CamDroid connects automatically over Wi-Fi or USB. Pair once: scan the PC’s QR code with the phone app.</p>
                  <div className="steps">
                    <div><b>1.</b> Install & open CamDroid on your Android phone</div>
                    <div><b>2.</b> Same Wi-Fi network, or plug in USB (USB debugging on)</div>
                    <div><b>3.</b> Phone app → “Scan PC QR code to pair” — then it connects instantly</div>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
            {pipDevice && <PipView device={pipDevice} onClose={() => setPipDevice(null)} onMakeMain={(d) => { setPipDevice(null); connect(d); }} />}
          </div>
        </div>

        <div className="sidebar">
          <div className="tabrail">
            {TABS.map((t) => (
              <button key={t.id} className={tab === t.id ? 'active' : ''} onClick={() => setTab(t.id)}>
                <Icon name={t.icon} size={17} />{t.label}
              </button>
            ))}
          </div>
          <div className="panel">
            <AnimatePresence mode="wait">
              <motion.div key={tab} initial={{ opacity: 0, x: 14 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -14 }}
                transition={{ type: 'spring', stiffness: 380, damping: 32 }}>
                {tab === 'color' && (
                  <ColorPanel adj={adj} setAdj={setAdj} preset={preset} setPreset={setPreset}
                    onUndo={undo} onRedo={redo} canUndo={canUndo} canRedo={canRedo}
                    userPresets={userPresets} onSaveLook={onSaveLook} onApplyLook={onApplyLook} onDeleteLook={onDeleteLook}
                    split={split} setSplit={setSplit} splitPos={splitPos} setSplitPos={setSplitPos}
                    sampleFn={sampleFn} live={live} lutName={lutName} onLoadLut={onLoadLut} onClearLut={onClearLut} />
                )}
                {tab === 'effects' && (
                  <EffectsPanel fx={fx} setFx={setFx} bgName={bgName} onPickBg={onPickBg} gesturesAvailable={gestOk} />
                )}
                {tab === 'camera' && <CameraPanel device={current} info={info} refreshInfo={refreshInfo} onLock={onLockPhone} onCodecSelect={setStreamCodec} />}
                {tab === 'output' && (
                  <OutputPanel vcam={vcam} onVcamToggle={onVcamToggle}
                    recording={recording} recSeconds={recSeconds} onRecordToggle={onRecordToggle} onSnapshot={onSnapshot}
                    alwaysOnTop={alwaysOnTop} setAlwaysOnTop={togglePin} autoStart={autoStart} setAutoStart={onAutoStart}
                    recMode={recMode} setRecMode={setRecMode} hwEncSupported={hwEnc} onExportLogs={onExportLogs} />
                )}
                {tab === 'connect' && (
                  <ConnectPanel devices={devices} current={current} status={status}
                    onConnect={connect} onDisconnect={disconnect}
                    autoConnect={settings?.autoConnect ?? true} setAutoConnect={onAutoConnect}
                    onRefresh={() => window.camdroid.refreshDevices()} adb={adb}
                    onManual={(ip, port) => connect({ id: `manual:${ip}:${port}`, name: ip, host: ip, port, transport: 'wifi' })}
                    onPair={setPairTarget} onPairQr={() => setPairQrOpen(true)}
                    tokens={settings?.deviceTokens || {}} onAddPip={setPipDevice} pipDevice={pipDevice} />
                )}
              </motion.div>
            </AnimatePresence>
          </div>
        </div>
      </div>

      <div className="statusbar">
        <span><b>{stats.fps}</b> fps</span>
        <span><b>{pipeline.stats.width}×{pipeline.stats.height}</b></span>
        <span>decode <b>{stats.decodeMs} ms</b></span>
        <span>latency <b>~{stats.latencyEst} ms</b></span>
        <span>phone <b>{((info?.kbps ?? 0) / 1000).toFixed(1)} Mbit/s</b></span>
        <span>viewers <b>{info?.clients ?? 0}</b></span>
        {vcam.active && <span style={{ color: 'var(--live)' }}>virtual cam {vcam.connected ? '· in use' : '· ready'}</span>}
        <div className="spacer" />
        <button className="linklike" onClick={() => setLatencyOverlay((v) => { patchSettings({ latencyOverlay: !v }); return !v; })}>
          {latencyOverlay ? 'hide' : 'show'} latency overlay
        </button>
        <span>Designed & built by <b>Shishir</b></span>
      </div>

      <input ref={bgInputRef} type="file" accept="image/*" style={{ display: 'none' }} onChange={onBgFile} />
      <Toasts />
      <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} commands={commands} />
      {pairTarget && <PairDialog device={pairTarget} onPaired={onPaired} onClose={() => setPairTarget(null)} />}
      {pairQrOpen && <PairDialog device={null} onPaired={onPaired} onClose={() => setPairQrOpen(false)} />}
      {settings && !settings.onboarded && (
        <Onboarding onDone={() => patchSettings({ onboarded: true }).then(setSettings)}
          onEnableVcam={() => onVcamToggle(true)} vcamActive={vcam.active} connected={live} />
      )}
    </div>
  );
}