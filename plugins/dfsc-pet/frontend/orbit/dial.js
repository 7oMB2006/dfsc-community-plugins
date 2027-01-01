import { icons } from './icons.js';
import { RING_LOCAL_STATES } from '../src/pet-ring.js';
import { normalizePetScale } from '../src/settings-store.js';

// Angles start at twelve o'clock. Preserve the existing wheel's muscle memory.
const commands = [
  ['swap', '角色', 'ArrowLeftRight'], ['motion', '暂停', 'Pause'],
  ['localSleep', '打盹', 'MoonStar'], ['localTouch', '摸摸', 'Heart'],
  ['exit', '隐藏', 'EyeOff'], ['resize', '大小', 'Scan'],
  ['follow', '订阅', 'Radio'], ['localIdle', '待机', 'Coffee'],
];
const sizing = [
  ['larger', '放大', 'Plus'], ['resetSize', '还原', 'RotateCcw'],
  ['smaller', '缩小', 'Minus'], ['mainMenu', '返回', 'ArrowLeft'],
];
const modes = [
  ['smart', '智能跟随', 'Activity'], ['current', '跟随当前', 'Radio'],
  ['pin', '固定当前', 'Pin'], ['stopSessions', '停止', 'Square'],
];
const modeIds = ['smart','current','pin'];
const polar = (degrees, radius) => {
  const a = degrees * Math.PI / 180;
  return [Math.sin(a) * radius, -Math.cos(a) * radius];
};
const point = (a, r) => polar(a, r).map(n => n.toFixed(2)).join(' ');
const arc = (a, b, r) => `M${point(a,r)}A${r} ${r} 0 0 1 ${point(b,r)}`;

function instrument() {
  const lines = [];
  for (let i = 0; i < 160; i++) {
    const a = i * 2.25;
    const long = i % 20 === 0;
    lines.push(`<path class="${long ? 'major' : 'minor'}" d="M${point(a,233)}L${point(a,long ? 246 : i % 5 ? 237 : 240)}"/>`);
  }
  for (let a = 0; a < 360; a += 45) {
    lines.push(`<path class="rim" d="${arc(a-21.7,a+21.7,229)}"/>`);
    lines.push(`<path class="rail" d="${arc(a-19,a+19,119)}"/>`);
    lines.push(`<path class="stud" d="M${point(a+22.5,115)}L${point(a+22.5,124)}"/>`);
  }
  return lines.join('');
}

function outlineAt(angle, half, outer) {
  const outline = [];
  for (const [radius, sign] of [[outer,1],[126,-1]]) {
    const span = half - Math.asin(2.4 / radius) * 180 / Math.PI;
    const corner = 3.8 / radius * 180 / Math.PI;
    outline.push(polar(angle-sign*span, radius-sign*3.8));
    const samples = Math.ceil(2*span);
    for (let i = 0; i <= samples; i++) {
      outline.push(polar(angle + sign * (span-corner) * (2*i/samples-1), radius));
    }
    outline.push(polar(angle+sign*span, radius-sign*3.8));
  }
  return outline;
}

// The hit area covers the lifted edge, but never moves away from the pointer.
function sector(button, angle, half) {
  const outline = outlineAt(angle, half, 227);
  const xs = outline.map(p => p[0]), ys = outline.map(p => p[1]);
  const left = Math.min(...xs), top = Math.min(...ys);
  const width = Math.max(...xs)-left, height = Math.max(...ys)-top;
  const relative = (x, y) => [`${((x-left) * 100/width).toFixed(3)}%`, `${((y-top) * 100/height).toFixed(3)}%`];
  Object.assign(button.style, {
    left: `${50 + left/5}%`, top: `${50 + top/5}%`, width: `${width/5}%`, height: `${height/5}%`,
    clipPath: `polygon(${outline.map(p => relative(...p).join(' ')).join(',')})`,
  });
  const face = outlineAt(angle, half, 220).map(p => relative(...p).join(' '));
  button.style.setProperty('--blade', `polygon(${face.join(',')})`);
  const [x,y] = polar(angle,1);
  button.style.setProperty('--dx', x);
  button.style.setProperty('--dy', y);
  const [cx,cy] = relative(...polar(angle,172));
  Object.assign(button.querySelector('.face').style, { left: cx, top: cy });
  const [mx,my] = relative(...polar(angle,211));
  Object.assign(button.querySelector('.notch').style, { left: mx, top: my, rotate: `${angle}deg` });
}

