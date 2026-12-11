// H.264 low-latency client: parses the phone's framed Annex-B stream and decodes
// with WebCodecs (hardware-accelerated). Falls back to MJPEG on any failure.
// Frame format: [0xCD][rotation 0..3][uint32 LE length][Annex-B payload].
import { withToken } from './mjpeg.js';

function findNalType(buf) {
  // Scan start codes, return the first VCL NAL type (1=non-IDR, 5=IDR).
  for (let i = 0; i + 4 < buf.length; i++) {
    if (buf[i] === 0 && buf[i + 1] === 0 && (buf[i + 2] === 1 || (buf[i + 2] === 0 && buf[i + 3] === 1))) {
      const off = buf[i + 2] === 1 ? i + 3 : i + 4;
      const t = buf[off] & 0x1f;
      if (t === 1 || t === 5) return t;
    }
  }
  return 0;
}

export function h264Supported() {
  return typeof VideoDecoder !== 'undefined';
}

/**
 * startH264(host, port, { onFrame(bitmap, rotation), onOpen(), onError(msg) }, signal)
 * Resolves when the stream ends. Rejects/throws on fatal decode failure.
 */
export async function startH264(host, port, hooks, signal) {
  if (!h264Supported()) throw new Error('WebCodecs unavailable');
  const ctrl = new AbortController();
  const abort = () => ctrl.abort();
  signal?.addEventListener('abort', abort, { once: true });
  if (signal?.aborted) ctrl.abort();

  let decoder = null;
  let gotKey = false;
  let opened = false;
  // Rotation keyed by chunk timestamp. A plain queue desyncs whenever the
  // decoder drops or reorders a frame, which shows up as rotation flicker.
  const rotByTs = new Map();
  let tsCounter = 0;
  let watchdog;
  const resetTimeout = () => {
    clearTimeout(watchdog);
    watchdog = setTimeout(() => { hooks.onError?.('stalled'); ctrl.abort(); }, 8000);
  };

  const makeDecoder = (hw) => new VideoDecoder({
    output: (frame) => {
      const rot = rotByTs.get(frame.timestamp) ?? 0;
      rotByTs.delete(frame.timestamp);
      createImageBitmap(frame).then((bmp) => {
        hooks.onFrame?.(bmp, rot);
      }).catch(() => {});
      frame.close();
      resetTimeout();
      if (!opened) { opened = true; hooks.onOpen?.(); }
    },
    error: (e) => { hooks.onError?.(e.message); ctrl.abort(); }
  });

  try {
    decoder = makeDecoder(true);
    decoder.configure({ codec: 'avc1.42E01E', optimizeForLatency: true, hardwareAcceleration: 'prefer-hardware' });
  } catch {
    try {
      decoder = makeDecoder(false);
      decoder.configure({ codec: 'avc1.42E01E', optimizeForLatency: true, hardwareAcceleration: 'prefer-software' });
    } catch (e) {
      throw new Error('H.264 decoder init failed: ' + e.message);
    }
  }

  const url = withToken(`http://${host}:${port}/h264`, host, port);
  let reader;
  let buf = new Uint8Array(0);
  resetTimeout();
  try {
    const resp = await fetch(url, { signal: ctrl.signal, cache: 'no-store' });
    if (!resp.ok || !resp.body) throw new Error(`HTTP ${resp.status}`);
    reader = resp.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      // append
      const merged = new Uint8Array(buf.length + value.length);
      merged.set(buf); merged.set(value, buf.length);
      buf = merged;
      // parse frames
      for (;;) {
        if (buf.length < 6) break;
        if (buf[0] !== 0xcd) {
          // resync: find next magic
          const idx = buf.indexOf(0xcd, 1);
          if (idx < 0) { buf = new Uint8Array(0); break; }
          buf = buf.slice(idx);
          continue;
        }
        const rot = buf[1];
        const len = buf[2] | (buf[3] << 8) | (buf[4] << 16) | (buf[5] << 24);
        if (len <= 0 || len > 8 * 1024 * 1024) { buf = buf.slice(1); continue; }
        if (buf.length < 6 + len) break;
        const payload = buf.slice(6, 6 + len);
        buf = buf.slice(6 + len);
        const nal = findNalType(payload);
        if (nal === 5) gotKey = true;
        if (!gotKey) continue; // wait for first IDR
        const ts = ++tsCounter;
        rotByTs.set(ts, rot);
        if (rotByTs.size > 240) rotByTs.delete(rotByTs.keys().next().value);
        try {
          decoder.decode(new EncodedVideoChunk({
            type: nal === 5 ? 'key' : 'delta',
            timestamp: ts,
            data: payload
          }));
        } catch (e) {
          rotByTs.delete(ts);
          hooks.onError?.(e.message);
        }
      }
      if (buf.length > 16 * 1024 * 1024) buf = new Uint8Array(0);
    }
  } finally {
    clearTimeout(watchdog);
    signal?.removeEventListener('abort', abort);
    try { await reader?.cancel(); } catch {}
    try { reader?.releaseLock(); } catch {}
    try { if (decoder && decoder.state !== 'closed') decoder.close(); } catch {}
  }
}