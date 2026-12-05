// Tiny toast bus — any module can push a toast; <Toasts/> renders the queue.
const listeners = new Set();
let seq = 0;

export function pushToast(message, type = 'info', ttl = 3200) {
  const t = { id: ++seq, message, type };
  listeners.forEach((l) => l({ kind: 'add', toast: t }));
  if (ttl > 0) setTimeout(() => dismissToast(t.id), ttl);
  return t.id;
}

export function dismissToast(id) {
  listeners.forEach((l) => l({ kind: 'remove', id }));
}

export function subscribeToasts(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export const toast = {
  info: (m) => pushToast(m, 'info'),
  success: (m) => pushToast(m, 'success'),
  error: (m) => pushToast(m, 'error', 4500),
  warn: (m) => pushToast(m, 'warn', 4000)
};