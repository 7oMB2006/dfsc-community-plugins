import { settleWithin } from './bounded.js';

// Keep high-rate pointer input off the IPC bridge and flush the last position.
export function attachWindowDrag(pet, api, {
  raf = globalThis.requestAnimationFrame,
  caf = globalThis.cancelAnimationFrame,
  getWindowTimeoutMs = 5000,
  offset,
} = {}) {
  let drag = null;
  let released = null;
  let prepared = null;
  let pendingBounds = null;
  let moved = false;
  let frame = 0;
  let disposed = false;

  const hidden = () => disposed || globalThis.document?.hidden || pet.closest?.('[hidden]');

  // Screen coordinates can invalidate a cached origin, but only getWindow supplies it.
  function originChanged() {
    const { screenX, screenY } = globalThis;
    return prepared && Number.isFinite(screenX) && Number.isFinite(screenY)
      && (Math.round(screenX) !== Math.round(prepared.x) || Math.round(screenY) !== Math.round(prepared.y));
  }

  // Share a single lookup across prefetch, hover and a press. Never poll the host.
  function readBounds() {
    if (pendingBounds) return pendingBounds;
    if (hidden() || typeof api?.getWindow !== 'function' || typeof api.moveTo !== 'function') return null;
    const request = settleWithin(() => api.getWindow(), getWindowTimeoutMs).then(info => {
      if (pendingBounds !== request) return null;
      pendingBounds = null;
      const bounds = info?.bounds;
      if (!Number.isFinite(bounds?.x) || !Number.isFinite(bounds?.y)) return null;
      prepared = { x: bounds.x, y: bounds.y };
      return prepared;
    });
    pendingBounds = request;
    return request;
  }

  function move(current) {
    if (!current.moved || !current.bounds || hidden()) return;
    const x = Math.round(current.bounds.x + current.dx + (current.offset?.x ?? 0));
    const y = Math.round(current.bounds.y + current.dy + (current.offset?.y ?? 0));
    if (x === current.sentX && y === current.sentY) return;
    api.moveTo(x, y);
    current.sentX = x;
    current.sentY = y;
    prepared = null;
  }

  function schedule() {
    if (frame || !drag?.moved || !drag.bounds || hidden()) return;
    const current = drag;
    frame = raf(() => {
      if (drag !== current) return;
      frame = 0;
      move(current);
    });
  }

  function finish(event, commit = true) {
    const current = drag ?? (commit ? null : released);
    if (!current || (event?.pointerId !== undefined && event.pointerId !== current.id)) return;
    if (drag) {
      if (frame) caf(frame);
      frame = 0;
      drag = null;
      pet.classList.remove('dragging');
    }
    if (!commit) {
      released = null;
      return;
    }
    if (!current.moved) return;
    if (current.bounds) move(current);
    else if (current.waiting) released = current;
  }

  function reset() {
    if (frame) caf(frame);
    frame = 0;
    drag = released = prepared = pendingBounds = null;
    pet.classList.remove('dragging');
  }

  function visibilityChanged() {
    reset();
    void readBounds();
  }

  function dispose() {
    disposed = true;
    reset();
    globalThis.document?.removeEventListener?.('visibilitychange', visibilityChanged);
    pet.onpointerenter = null;
    pet.onpointerdown = pet.onpointermove = pet.onpointerup = null;
    pet.onpointercancel = pet.onlostpointercapture = null;
  }

  pet.onpointerenter = () => {
    if (drag || released || pendingBounds || hidden()) return;
    if (prepared && !originChanged()) return;
    prepared = null;
    void readBounds();
  };
  pet.onpointerdown = event => {
    if (!api?.moveTo || event.button !== 0 || drag || hidden()) return;
    if (pet.getAttribute?.('aria-expanded') === 'true') return;
    // A newer gesture owns the pointer; an older pending release must not move it back.
    released = null;
    moved = false;
    const current = { id:event.pointerId, x:event.screenX, y:event.screenY, dx:0, dy:0,
      moved:false, offset:offset?.(), bounds:originChanged() ? null : prepared };
    drag = current;
    pet.setPointerCapture(event.pointerId);
    pet.classList.add('dragging');
    if (current.bounds) return;
    const request = readBounds();
    current.waiting = Boolean(request);
    request?.then(bounds => {
      if (released === current) {
        released = null;
        current.bounds = bounds;
        move(current);
      } else if (drag === current) {
        current.waiting = false;
        if (!bounds) return finish({ pointerId:current.id });
        current.bounds = bounds;
        schedule();
      }
    });
  };
  pet.onpointermove = event => {
    if (drag?.id !== event.pointerId) return;
    drag.dx = event.screenX - drag.x;
    drag.dy = event.screenY - drag.y;
    if (!drag.moved && Math.hypot(drag.dx, drag.dy) > 4) {
      drag.moved = true;
      moved = true;
    }
    schedule();
  };
  pet.onpointerup = finish;
  pet.onpointercancel = event => finish(event, false);
  pet.onlostpointercapture = finish;
  globalThis.document?.addEventListener?.('visibilitychange', visibilityChanged);
  void readBounds();

  return { get moved() { return moved; }, dispose };
}
