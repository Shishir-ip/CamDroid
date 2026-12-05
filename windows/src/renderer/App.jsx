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
import QrScanner from './components/QrScanner.jsx';
import PipView from './components/PipView.jsx';
import UpdateBanner from './components/UpdateBanner.jsx';
import { toast } from './components/toastBus.js';
import { GlPipeline } from './pipeline/gl.js';
import { startStream, fetchInfo, fetchInfoRetry, sendSet, lockPhone, setAuthToken, withToken, fetchPhoneLog } from './pipeline/mjpeg.js';
import { startH264, h264Supported } from './pipeline/h264.js';
import { startAudio, stopAudio, setMonitor, audioTrack } from './pipeline/audio.js';
import { initVision, processFrame, consumeMask, onGesture, gesturesAvailable } from './pipeline/vision.js';
import { loadLutFile } from './pipeline/lut.js';
import { pipeline, DEFAULT_ADJ, DEFAULT_FX, applyPreset, cropRegion } from './store.js';
import { displayToSource } from './pipeline/framing.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const TABS = [
  { id: 'color', label: 'Color', icon: 'sliders' },
  { id: 'effects', label: 'Effects', icon: 'layers' },
  { id: 'camera', label: 'Camera', icon: 'camera' },
  { id: 'output', label: 'Output', icon: 'monitor' },
  { id: 'connect', label: 'Link', icon: 'wifi' }
];
const PHONE_KEYS = ['preset', 'aspect', 'orientation', 'latencyMode', 'fpsTarget', 'quality', 'codec', 'focusMode', 'focusDistance', 'wbMode', 'wbTemp', 'antibanding'];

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
  const [qrScanOpen, setQrScanOpen] = useState(false);
  const [pipDevice, setPipDevice] = useState(null);
  const [userPresets, setUserPresets] = useState([]);
  const [split, setSplit] = useState(false);
  const [splitPos, setSplitPos] = useState(0.5);
  const [lutName, setLutName] = useState('');
  const [bgName, setBgName] = useState('');
  const [audioMonitor, setAudioMonitor] = useState(false);
  const [gestOk, setGestOk] = useState(false);
  const [canUndo, setCanUndo] = useState(false);
  const [canRedo, setCanRedo] = useState(false);
  const [latencyOverlay, setLatencyOverlay] = useState(false);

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
  const audioStopRef = useRef(null);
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

  // ---------------------------------------------------------------- connection
  const connect = useCallback(async (device) => {
    if (connectingRef.current) return;
    connectingRef.current = true;
    setStatus('connecting');
    try {
      const inf = await fetchInfoRetry(device.host, device.port, 3);
      if (inf.app !== 'CamDroid') throw new Error('not CamDroid');
      const key = `${device.host}:${device.port}`;
      const hasToken = !!window.camdroid && (await window.camdroid.getSettings()).deviceTokens?.[key];
      if (inf.pairingRequired && !hasToken && device.transport !== 'usb') {
        setPairTarget(device);
        setStatus('scanning');
        toast.warn('This phone needs pairing — scan its QR or enter the code');
        return;
      }
      setCurrent(device);
      setInfo(inf);
      patchSettings({ lastDevice: device.id, lastHost: device.host, lastPort: device.port });
      // version handshake
      if ((inf.protocol || 1) < 2) toast.warn('Phone app is outdated — update it for pairing, audio and H.264');
      // restore profile
      const s = await window.camdroid.getSettings();
      const prof = s.deviceProfiles?.[device.id];
      if (prof) {
        if (prof.adj) { pipeline.adj = { ...DEFAULT_ADJ, ...prof.adj }; setAdjState({ ...pipeline.adj }); }
        if (prof.fx) { pipeline.fx = { ...DEFAULT_FX, ...prof.fx }; setFxState({ ...pipeline.fx }); }
        if (prof.preset) setPresetState(prof.preset);
        if (prof.phone) {
          const p = prof.phone;
          const obj = {};
          if (p.preset) obj.preset = p.preset;
          if (p.aspect) obj.aspect = p.aspect;
          if (p.orientation) obj.orientation = p.orientation;
          if (p.latencyMode) obj.mode = p.latencyMode;
          if (p.fpsTarget) obj.fps = p.fpsTarget;
          if (p.quality) obj.quality = p.quality;
          if (Object.keys(obj).length) sendSet(device.host, device.port, obj);
        }
      }
    } catch {
      toast.error('Could not reach that device — run Diagnostics in the Link tab');
      setStatus('scanning');
    } finally {
      connectingRef.current = false;
    }
  }, []);

  const disconnect = useCallback(() => {
    setCurrent(null); setInfo(null); setStatus('scanning');
    stopAudio(); audioStopRef.current = null;
  }, []);

  const onPaired = useCallback(({ host, port, token, name }) => {
    const key = `${host}:${port}`;
    window.camdroid.getSettings().then((s) => {
      patchSettings({ deviceTokens: { ...(s.deviceTokens || {}), [key]: token } });
    });
    setPairTarget(null);
    const dev = devices.find((d) => d.host === host && d.port === port)
      || { id: `wifi:${host}:${port}`, name: name || 'CamDroid phone', host, port, transport: 'wifi' };
    connect(dev);
  }, [devices, connect]);

  const onGlobalQr = useCallback((text) => {
    setQrScanOpen(false);
    try {
      if (!text.startsWith('camdroid://pair')) { toast.error('Not a CamDroid pairing QR'); return; }
      const u = new URL(text);
      const host = u.searchParams.get('ip');
      const port = parseInt(u.searchParams.get('port') || '8765');
      const token = u.searchParams.get('token');
      const name = u.searchParams.get('name') || 'CamDroid phone';
      if (!host || !token) { toast.error('Invalid pairing QR'); return; }
      setAuthToken(host, port, token);
      const key = `${host}:${port}`;
      window.camdroid.getSettings().then((s) => patchSettings({ deviceTokens: { ...(s.deviceTokens || {}), [key]: token } }));
      toast.success('Paired with ' + name);
      connect({ id: `wifi:${host}:${port}`, name, host, port, transport: 'wifi' });
    } catch { toast.error('Could not read that QR'); }
  }, [connect]);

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
        const inf = await fetchInfo(host, port, 3000);
        if (inf.app !== 'CamDroid') return;
        if (inf.pairingRequired && !settings.deviceTokens?.[`${host}:${port}`]) return;
        setCurrent((cur) => cur || { id: `wifi:${host}:${port}`, name: inf.model || 'CamDroid phone', host, port, transport: 'wifi' });
        setInfo(inf);
      } catch {}
    })();
  }, [settings]);

  // ---------------------------------------------------------------- frame handling
  const pushVcam = useCallback((bmp) => {
    const gl = glRef.current;
    const canvas = canvasRef.current;
    if (!gl || !canvas) return;
    let sw = bmp.width, sh = bmp.height;
    if (pipeline.fx.cropOn) {
      const r = cropRegion(bmp.width, bmp.height, pipeline.fx);
      sw = Math.round(r.w); sh = Math.round(r.h);
    }
    sw = Math.min(3840, sw); sh = Math.min(2160, sh);
    sw -= sw % 2; sh -= sh % 2;
    if (sw < 64 || sh < 64) return;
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
  const codec = info?.codec || 'mjpeg';
  useEffect(() => {
    if (!current) return;
    const ctrl = new AbortController();
    let cancelled = false;
    let delayMs = 800;
    const useH264 = codec === 'h264' && h264Supported();
    (async () => {
      while (!cancelled) {
        try {
          if (useH264) {
            pipeline.streamRotate = 0;
            await startH264(current.host, current.port, {
              onOpen: () => { setStatus('live'); delayMs = 800; },
              onFrame: (bmp, rot) => { pipeline.streamRotate = rot; handleBitmapRef.current(bmp, performance.now()); },
              onError: (msg) => {
                toast.warn('H.264 failed (' + msg + ') — falling back to MJPEG');
                sendSet(current.host, current.port, { codec: 'mjpeg' });
              }
            }, ctrl.signal);
          } else {
            pipeline.streamRotate = 0;
            await startStream(withToken(`http://${current.host}:${current.port}/stream`, current.host, current.port), {
              onOpen: () => { setStatus('live'); delayMs = 800; },
              onFrame: async (jpeg) => {
                const t0 = performance.now();
                try {
                  const bmp = await createImageBitmap(new Blob([jpeg], { type: 'image/jpeg' }));
                  handleBitmapRef.current(bmp, t0);
                } catch {}
              }
            }, ctrl.signal);
          }
        } catch {}
        if (cancelled) break;
        setStatus('reconnecting');
        await sleep(delayMs);
        delayMs = Math.min(delayMs * 2, 5000);
      }
    })();
    return () => { cancelled = true; ctrl.abort(); };
  }, [current?.id, current?.host, current?.port, codec]);

  useEffect(() => {
    const updated = devices.find((d) => d.id === current?.id);
    if (updated && (updated.host !== current.host || updated.port !== current.port)) setCurrent(updated);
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
      saveProfile(d.id, { phone });
    } catch {}
  }, [saveProfile]);

  useEffect(() => {
    if (!current) return;
    const t = setInterval(refreshInfo, 3000);
    return () => clearInterval(t);
  }, [current?.id, refreshInfo]);

  // audio follows phone audioOn
  useEffect(() => {
    if (!current || !info?.audioOn) {
      if (audioStopRef.current) { stopAudio(); audioStopRef.current = null; }
      return;
    }
    if (audioStopRef.current) return;
    startAudio(current.host, current.port, {
      onState: (st) => { if (st === 'error') toast.warn('Phone audio stream failed'); }
    }).then((stop) => { audioStopRef.current = stop; });
  }, [current?.id, info?.audioOn]);

  useEffect(() => { setMonitor(audioMonitor && !!info?.audioOn); }, [audioMonitor, info?.audioOn]);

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

  // canvas sizing
  useEffect(() => {
    const wrap = wrapRef.current;
    const canvas = canvasRef.current;
    if (!wrap || !canvas) return;
    const apply = () => {
      const srcW = pipeline.stats.width || 1280;
      const srcH = pipeline.stats.height || 720;
      if (pipeline.vcamActive) {
        let sw = srcW, sh = srcH;
        if (pipeline.fx.cropOn) { const r = cropRegion(srcW, srcH, pipeline.fx); sw = Math.round(r.w); sh = Math.round(r.h); }
        sw = Math.min(3840, sw); sh = Math.min(2160, sh);
        canvas.width = sw - (sw % 2); canvas.height = sh - (sh % 2);
      } else {
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const r = wrap.getBoundingClientRect();
        let tw = r.width, th = r.height;
        if (pipeline.fx.cropOn && pipeline.stats.width) {
          const reg = cropRegion(srcW, srcH, pipeline.fx);
          const a = reg.w / reg.h;
          if (r.width / r.height > a) { th = r.height; tw = r.height * a; }
          else { tw = r.width; th = r.width / a; }
        }
        canvas.width = Math.max(320, Math.min(2560, Math.round(tw * dpr)));
        canvas.height = Math.max(180, Math.min(1440, Math.round(th * dpr)));
      }
      setCanvasTick((t) => t + 1);
    };
    apply();
    const ro = new ResizeObserver(apply);
    ro.observe(wrap);
    return () => ro.disconnect();
  }, [vcam.active, fx.cropOn, fx.cropAspect, fx.cropZoom]);

  // ---------------------------------------------------------------- state sync
  const setAdj = (patch) => {
    pipeline.adj = { ...pipeline.adj, ...patch };
    setAdjState({ ...pipeline.adj });
    pushHistory();
    saveProfile(currentRef.current?.id, { adj: pipeline.adj });
  };
  const setFx = (patch) => {
    if (patch.cropOn === true) patch = { ...patch, faceZoom: false };
    if (patch.faceZoom === true) patch = { ...patch, cropOn: false };
    pipeline.fx = { ...pipeline.fx, ...patch };
    setFxState({ ...pipeline.fx });
    pushHistory();
    saveProfile(currentRef.current?.id, { fx: pipeline.fx });
  };
  const setPreset = (name) => {
    if (name === 'Custom') { setPresetState('Custom'); return; }
    const { adj: a, fx: f } = applyPreset(name);
    setAdjState(a); setFxState(f); setPresetState(name);
    pushHistory();
    saveProfile(currentRef.current?.id, { adj: a, fx: f, preset: name });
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
      // mix phone audio if available
      const at = audioTrack();
      if (at && info?.audioOn) stream.addTrack(at);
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
  const onVideoClick = (e) => {
    const d = currentRef.current;
    if (!d || status !== 'live' || pipeline.fx.cropOn) return;
    const canvas = canvasRef.current;
    const sw = pipeline.stats.width, sh = pipeline.stats.height;
    if (!canvas || !sw) return;
    const rect = canvas.getBoundingClientRect();
    const nx = (e.clientX - rect.left) / rect.width;
    const ny = (e.clientY - rect.top) / rect.height;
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
              <canvas ref={canvasRef} onClick={onVideoClick} />
              {fx.grid && live && (
                <div className="grid-overlay">
                  <div className="gl" style={{ left: '33.3%', top: 0, bottom: 0, width: 1 }} />
                  <div className="gl" style={{ left: '66.6%', top: 0, bottom: 0, width: 1 }} />
                  <div className="gl" style={{ top: '33.3%', left: 0, right: 0, height: 1 }} />
                  <div className="gl" style={{ top: '66.6%', left: 0, right: 0, height: 1 }} />
                </div>
              )}
              {live && <CropOverlay fx={fx} setFx={setFx} canvasRef={canvasRef} tick={canvasTick} />}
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
                  <p>CamDroid connects automatically over Wi-Fi or USB. Pair once with the QR code or 6-digit code.</p>
                  <div className="steps">
                    <div><b>1.</b> Install & open CamDroid on your Android phone</div>
                    <div><b>2.</b> Same Wi-Fi network, or plug in USB (USB debugging on)</div>
                    <div><b>3.</b> Pair if asked — then it connects instantly</div>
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
                {tab === 'camera' && <CameraPanel device={current} info={info} refreshInfo={refreshInfo} onLock={onLockPhone} />}
                {tab === 'output' && (
                  <OutputPanel vcam={vcam} onVcamToggle={onVcamToggle}
                    recording={recording} recSeconds={recSeconds} onRecordToggle={onRecordToggle} onSnapshot={onSnapshot}
                    alwaysOnTop={alwaysOnTop} setAlwaysOnTop={togglePin} autoStart={autoStart} setAutoStart={onAutoStart}
                    audioOn={!!info?.audioOn} audioMonitor={audioMonitor} setAudioMonitor={setAudioMonitor}
                    recMode={recMode} setRecMode={setRecMode} hwEncSupported={hwEnc} onExportLogs={onExportLogs} />
                )}
                {tab === 'connect' && (
                  <ConnectPanel devices={devices} current={current} status={status}
                    onConnect={connect} onDisconnect={disconnect}
                    autoConnect={settings?.autoConnect ?? true} setAutoConnect={onAutoConnect}
                    onRefresh={() => window.camdroid.refreshDevices()} adb={adb}
                    onManual={(ip, port) => connect({ id: `manual:${ip}:${port}`, name: ip, host: ip, port, transport: 'wifi' })}
                    onPair={setPairTarget} onScanQr={() => setQrScanOpen(true)}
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
      {qrScanOpen && <QrScanner onResult={onGlobalQr} onClose={() => setQrScanOpen(false)} />}
      {settings && !settings.onboarded && (
        <Onboarding onDone={() => patchSettings({ onboarded: true }).then(setSettings)}
          onEnableVcam={() => onVcamToggle(true)} vcamActive={vcam.active} connected={live} />
      )}
    </div>
  );
}