import { WindowController } from './window-controller.js';

export function attachPet(pet, anchor, stage, reset, notify) {
  const controller = new WindowController();
  let drag, point, touchTimer, moved = false;
  let requested = controller.position ?? { x: 0, y: 0 };
  let roomX, min, max;
  function measure() {
    // Reserve the wheel and its labels so the same anchor works open or closed.
    roomX = Math.max(0, (stage.clientWidth - Math.max(anchor.offsetWidth, 212)) / 2);
    const radius = (anchor.offsetWidth - 14) / 2;
    const center = stage.clientHeight / 2 + 21;
    const bubbleHeight = anchor.querySelector('.bubble').offsetHeight || 39;
    const minY = Math.max(158, radius + 18 + bubbleHeight);
    const maxY = Math.min(stage.clientHeight - 126, stage.clientHeight - radius - 4);
    min = Math.min(0, minY - center);
    max = Math.max(0, maxY - center);
    place(requested);
  }
  function place({x,y}) {
    requested = { x, y };
    point = { x: Math.max(-roomX, Math.min(roomX, x)), y: Math.max(min, Math.min(max, y)) };
    anchor.style.translate = `${point.x}px ${point.y}px`;
  }
  measure();
  const observer = new ResizeObserver(measure);
  observer.observe(stage);
  observer.observe(anchor);
  observer.observe(anchor.querySelector('.bubble'));
  pet.onpointerdown = e => {
    if (e.button !== 0 || drag || pet.getAttribute('aria-expanded') === 'true') return;
    moved = false;
    drag = {id:e.pointerId, origin:point, x:e.clientX, y:e.clientY};
    pet.setPointerCapture(e.pointerId);
  };
  pet.onpointermove = e => {
    if (drag?.id !== e.pointerId) return;
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    moved ||= Math.hypot(dx,dy) > 4;
    if (moved) place({x:drag.origin.x + dx, y:drag.origin.y + dy});
  };
  pet.onlostpointercapture = e => {
    if (drag?.id !== e.pointerId) return;
    drag = null;
    if (moved) controller.setPosition(point);
  };
  pet.onclick = e => {
    if (e.detail && moved) return;
    clearTimeout(touchTimer);
    pet.classList.add('touched');
    touchTimer = setTimeout(() => pet.classList.remove('touched'), 1050);
  };
  reset.onclick = () => {
    place(controller.setPosition({x:0,y:0}));
    notify('位置已复原');
  };
  function dispose() {
    observer.disconnect();
    clearTimeout(touchTimer);
    pet.onpointerdown = pet.onpointermove = pet.onlostpointercapture = pet.onclick = null;
    reset.onclick = null;
  }
  window.addEventListener('pagehide', dispose, {once:true});
  return dispose;
}
