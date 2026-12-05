// Phone microphone client: streams WAV/PCM from /audio, plays it (monitor) and
// exposes a MediaStream track so recordings can include the phone mic.
import { withToken } from './mjpeg.js';

let ctx = null;
let monitorGain = null;
let destNode = null;
let processor = null;
let running = false;
let abortCtrl = null;

function ensureCtx() {
  if (!ctx) {
    ctx = new AudioContext({ sampleRate: 16000 });
    monitorGain = ctx.createGain();
    monitorGain.gain.value = 0; // muted by default; monitor toggle raises it
    destNode = ctx.createMediaStreamDestination();
    monitorGain.connect(ctx.destination);
    monitorGain.connect(destNode);
  }
  if (ctx.state === 'suspended') ctx.resume();
  return ctx;
}

// Queue of Int16Array chunks; the processor drains it at the audio clock rate.
const queue = [];
let queuedSamples = 0;
function enqueue(int16) {
  queue.push(int16);
  queuedSamples += int16.length;
  // Cap at ~2s to bound latency.
  while (queuedSamples > 32000 && queue.length > 1) {
    queuedSamples -= queue.shift().length;
  }
}

function pull(out) {
  let filled = 0;
  while (filled < out.length && queue.length) {
    const chunk = queue[0];
    const take = Math.min(chunk.length, out.length - filled);
    for (let i = 0; i < take; i++) out[filled + i] = chunk[i] / 32768;
    filled += take;
    queuedSamples -= take;
    if (take === chunk.length) queue.shift();
    else queue[0] = chunk.subarray(take);
  }
  // silence when underrun
  for (let i = filled; i < out.length; i++) out[i] = 0;
}

/** The audio MediaStream track (for mixing into recordings). */
export function audioTrack() {
  ensureCtx();
  return destNode.stream.getAudioTracks()[0] || null;
}

export function setMonitor(on) {
  ensureCtx();
  monitorGain.gain.setTargetAtTime(on ? 1 : 0, ctx.currentTime, 0.05);
}

export function audioActive() { return running; }

/**
 * Start streaming phone audio. hooks: onState('live'|'stopped'|'error').
 * Returns a stop function.
 */
export async function startAudio(host, port, hooks = {}) {
  await stopAudio();
  ensureCtx();
  running = true;
  abortCtrl = new AbortController();
  const url = withToken(`http://${host}:${port}/audio`, host, port);

  // ScriptProcessor pulls from the queue at the audio clock rate.
  processor = ctx.createScriptProcessor(2048, 0, 1);
  processor.onaudioprocess = (e) => pull(e.outputBuffer.getChannelData(0));
  processor.connect(monitorGain);

  (async () => {
    try {
      const resp = await fetch(url, { signal: abortCtrl.signal, cache: 'no-store' });
      if (!resp.ok || !resp.body) throw new Error(`HTTP ${resp.status}`);
      const reader = resp.body.getReader();
      let headerSkipped = 0;
      let leftover = new Uint8Array(0);
      hooks.onState?.('live');
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!running) break;
        let buf = value;
        // Skip the 44-byte WAV header once.
        if (headerSkipped < 44) {
          const need = 44 - headerSkipped;
          if (buf.length <= need) { headerSkipped += buf.length; continue; }
          buf = buf.subarray(need);
          headerSkipped = 44;
        }
        // Align to 16-bit samples.
        if (leftover.length) {
          const merged = new Uint8Array(leftover.length + buf.length);
          merged.set(leftover); merged.set(buf, leftover.length);
          buf = merged; leftover = new Uint8Array(0);
        }
        const usable = buf.length - (buf.length % 2);
        if (usable < buf.length) leftover = buf.slice(usable);
        if (usable > 0) enqueue(new Int16Array(buf.buffer, buf.byteOffset, usable / 2));
      }
    } catch (e) {
      if (running) hooks.onState?.('error', e.message);
    } finally {
      if (running) hooks.onState?.('stopped');
    }
  })();

  return stopAudio;
}

export async function stopAudio() {
  running = false;
  try { abortCtrl?.abort(); } catch {}
  abortCtrl = null;
  if (processor) { try { processor.disconnect(); } catch {} processor = null; }
  queue.length = 0;
  queuedSamples = 0;
}