export function bindVisibility(root, hidden = () => false, onChange = () => {}) {
  const sync = () => {
    root.classList.toggle('is-inactive', Boolean(globalThis.document?.hidden || hidden()));
    onChange();
  };
  const pageHide = () => root.classList.add('is-inactive');
  globalThis.document?.addEventListener('visibilitychange', sync);
  globalThis.addEventListener?.('pagehide', pageHide, {once:true});
  sync();
  return {
    sync,
    dispose() {
      globalThis.document?.removeEventListener('visibilitychange', sync);
      globalThis.removeEventListener?.('pagehide', pageHide);
    },
  };
}