function renderGroup(group, items) {
  items.forEach(([id, label, icon], index) => {
    const item = document.createElement('button');
    item.type = 'button';
    item.id = id;
    item.className = 'sector';
    item.tabIndex = -1;
    item.role = id in RING_LOCAL_STATES || modeIds.includes(id) ? 'menuitemradio'
      : ['motion','follow'].includes(id) ? 'menuitemcheckbox' : 'menuitem';
    item.setAttribute('aria-label', label);
    item.innerHTML = `<span class="face">${icons[icon]}<span>${label}</span></span><i class="notch"></i>`;
    sector(item, index * 360/items.length, 180/items.length);
    group.append(item);
  });
}

export function createDial({ stage, scale, bubbles, onScale, onAction, onPage, notify, sessions = false }) {
  const get = id => stage.querySelector(`#${id}`);
  const anchor = get('anchor'), pet = get('pet'), wheel = get('wheel'), controls = get('controls');
  const main = get('ringActions'), sizes = get('sizeActions'), slider = get('scaleRange');
  const back = get('back');
  const bubbleToggle = bubbles === undefined ? null : document.createElement('button');
  function syncBubbles(enabled) {
    bubbleToggle.setAttribute('aria-checked',String(enabled));
    bubbleToggle.title = enabled ? '关闭气泡' : '开启气泡';
    bubbleToggle.innerHTML = enabled ? icons.MessageCircle : icons.MessageCircleOff;
  }
  if (bubbleToggle) {
    bubbleToggle.id = 'ringBubbles';
    bubbleToggle.type = 'button';
    bubbleToggle.role = 'menuitemcheckbox';
    bubbleToggle.tabIndex = -1;
    bubbleToggle.hidden = true;
    bubbleToggle.setAttribute('aria-label','显示气泡');
    syncBubbles(bubbles);
    back.before(bubbleToggle);
  }
  wheel.querySelector('.instrument').innerHTML = instrument();
  renderGroup(main, commands);
  renderGroup(sizes, sizing);
  const modeGroup = sessions ? document.createElement('div') : null;
  if (modeGroup) {
    modeGroup.id = 'modeActions';
    modeGroup.setAttribute('role','none');
    modeGroup.hidden = true;
    renderGroup(modeGroup, modes);
    sizes.after(modeGroup);
    get('follow').setAttribute('aria-haspopup','menu');
    get('follow').setAttribute('aria-expanded','false');
  }
  get('resize').setAttribute('aria-haspopup','menu');
  get('follow').setAttribute('aria-disabled','true');
  get('follow').setAttribute('aria-checked','false');
  get('follow').setAttribute('aria-label','订阅，预览未连接 DFSC');
  const offline = '本地预览未连接 DFSC';
  let page = null, name = '', savedScale = scale;
  let followStatus, followHint = '';
  let attention = {};
  let sweep, openedOnPress = false;
  const current = () => page === 'size' ? sizes : page === 'modes' ? modeGroup : main;
  const enabled = () => [...current().children, ...(bubbleToggle && page === 'main' ? [bubbleToggle] : []), back]
    .filter(el => !el.disabled && el.getAttribute('aria-disabled') !== 'true');
  const selected = () => current().querySelector('[aria-checked="true"][role=menuitemradio]') ?? enabled()[0];
  function highlight(item) {
    const target = item || selected();
    const previous = wheel.querySelector('.lit');
    if (previous === target && !target?.disabled) return;
    previous?.classList.remove('lit');
    if (target?.classList.contains('sector') && !target.disabled && target.getAttribute('aria-disabled') !== 'true') target.classList.add('lit');
  }
  function focus(item) {
    for (const button of wheel.querySelectorAll('button')) button.tabIndex = item === button ? 0 : -1;
    item.focus({preventScroll:true});
  }
  function updateTitle() {
    const modeTitle = attention.lost ? '固定已失效' : '跟随方式';
    get('ringTitle').textContent = page === 'size' ? `${scale}%` : page === 'modes' ? modeTitle : name;
    pet.setAttribute('aria-label', !page ? `摸摸${name}` : page !== 'main' ? '返回主轮盘' : `收起${name}的轮盘`);
  }
  function syncFollow({ status, hint, summary }) {
    followStatus = status;
    followHint = hint;
    attention = summary;
    const trigger = get('follow');
    const on = status === 'on', enabled = !['unavailable','stopping','loading'].includes(status);
    const label = on ? '状态跟随' : status === 'pending' ? '取消授权'
      : status === 'stopping' ? '停止中' : '订阅';
    trigger.setAttribute('aria-disabled',String(!enabled));
    trigger.setAttribute('aria-checked',String(on));
    trigger.setAttribute('aria-label', hint ? `${label}，${hint}` : label);
    trigger.classList.toggle('subscribed',on);
    trigger.querySelector('.face span').textContent = label;
    for (const id of modeIds) get(id).setAttribute('aria-checked',String(id === summary.mode));
    get('pin').setAttribute('aria-disabled',String(!summary.canPin));
    if (!on && page === 'modes') show('main',true);
    if (page === 'modes' && document.activeElement === get('pin') && !summary.canPin) focus(get('smart'));
    updateTitle();
  }
  function sync(info) {
    name = info.name;
    if (bubbleToggle) syncBubbles(info.bubbles);
    const motion = get('motion');
    motion.setAttribute('aria-label', info.animated ? '暂停待机动画' : '恢复待机动画');
    motion.setAttribute('aria-checked', String(info.animated));
    motion.querySelector('.face').innerHTML = info.animated ? `${icons.Pause}<span>暂停</span>` : `${icons.Play}<span>播放</span>`;
    for (const [id,value] of Object.entries(RING_LOCAL_STATES)) get(id).setAttribute('aria-checked', String(value === info.state));
    updateTitle();
    if (page && !wheel.matches(':hover')) highlight(null);
  }
  function save() {
    if (scale !== savedScale && onScale(scale, true)) savedScale = scale;
  }
  function resize(value, commit = true) {
    const last = document.activeElement;
    scale = normalizePetScale(value);
    slider.value = String(scale);
    slider.setAttribute('aria-valuetext', `${scale}%`);
    slider.style.setProperty('--fill',`${(scale-60)/.6}%`);
    get('larger').disabled = scale === 120;
    get('smaller').disabled = scale === 60;
    updateTitle();
    onScale(scale, false);
    if (commit) save();
    if (last?.disabled && page === 'size') focus(slider);
    if (wheel.querySelector('.lit:disabled')) highlight(null);
  }
  function show(next, keyboard = false) {
    cancelSweep();
    const returning = next === 'main' && (page === 'size' ? 'resize' : page === 'modes' ? 'follow' : null);
    if (page === 'size') save();
    page = next;
    const sizing = page === 'size';
    stage.classList.toggle('ring-open', !!page);
    pet.setAttribute('aria-expanded', String(!!page));
    controls.hidden = !page;
    wheel.dataset.page = page ?? '';
    main.hidden = sizing || page === 'modes';
    sizes.hidden = !sizing;
    if (bubbleToggle) bubbleToggle.hidden = page !== 'main';
    if (modeGroup) {
      modeGroup.hidden = page !== 'modes';
      get('follow').setAttribute('aria-expanded',String(page === 'modes'));
    }
    get('resize').setAttribute('aria-expanded', String(sizing));
    slider.hidden = !sizing;
    updateTitle();
    onPage(page);
    if (!page) return;
    const initial = returning && get(returning).getAttribute('aria-disabled') !== 'true' ? get(returning)
      : sizing && get('larger').disabled ? slider : selected();
    highlight(initial);
    if (keyboard || initial === slider) focus(initial);
    else {
      for (const button of wheel.querySelectorAll('button')) button.tabIndex = -1;
      initial.tabIndex = 0;
      wheel.focus({preventScroll:true});
    }
  }
  function close(restore = true) {
    if (!page) return;
    show(null);
    if (restore) pet.focus({preventScroll:true});
  }
  function toggle(keyboard) { if (page) close(); else show('main', keyboard); }
  function leave(keyboard) { if (page !== 'main') show('main',keyboard); else close(); }
  function run(id, keyboard) {
    if (id === 'resize') return show('size', keyboard);
    if (id === 'mainMenu') return show('main', keyboard);
    if (id === 'back') return close();
    if (id === 'resetSize') return resize(100);
    if (id === 'larger' || id === 'smaller') return resize(scale + (id === 'larger' ? 10 : -10));
    if (id === 'follow') {
      if (!sessions) return notify(offline);
      if (followStatus === 'on') return show('modes',keyboard);
      if (get(id).getAttribute('aria-disabled') === 'true') return notify(followHint);
      return onAction(id);
    }
    if (page === 'modes') {
      if (get(id).getAttribute('aria-disabled') === 'true') return notify('没有可固定的当前会话');
      show('main',keyboard);
      return onAction(id);
    }
    if (!['motion','swap','ringBubbles'].includes(id)) close();
    onAction(id);
  }
  slider.addEventListener('input', () => resize(Number(slider.value),false));
  slider.addEventListener('change', save);
  wheel.addEventListener('pointerover', e => {
    const button = e.target.closest('button');
    if (e.pointerType === 'touch' || !button) return;
    highlight(button);
    if (button === get('follow')) notify(sessions ? followHint : offline);
    else if (page === 'modes' && button === get('pin') && button.getAttribute('aria-disabled') === 'true') notify('没有可固定的当前会话');
    else notify('');
  });
  wheel.addEventListener('pointerleave', () => highlight(null));
  wheel.addEventListener('focusin', e => {
    if (e.target.matches('button:focus-visible')) highlight(e.target);
  });
  wheel.addEventListener('click', e => {
    const button = e.target.closest('button');
    if (button && !button.disabled) run(button.id, e.detail === 0);
    else if (e.target.closest('.hub')) leave(false);
  });
  // Windows may emit contextmenu after the release, other browsers on press.
  // Consume only the gesture that already opened the wheel.
  function cancelSweep() {
    if (!sweep) return;
    const { id } = sweep;
    sweep = undefined;
    if (stage.hasPointerCapture(id)) stage.releasePointerCapture(id);
  }
  function pointed(e) {
    const button = document.elementFromPoint(e.clientX, e.clientY)?.closest('.sector');
    return button?.parentElement === main ? button : null;
  }
  stage.addEventListener('pointerdown', e => {
    if (sweep || !e.isPrimary) return;
    openedOnPress = false;
    if (e.button !== 2 || e.pointerType !== 'mouse' || page || !pet.contains(e.target)) return;
    e.preventDefault();
    openedOnPress = true;
    show('main');
    sweep = { id:e.pointerId, x:e.clientX, y:e.clientY, moved:false };
    stage.setPointerCapture(e.pointerId);
  });
  stage.addEventListener('pointermove', e => {
    if (!sweep || e.pointerId !== sweep.id) return;
    sweep.moved ||= Math.hypot(e.clientX-sweep.x,e.clientY-sweep.y) > 7;
    if (sweep.moved) highlight(pointed(e));
  });
  stage.addEventListener('pointerup', e => {
    if (!sweep || e.pointerId !== sweep.id) return;
    const { moved } = sweep;
    cancelSweep();
    if (!moved) return;
    const item = pointed(e);
    if (item) run(item.id, false);
    else close();
  });
  stage.addEventListener('lostpointercapture', e => {
    if (e.target === stage && e.pointerId === sweep?.id) cancelSweep();
  });
  window.addEventListener('blur', () => close(false));
  stage.addEventListener('contextmenu', e => {
    if (anchor.hidden && !openedOnPress) return;
    e.preventDefault();
    if (openedOnPress && e.button === 2) return;
    if (!page && !pet.contains(e.target)) return;
    toggle(false);
  });
  pet.addEventListener('click', e => {
    if (!page) return;
    e.stopImmediatePropagation();
    leave(e.detail === 0);
  });
  stage.addEventListener('keydown', e => {
    if (anchor.hidden) return;
    if (e.key === 'F10' || e.key === 'ContextMenu') {
      e.preventDefault();
      if (!e.repeat) toggle(true);
      return;
    }
    if (!page) return;
    if (e.key === 'Escape') { e.preventDefault(); leave(true); return; }
    if (e.key === 'Tab') { close(); return; }
    if (e.target === slider) return;
    const items = enabled();
    const active = e.target === wheel ? wheel.querySelector('.lit') || items[0] : e.target;
    const i = items.indexOf(active);
    if (page === 'size' && ((active.id === 'larger' && e.key === 'ArrowUp') ||
        (active.id === 'smaller' && e.key === 'ArrowDown'))) focus(slider);
    else if (e.key === 'Home') focus(items[0]);
    else if (e.key === 'End') focus(items.at(-1));
    else if (['ArrowRight','ArrowDown'].includes(e.key)) focus(items[(i+1)%items.length]);
    else if (['ArrowLeft','ArrowUp'].includes(e.key)) focus(items[(i-1+items.length)%items.length]);
    else if (e.target === wheel && (e.key === 'Enter' || e.key === ' ')) run(active.id,true);
    else return;
    e.preventDefault();
  });
  stage.addEventListener('pointerdown', e => {
    if (page && e.button === 0 && !wheel.contains(e.target) && !pet.contains(e.target)) close(false);
  });
  window.addEventListener('pagehide', save);
  resize(scale,false);
  return { show, toggle, close, sync, syncFollow, get page() { return page; } };
}
