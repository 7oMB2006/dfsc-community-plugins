import {HOST_STATES} from './pet-runtime.js';
import {settleWithin} from './bounded.js';
import {permissionState} from './host-capabilities.js';
import {sessionsSnapshot} from './session-attention.js';

function followSnapshot(value) {
  if (typeof value?.connected !== 'boolean' || !HOST_STATES.includes(value.state)) return undefined;
  return { connected: value.connected, state: value.connected ? value.state : 'idle' };
}

export function bindActivity(host, display = () => {}, changed = () => {}, {
  permission = 'agent.activity',
  requestTimeoutMs = 65000,
  cancelTimeoutMs = 5000,
  contextTimeoutMs = 10000,
  onSnapshot,
} = {}) {
  const follow = permission === 'agent.follow';
  const multi = permission === 'agent.sessions';
  const snapshots = follow || multi;
  const decode = multi ? sessionsSnapshot : followSnapshot;
  let activeId, pendingId, pendingValue, lastValue;
  let shownState = 'idle';
  let status, connected = false;
  let disposed = false;
  let available = snapshots || permission === 'agent.activity';
  let generation = 0;
  let unsubscribe = () => {};

  function notify(next, online = false) {
    if (disposed || status === next && (!snapshots || connected === online)) return;
    status = next;
    connected = online;
    if (snapshots) changed(next, online);
    else changed(next);
  }
  function emit(next, force = false) {
    if (!force && shownState === next) return;
    shownState = next;
    display(next);
  }
  function clearSubscription() {
    activeId = undefined;
    pendingId = undefined;
    pendingValue = undefined;
    lastValue = undefined;
  }
  function publish(value, initial = false) {
    lastValue = value;
    const connectionChanged = snapshots && value.connected !== connected;
    if (initial || connectionChanged) notify('on', snapshots && value.connected);
    if (multi) onSnapshot?.(value);
    else emit(value.state, follow && (initial || connectionChanged));
  }
  function cancelRequest(id) {
    return settleWithin(() => host.cancel(id), cancelTimeoutMs);
  }
  function receive(event) {
    if (disposed) return;
    if (event?.status === 'invalidated' || snapshots && activeId && event?.id === activeId
        && (event.status === 'failed' || event.status === 'cancelled')) {
      if (status === 'expired' || !activeId && !pendingId) return;
      generation++;
      const hadStream = Boolean(activeId);
      clearSubscription();
      emit('idle', follow && hadStream);
      notify('expired');
      return;
    }
    if (snapshots && activeId && event?.status === 'permissions-changed') {
      const revision = generation;
      void permissionState(host, permission, {contextTimeoutMs}).then(state => {
        if (disposed || revision !== generation || !activeId || state === 'granted') return;
        generation++;
        const id = activeId;
        clearSubscription();
        emit('idle', true);
        notify(state === 'denied' ? 'denied' : 'expired');
        void cancelRequest(id);
      });
      return;
    }
    const id = activeId ?? pendingId;
    if (!id || event?.id !== id) return;
    let value;
    if (snapshots) {
      if (event.status !== 'snapshot') return;
      value = decode(event.snapshot);
    } else {
      if (event.status !== 'activity' || !HOST_STATES.includes(event.state)) return;
      value = { state: event.state };
    }
    if (value === undefined) return;
    if (status === 'pending') {
      pendingValue = value;
      return;
    }
    if (status !== 'on') return;
    if (!multi && lastValue?.state === value.state
        && (!follow || value.connected === lastValue.connected)) return;
    publish(value);
  }

  if (!available || host?.version !== 1 || typeof host.subscribe !== 'function'
      || snapshots && typeof host.context !== 'function'
      || typeof host.invoke !== 'function' || typeof host.cancel !== 'function') {
    available = false;
    notify('unavailable');
  } else {
    try {
      const off = host.subscribe(receive);
      if (typeof off !== 'function') throw new Error('invalid subscription');
      unsubscribe = off;
      notify('off');
    } catch { available = false; notify('unavailable'); }
  }

  async function start() {
    if (disposed || !available || status === 'pending' || status === 'stopping' || activeId) return status;
    const generationAtStart = ++generation;
    clearSubscription();
    let request;
    try { request = globalThis.crypto.randomUUID(); }
    catch { notify('unavailable'); return status; }
    pendingId = request;
    notify('pending');
    const reply = await settleWithin(() => host.invoke(request, permission, {}), requestTimeoutMs);
    if (disposed || generation !== generationAtStart) return status;
    const initial = snapshots ? decode(reply?.value?.snapshot) : undefined;
    if (reply?.ok === true && reply.value?.subscribed === true && (!snapshots || initial)) {
      activeId = request;
      pendingId = undefined;
      const value = pendingValue ?? initial;
      pendingValue = undefined;
      if (value) publish(value, true);
      else notify('on');
      return status;
    }
    clearSubscription();
    const malformed = reply?.ok === true && reply.value?.subscribed === true;
    const error = reply?.error;
    emit('idle');
    notify(error === 'DENIED' ? 'denied' : error === 'BUSY' ? 'busy' : multi && error === 'CANCELLED' ? 'off'
      : error === 'STALE_CONTEXT' || error === 'TIMEOUT' || malformed ? 'expired' : 'unavailable');
    if (error === 'TIMEOUT' || malformed) void cancelRequest(request);
    return status;
  }

  async function stop() {
    if (disposed || !available || status === 'stopping') return status;
    const id = activeId ?? pendingId;
    if (!id) {
      clearSubscription();
      emit('idle');
      notify('off');
      return status;
    }
    const generationAtStop = ++generation;
    const hadStream = Boolean(activeId);
    clearSubscription();
    emit('idle', follow && hadStream);
    notify('stopping');
    const reply = await cancelRequest(id);
    if (disposed || generation !== generationAtStop) return status;
    // A timeout, rejection or false value is not proof that the host cancelled.
    notify(reply?.ok && reply.value === true ? 'off' : 'expired');
    return status;
  }

  function toggle() {
    if (disposed || status === 'pending' || status === 'stopping') return Promise.resolve(status);
    return activeId || pendingId ? stop() : start();
  }
  async function reconnect() {
    if (disposed || status === 'pending' || status === 'stopping') return status;
    if (activeId || pendingId) await stop();
    return disposed ? status : start();
  }
  function dispose() {
    if (disposed) return Promise.resolve({ok:true,value:true});
    disposed = true;
    available = false;
    generation++;
    const id = activeId ?? pendingId;
    clearSubscription();
    try { unsubscribe(); } catch { /* Page teardown is best effort. */ }
    return id ? cancelRequest(id) : Promise.resolve({ok:true,value:true});
  }

  return {start, stop, toggle, reconnect, dispose, get status() { return status; }, get active() { return Boolean(activeId); }};
}
