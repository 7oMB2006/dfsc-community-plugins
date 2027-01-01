import { validHost } from './host-capabilities.js';
import { settleWithin } from './bounded.js';

// Call directly from a click handler. Awaiting before invoke can consume user activation.
export function openFrontend(host, entry, surface, {timeoutMs = 10000} = {}) {
  if (!validHost(host)) return Promise.resolve({ ok:false, error:'UNAVAILABLE' });
  if (!/^[a-zA-Z0-9_-]{1,64}$/u.test(entry) || !['window','floating'].includes(surface))
    return Promise.resolve({ ok:false, error:'INVALID_REQUEST' });
  let id;
  try { id = globalThis.crypto.randomUUID(); }
  catch { return Promise.resolve({ ok:false, error:'UNAVAILABLE' }); }
  return settleWithin(() => host.invoke(id, 'frontend.open', { entry, surface }), timeoutMs);
}
