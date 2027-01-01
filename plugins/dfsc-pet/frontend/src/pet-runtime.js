export const HOST_STATES = ['idle', 'thinking', 'working', 'waiting', 'success', 'error'];
export const LOCAL_STATES = ['sleep', 'touch'];
export const PET_STATES = [...HOST_STATES, ...LOCAL_STATES];

export class PetStateMachine {
  #state = 'idle';
  #listeners = new Set();
  #terminalTimer;
  #terminal;
  #pending;
  #pendingTimer;
  #lastTransitionAt = -Infinity;
  #disposed = false;
  constructor({ minStateMs = 320 } = {}) { this.minStateMs = minStateMs; }
  get state() { return this.#state; }

  #clearPending() {
    if (this.#pendingTimer) clearTimeout(this.#pendingTimer);
    this.#pendingTimer = undefined;
    this.#pending = undefined;
  }
  #clearTerminalTimer() {
    if (this.#terminalTimer) clearTimeout(this.#terminalTimer);
    this.#terminalTimer = undefined;
  }
  #clearTerminal() {
    this.#clearTerminalTimer();
    this.#terminal = undefined;
  }
  #armTerminal() {
    if (this.#terminalTimer || !this.#terminal) return;
    const delay = Math.max(0, this.#terminal.due - performance.now());
    this.#terminalTimer = setTimeout(() => {
      this.#terminalTimer = undefined;
      // A queued newer activity owns the next transition. If that queue is
      // cancelled by a same-state event, #armTerminal rearms this deadline.
      if (this.#pending) return;
      this.#terminal = undefined;
      this.transition('idle', {reason:'terminal-timeout', force:true});
    }, delay);
  }

  transition(next, meta = {}) {
    if (this.#disposed) return false;
    if (!PET_STATES.includes(next)) throw new Error(`Unknown pet state: ${next}`);
    const now = performance.now();
    if (this.#state === next && !meta.force) {
      // The latest intent is the current state, so an older queued state is stale.
      if (this.#pending) {
        this.#clearPending();
        this.#armTerminal();
      }
      return false;
    }
    const terminal = next === 'success' || next === 'error';
    if (!meta.force && !terminal && now - this.#lastTransitionAt < this.minStateMs) {
      this.#clearTerminalTimer();
      this.#pending = {next, meta};
      if (!this.#pendingTimer) {
        const delay = Math.max(0, this.minStateMs - (now - this.#lastTransitionAt));
        this.#pendingTimer = setTimeout(() => {
          this.#pendingTimer = undefined;
          const pending = this.#pending;
          this.#pending = undefined;
          if (pending) this.transition(pending.next, {...pending.meta, force:true});
        }, delay);
      }
      return false;
    }

    this.#clearPending();
    this.#clearTerminal();
    const previous = this.#state;
    this.#state = next;
    this.#lastTransitionAt = now;
    if (terminal && meta.returnToIdleMs) {
      this.#terminal = {due:now + meta.returnToIdleMs};
      this.#armTerminal();
    }
    this.#listeners.forEach(listener => listener({previous, next, meta, at:now}));
    return true;
  }

  subscribe(listener) { this.#listeners.add(listener); return () => this.#listeners.delete(listener); }
  dispose() {
    this.#disposed = true;
    this.#clearPending();
    this.#clearTerminal();
    this.#listeners.clear();
  }
}

export class DfscEventAdapter {
  constructor({ host = window, onEvent = () => {} } = {}) {
    this.host = host; this.onEvent = onEvent; this.running = false;
    this.handle = event => { if (this.running && event.detail?.type) this.onEvent(event.detail); };
  }
  start() { if (this.running) return; this.running = true; this.host.addEventListener('dfsc-agent-event', this.handle); }
  stop() { this.running = false; this.host.removeEventListener('dfsc-agent-event', this.handle); }
}

export class PetRuntime {
  constructor({ host = window } = {}) {
    this.host = host; this.visible = true; this.bubbleVisible = true;
    this.machine = new PetStateMachine();
    this.machine.subscribe(event => this.host.dispatchEvent(new CustomEvent('dfsc-pet-state', { detail: event })));
  }
  show() { this.visible = true; this.host.dispatchEvent(new Event('dfsc-pet-show')); }
  hide() { this.visible = false; this.host.dispatchEvent(new Event('dfsc-pet-hide')); }
  toggle() { this.visible ? this.hide() : this.show(); }
  setState(state, meta = {}) { return this.machine.transition(state, meta); }
  say(message) { this.host.dispatchEvent(new CustomEvent('dfsc-pet-say', { detail: { message } })); }
  setBubbles(enabled) { this.bubbleVisible = Boolean(enabled); }
  dispose() { this.machine.dispose(); }
}
