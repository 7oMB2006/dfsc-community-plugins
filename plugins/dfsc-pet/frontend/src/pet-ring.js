import { RING_SIZE } from './floating-shape.js';
import { normalizePetScale, saveSettings } from './settings-store.js';

export const RING_LOCAL_STATES = { localIdle:'idle', localSleep:'sleep', localTouch:'touch' };

const paths = {
  swap: 'M4 8h15l-4-4m5 12H5l4 4M19 8l-4 4M5 16l4-4',
  pause: 'M8 5v14M16 5v14', play: 'm8 5 11 7-11 7Z',
  idle: 'M3 11 12 4l9 7M6 10v10h12V10M10 20v-6h4v6',
  sleep: 'M20 14A8.5 8.5 0 0 1 10 4a8.5 8.5 0 1 0 10 10ZM16 3h5l-5 5h5',
  touch: 'M12 20S3 14.8 3 8.8C3 4 9 3 12 7c3-4 9-3 9 1.8C21 14.8 12 20 12 20Z',
  resize: 'M4 9V4h5m6 0h5v5m0 6v5h-5m-6 0H4v-5M9 9h6v6H9Z',
  follow: 'M3 12h4l3-7 4 14 3-7h4', exit: 'M12 3v8m-5-6a8 8 0 1 0 10 0',
  larger: 'M5 12h14M12 5v14', smaller: 'M5 12h14', reset: 'M4 10a8 8 0 1 1 2 8M4 4v6h6',
  return: 'm10 5-7 7 7 7M3 12h18',
};

function icon(name) {
  return `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${paths[name]}"/></svg>`;
}

function action(id, label, glyph, angle, role = 'menuitem') {
  const button = document.createElement('button');
  button.type = 'button';
  button.id = id;
  button.className = 'ring-action';
  button.tabIndex = -1;
  button.dataset.action = id;
  const radians = angle * Math.PI / 180;
  button.style.left = `calc(50% + ${Math.sin(radians) * 75}px)`;
  button.style.top = `calc(50% - ${Math.cos(radians) * 75}px)`;
  button.style.setProperty('--turn', `${angle}deg`);
  button.setAttribute('role', role);
  button.setAttribute('aria-label', label);
  button.innerHTML = `${icon(glyph)}<span class="ring-face">${label}</span>`;
  return button;
}

