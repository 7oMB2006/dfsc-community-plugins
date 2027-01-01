const POSITION_KEY = 'dfsc-pet:window-position:v1';

export class WindowController {
  constructor({ host = globalThis, storage = globalThis.localStorage } = {}) {
    this.host = host; this.storage = storage; this.mode = 'overlay'; this.visible = true;
    this.position = this.#readPosition();
  }
  capabilities() {
    return {
      overlay: Boolean(this.host?.dispatchEvent),
      desktopWindow: typeof this.host?.dfscWindow?.open === 'function',
      alwaysOnTop: typeof this.host?.dfscWindow?.setAlwaysOnTop === 'function'
    };
  }
  setMode(mode) {
    if (!['overlay', 'desktop'].includes(mode)) throw new Error(`Unknown window mode: ${mode}`);
    if (mode === 'desktop' && !this.capabilities().desktopWindow) {
      this.mode = 'overlay';
      this.host.dispatchEvent?.(new CustomEvent('dfsc-window-degraded', { detail: { requested: mode, active: 'overlay' } }));
      return this.mode;
    }
    this.mode = mode;
    this.host.dispatchEvent?.(new CustomEvent('dfsc-window-mode', { detail: { mode } }));
    return mode;
  }
  show() { this.visible = true; this.host.dispatchEvent?.(new Event('dfsc-window-show')); }
  hide() { this.visible = false; this.host.dispatchEvent?.(new Event('dfsc-window-hide')); }
  toggle() { this.visible ? this.hide() : this.show(); }
  setPosition(position) {
    const next = { x: Math.round(Number(position.x) || 0), y: Math.round(Number(position.y) || 0) };
    this.position = next; this.storage?.setItem(POSITION_KEY, JSON.stringify(next));
    this.host.dispatchEvent?.(new CustomEvent('dfsc-window-position', { detail: next }));
    return next;
  }
  #readPosition() { try { return JSON.parse(this.storage?.getItem(POSITION_KEY) || '{"x":0,"y":0}'); } catch { return { x: 0, y: 0 }; } }
}
