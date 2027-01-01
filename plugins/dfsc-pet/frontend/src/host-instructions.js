import { HOST_STATES } from './pet-runtime.js';
import { settleWithin } from './bounded.js';

// Only consume explicit, host-approved instructions. No outbound calls or turn data.
export async function bindPetInstructions(bridge, {onState, onConnection}, {contextTimeoutMs = 10000} = {}) {
  const noop = () => {};
  if (bridge?.version !== 1 || typeof bridge.subscribe !== 'function' ||
      typeof bridge.context !== 'function') return noop;
  let active = true, ready = false, pending, lastId;
  let unsubscribe = noop;
  function stop() {
    if (!active) return;
    active = false;
    pending = undefined;
    try { unsubscribe(); } catch { /* Page teardown is best effort. */ }
    if (ready) onConnection(false);
  }
  function receive(event) {
    if (!active) return;
    if (event?.status === 'invalidated') return stop();
    if (!['open', 'update'].includes(event?.status) || typeof event.id !== 'string' ||
        !event.id || event.id === lastId || !HOST_STATES.includes(event.fields?.state)) return;
    const {id, fields: {state}} = event;
    if (!ready) { pending = {id, state}; return; }
    lastId = id;
    onState(state);
  }
  try {
    const off = bridge.subscribe(receive);
    if (typeof off !== 'function') { stop(); return noop; }
    unsubscribe = off;
    if (!active) { off(); return noop; }
    const reply = await settleWithin(() => bridge.context(), contextTimeoutMs);
    if (!active) return noop;
    const ctx = reply?.value;
    if (reply?.ok !== true || ctx?.version !== 1 || !Array.isArray(ctx.permissions) ||
        !ctx.permissions.some(p => p?.permission === 'agent.frontend' && p.state !== 'denied')) {
      stop(); return noop;
    }
    ready = true;
    onConnection(true);
    if (pending) {
      lastId = pending.id;
      onState(pending.state);
      pending = undefined;
    } else receive(ctx.instruction);
    return stop;
  } catch {
    stop();
    return noop;
  }
}