export function createPetRing({ stage, onAction, onLayout, closeLabel = '关闭', scale: initialScale = 100 }) {
  const pet = stage.querySelector('#pet');
  const controls = stage.querySelector('#controls');
  const wheel = stage.querySelector('#wheel');
  const main = stage.querySelector('#ringActions');
  const sizes = stage.querySelector('#sizeActions');
  const title = stage.querySelector('#ringTitle');
  const detail = stage.querySelector('#ringDetail');
  const hint = stage.querySelector('#ringHint');
  const slider = stage.querySelector('#scaleRange');
  const back = stage.querySelector('#back');
  const exit = action('exit', closeLabel, 'exit', 180);
  const motion = action('motion', '动效', 'pause', 45, 'menuitemcheckbox');
  const follow = action('follow', '订阅', 'follow', 270, 'menuitemcheckbox');
  const resize = action('resize', '大小', 'resize', 225);
  resize.setAttribute('aria-haspopup', 'menu');
  const locals = Object.entries(RING_LOCAL_STATES).map(([id, state], i) =>
    action(id, ['待机', '打盹', '摸摸'][i], state, [315, 90, 135][i], 'menuitemradio'));
  main.replaceChildren(action('swap', '角色', 'swap', 0), motion, locals[1], locals[2], exit, resize, follow, locals[0]);
  const smaller = action('smaller', '缩小', 'smaller', 180);
  const larger = action('larger', '放大', 'larger', 0);
  const reset = action('resetSize', '还原', 'reset', 90);
  sizes.replaceChildren(larger, reset, smaller, action('mainMenu', '返回', 'return', 270));
  wheel.append(back);

  const listeners = [];
  let page = 'main', model = {}, disposed = false;
  let scale = normalizePetScale(initialScale), savedScale = scale, saveFailed = false;
  stage.style.setProperty('--pet-scale', String(scale / 100));
  function listen(target, type, handler) {
    target.addEventListener(type, handler);
    listeners.push(() => target.removeEventListener(type, handler));
  }
  const available = () => [...wheel.querySelectorAll('button:not(:disabled)')].filter(button => !button.closest('[hidden]'));
  function focusItem(button) {
    for (const item of wheel.querySelectorAll('button')) item.tabIndex = item === button ? 0 : -1;
    (button ?? wheel).focus({ preventScroll: true });
  }

  // The face is a real button, and the rest of its sector shares the same target.
  function sectorAt(event) {
    if (event.target.closest('button')) return event.target.closest('button');
    const box = wheel.getBoundingClientRect();
    const dx = (event.clientX - box.left) / box.width - .5;
    const dy = (event.clientY - box.top) / box.height - .5;
    const distance = Math.hypot(dx, dy) * RING_SIZE;
    if (distance < 38 || distance > RING_SIZE / 2) return null;
    const group = page === 'main' ? main : sizes;
    const index = Math.round(Math.atan2(dx, -dy) * group.children.length / (2 * Math.PI));
    return group.children[(index + group.children.length) % group.children.length];
  }

  function highlight(button) {
    for (const item of wheel.querySelectorAll('.pointed')) item.classList.remove('pointed');
    const sector = button?.classList.contains('ring-action') ? button : null;
    wheel.classList.toggle('has-target', !!sector && !sector.disabled);
    if (!sector || sector.disabled) return;
    sector.classList.add('pointed');
    wheel.style.setProperty('--angle', sector.style.getPropertyValue('--turn'));
    wheel.style.setProperty('--lit-color', sector === exit ? '#ffac9b' : 'var(--accent)');
  }
  function fitCenter() {
    if (controls.hidden) return;
    const pixels = page === 'size' ? scale * .6 : 72;
    pet.style.setProperty('--ring-pet-scale', String(Math.min(1, pixels / (pet.offsetWidth || 192))));
  }
  function syncSize() {
    slider.value = String(scale);
    slider.setAttribute('aria-valuetext', `${scale}%`);
    smaller.disabled = scale <= 60;
    larger.disabled = scale >= 120;
    if (page === 'size') title.textContent = `${model.name ?? '桌宠'} · ${scale}%`;
    fitCenter();
  }
  function commitSize() {
    if (savedScale === scale) { saveFailed = false; return; }
    try {
      saveSettings({ petScale: scale });
      savedScale = scale;
      saveFailed = false;
    } catch { saveFailed = true; }
  }
  function changeSize(value, commit = true) {
    const next = normalizePetScale(value);
    if (next !== scale) {
      scale = next;
      stage.style.setProperty('--pet-scale', String(scale / 100));
      syncSize();
      onLayout?.();
    }
    if (commit) commitSize();
    if (page === 'size' && commit) sync();
    const active = document.activeElement;
    if ((active === larger && larger.disabled) || (active === smaller && smaller.disabled)) focusItem(slider);
  }
  function sync(info = {}) {
    model = { ...model, ...info };
    if (controls.hidden || disposed) return;
    const { name = '桌宠', state = 'idle', animated = true, local = true, follow: status = 'unavailable', connected } = model;
    motion.setAttribute('aria-checked', String(animated));
    motion.setAttribute('aria-label', animated ? '暂停待机动画' : '恢复待机动画');
    motion.querySelector('span').textContent = animated ? '暂停' : '播放';
    motion.querySelector('path').setAttribute('d', paths[animated ? 'pause' : 'play']);
    for (const button of locals) button.setAttribute('aria-checked', String(local && button.dataset.action.toLowerCase() === `local${state}`));
    const statusText = {
      unavailable: model.canRetry ? 'DFSC 暂不可用，请重试' : '此入口未开放订阅',
      off: 'DFSC · 未订阅', pending: '等待 DFSC 授权…', stopping: '正在断开…',
      denied: 'DFSC · 授权被拒绝', busy: 'DFSC 正忙，请重试', expired: 'DFSC · 连接已断开',
      on: connected === false ? 'DFSC · 等待选择会话' : 'DFSC · 跟随当前会话',
    };
    follow.setAttribute('aria-checked', String(status === 'on'));
    follow.setAttribute('aria-busy', String(status === 'pending' || status === 'stopping'));
    const waiting = status === 'pending' || status === 'stopping';
    const canFollow = ['off', 'on', 'denied', 'expired', 'busy'].includes(status)
      || (status === 'unavailable' && model.canRetry);
    follow.setAttribute('aria-disabled', String(waiting || !canFollow));
    follow.setAttribute('aria-label', status === 'on' ? '停止跟随当前会话' : '跟随 DFSC 当前会话');
    follow.querySelector('span').textContent = status === 'on' ? '跟随中' : '订阅';
    title.textContent = `${name} · ${page === 'size' ? `${scale}%` : (pet.dataset.stateLabel || '待机')}`;
    const noDetails = status === 'unavailable' && !model.followHint && !model.canRetry;
    detail.textContent = page === 'size' || noDetails ? '' : statusText[status];
    const sizeHint = saveFailed ? '无法保存，仅本次有效' : 'Esc 返回 · 右键收起';
    const followHint = model.followHint ?? '会话跟随需 Preview 7 浮窗版';
    hint.textContent = page === 'size' ? sizeHint : status === 'unavailable' ? followHint : '右键或 Esc 收起';
  }

  function close(restore = true) {
    if (controls.hidden) return;
    commitSize();
    controls.hidden = true;
    stage.classList.remove('ring-open');
    pet.setAttribute('aria-expanded', 'false');
    resize.setAttribute('aria-expanded', 'false');
    page = 'main';
    onLayout?.();
    if (restore) pet.focus({ preventScroll: true });
  }

  function show(next) {
    if (disposed) return;
    const returning = page === 'size' && next === 'main';
    if (returning) commitSize();
    page = next;
    const sizing = page === 'size';
    wheel.dataset.page = page;
    highlight(null);
    controls.hidden = false;
    stage.classList.add('ring-open');
    pet.setAttribute('aria-expanded', 'true');
    main.hidden = sizing;
    sizes.hidden = !sizing;
    slider.toggleAttribute('hidden', !sizing);
    resize.setAttribute('aria-expanded', String(sizing));
    syncSize();
    sync();
    onLayout?.();
    focusItem(sizing ? (larger.disabled ? slider : larger) : returning ? resize : locals.find(button => button.getAttribute('aria-checked') === 'true') ?? main.firstElementChild);
  }

  function activate(button) {
    if (!button || button.disabled || button.closest('[hidden]')) return;
    const id = button === back ? 'back' : button.dataset.action;
    if (id === 'resize') return show('size');
    if (id === 'mainMenu') return show('main');
    if (id === 'back') return close();
    if (id === 'resetSize') return changeSize(100);
    if (id === 'larger' || id === 'smaller') return changeSize(scale + (id === 'larger' ? 10 : -10));
    if (id === 'follow' && button.getAttribute('aria-disabled') === 'true') {
      if (!model.followHint) hint.textContent = detail.textContent;
      return;
    }
    if (id !== 'follow' && id !== 'motion') close();
    onAction(id);
  }

  listen(pet, 'click', event => {
    if (controls.hidden) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (page === 'size') show('main');
    else close();
  }, true);
  function toggle(event) {
    event.preventDefault();
    if (controls.hidden) show('main');
    else close();
  }
  listen(pet, 'contextmenu', toggle);
  listen(controls, 'contextmenu', toggle);
  listen(slider, 'input', () => changeSize(Number(slider.value), false));
  listen(slider, 'change', () => changeSize(Number(slider.value)));
  listen(wheel, 'pointermove', event => highlight(sectorAt(event)));
  listen(wheel, 'pointerleave', () => highlight(null));
  listen(wheel, 'focusin', event => { if (event.target.matches(':focus-visible')) highlight(event.target); });
  listen(wheel, 'focusout', () => highlight(null));
  listen(wheel, 'click', event => activate(sectorAt(event)));
  listen(stage, 'keydown', event => {
    if (event.key === 'ContextMenu' || event.key === 'F10') return toggle(event);
    if (controls.hidden) return;
    if (event.key === 'Tab') return close();
    if (event.key === 'Escape') {
      event.preventDefault();
      if (page === 'size') show('main');
      else close();
      return;
    }
    if (page === 'size' && ((event.key === 'ArrowUp' && event.target === larger)
        || (event.key === 'ArrowDown' && event.target === smaller))) {
      event.preventDefault();
      return focusItem(slider);
    }
    if (event.target.matches('input')) return;
    const items = available();
    const index = items.indexOf(event.target);
    if (index < 0 || !items.length) return;
    const forward = event.key === 'ArrowRight' || event.key === 'ArrowDown';
    const backward = event.key === 'ArrowLeft' || event.key === 'ArrowUp';
    if (forward || backward) focusItem(items[(index + (forward ? 1 : -1) + items.length) % items.length]);
    else if (event.key === 'Home') focusItem(items[0]);
    else if (event.key === 'End') focusItem(items.at(-1));
    else return;
    event.preventDefault();
  });
  listen(document, 'pointerdown', event => {
    if (!controls.hidden && !stage.contains(event.target)) close(false);
  });
  listen(stage, 'pointerleave', event => {
    if (!stage.contains(event.relatedTarget)) close(false);
  });
  listen(stage, 'focusout', event => {
    if (event.relatedTarget && !stage.contains(event.relatedTarget)) close(false);
  });
  listen(document.defaultView, 'blur', () => close(false));
  listen(document, 'visibilitychange', () => { if (document.hidden) close(false); });
  const observer = document.defaultView.ResizeObserver ? new ResizeObserver(fitCenter) : null;
  observer?.observe(pet);
  pet.setAttribute('aria-keyshortcuts', 'F10 Shift+F10');

  return {
    sync, close,
    get open() { return !controls.hidden; },
    dispose() {
      commitSize();
      disposed = true;
      observer?.disconnect();
      for (const off of listeners) off();
      controls.hidden = true;
      stage.classList.remove('ring-open');
      pet.setAttribute('aria-expanded', 'false');
      pet.removeAttribute('aria-keyshortcuts');
    },
  };
}
