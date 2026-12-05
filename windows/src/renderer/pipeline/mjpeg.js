// Lowest-latency MJPEG client: parses the multipart stream incrementally and
// emits complete JPEG frames as soon as the EOI marker arrives.

// Pairing tokens per endpoint (host:port). USB/loopback needs none.
const tokens = new Map();
export function setAuthToken(host, port, token) {
  const key = `${host}:${port}`;
  if (token) tokens.set(key, token); else tokens.delete(key);
}
export function getAuthToken(host, port) { return tokens.get(`${host}:${port}`) || null; }
function authHeaders(host, port) {
  const t = getAuthToken(host, port);
  return t ? { 'X-CamDroid-Token': t } : {};
}
export function withToken(url, host, port) {
  const t = getAuthToken(host, port);
  if (!t) return url;
  return url + (url.includes('?') ? '&' : '?') + 'token=' + encodeURIComponent(t);
}

function indexOfPair(buf, b0, b1, from) {
  for (let i = from; i < buf.length - 1; i++) {
    if (buf[i] === b0 && buf[i + 1] === b1) return i;
  }
  return -1;
}

function concat(a, b) {
  if (a.length === 0) return b;
  const out = new Uint8Array(a.length + b.length);
  out.set(a, 0);
  out.set(b, a.length);
  return out;
}

/**
 * startStream(url, { onFrame(jpegBytes), onOpen(), onError(err) }, abortSignal)
 * Resolves when the stream ends; rejects on network error.
 */
export async function startStream(url, hooks, signal) {
  const ctrl = new AbortController();
  const abort = () => ctrl.abort();
  signal?.addEventListener('abort', abort, { once: true });
  if (signal?.aborted) ctrl.abort();
  let watchdog;
  const resetTimeout = () => {
    clearTimeout(watchdog);
    watchdog = setTimeout(abort, 8000);
  };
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
      buf = concat(buf, value);
      let start = indexOfPair(buf, 0xff, 0xd8, 0);
      while (start >= 0) {
        const end = indexOfPair(buf, 0xff, 0xd9, start + 2);
        if (end < 0) {
          if (start > 0) buf = buf.slice(start);
          break;
        }
        const jpeg = buf.slice(start, end + 2);
        buf = buf.slice(end + 2);
        resetTimeout();
        hooks.onOpen?.();
        hooks.onFrame?.(jpeg);
        start = indexOfPair(buf, 0xff, 0xd8, 0);
      }
      // Guard against unbounded growth on corrupt streams.
      if (buf.length > 8 * 1024 * 1024) buf = new Uint8Array(0);
    }
  } finally {
    clearTimeout(watchdog);
    signal?.removeEventListener('abort', abort);
    try { await reader?.cancel(); } catch {}
    try { reader?.releaseLock(); } catch {}
  }
}

export async function fetchInfo(host, port, timeoutMs = 4000) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const resp = await fetch(`http://${host}:${port}/info`, { signal: ctrl.signal, cache: 'no-store' });
    return await resp.json();
  } finally {
    clearTimeout(t);
  }
}

/** fetchInfo with a few retries — Wi-Fi probes are often lost once or twice. */
export async function fetchInfoRetry(host, port, tries = 3) {
  let lastErr;
  for (let i = 0; i < tries; i++) {
    try {
      return await fetchInfo(host, port, 2500 + i * 1500);
    } catch (e) {
      lastErr = e;
      await new Promise((r) => setTimeout(r, 300 * (i + 1)));
    }
  }
  throw lastErr;
}

export async function sendSet(host, port, obj) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 4000);
  try {
    const resp = await fetch(`http://${host}:${port}/set`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders(host, port) },
      body: JSON.stringify(obj),
      signal: ctrl.signal
    });
    if (resp.status === 401) return { ok: false, error: 'pairing required' };
    return await resp.json().catch(() => ({ ok: true }));
  } catch {
    return { ok: false, error: 'unreachable' };
  } finally {
    clearTimeout(t);
  }
}

/** Ask the phone to turn its screen off (camera keeps streaming). */
export async function lockPhone(host, port) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 4000);
  try {
    const resp = await fetch(`http://${host}:${port}/lock`, {
      method: 'POST',
      headers: authHeaders(host, port),
      signal: ctrl.signal
    });
    if (resp.status === 401) return { ok: false, error: 'pairing required' };
    return await resp.json();
  } catch {
    return { ok: false };
  } finally {
    clearTimeout(t);
  }
}

/** Exchange the 6-digit pairing code for a token. */
export async function pairPhone(host, port, code) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 5000);
  try {
    const resp = await fetch(`http://${host}:${port}/pair`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code }),
      signal: ctrl.signal
    });
    const j = await resp.json();
    if (j.ok && j.token) { setAuthToken(host, port, j.token); return { ok: true, token: j.token }; }
    return { ok: false, error: j.error || 'Wrong code' };
  } catch (e) {
    return { ok: false, error: 'Could not reach the phone' };
  } finally {
    clearTimeout(t);
  }
}

/** Fetch the phone's log ring buffer (for the bundled diagnostics export). */
export async function fetchPhoneLog(host, port) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 5000);
  try {
    const resp = await fetch(`http://${host}:${port}/log`, { headers: authHeaders(host, port), signal: ctrl.signal });
    if (!resp.ok) return null;
    return await resp.text();
  } catch {
    return null;
  } finally {
    clearTimeout(t);
  }
}