import { loadSettings, saveSettings } from '../src/settings-store.js';
import { PACK_DIRECTORIES, loadPetPack, petDialogue } from '../src/pet-pack.js';
import { attachWindowDrag } from '../src/drag-window.js';
import { createPetView } from '../src/pet-view.js';
import { bindVisibility } from '../src/visibility.js';
import { floatingShape } from '../src/floating-shape.js';
import { RING_LOCAL_STATES } from '../src/pet-ring.js';
import { bindActivity } from '../src/activity.js';
import { permissionState } from '../src/host-capabilities.js';
import { createSessionAttention } from '../src/session-attention.js';
import { settleWithin } from '../src/bounded.js';
import { createDial } from './dial.js';
import { icons } from './icons.js';

const permission = 'agent.sessions';
const $ = id => document.getElementById(id);
const api = window.dfscFrontend, host = window.dfscHost;
const stage = $('petStage'), anchor = $('anchor'), pet = $('pet'), bubble = $('bubble');
const feedback = $('feedback'), strip = $('sessions');
const prefs = loadSettings();
const packs = await Promise.all(PACK_DIRECTORIES.map(dir => loadPetPack(`./packs/${dir}/manifest.json`)));
let pack = packs.find(p => p.id === prefs.packId) ?? packs[0];
let status = 'loading', state = 'idle', reportedState, lastShape, disposed = false, opening = false;
let feedbackTimer, touchTimer, terminalTimer, activity;
const attention = createSessionAttention();
const view = createPetView(pet);
const motion = matchMedia('(prefers-reduced-motion: reduce)');
let offsetX = 0, offsetY = 0, scalePercent = prefs.petScale;
let workAreas = [], windowOrigin;
const clamp = (n, min, max) => Math.max(min, Math.min(max, n));

// Drag the pet's virtual origin. Only the transparent window is constrained by the host.
function edgeDrag() {
  return {
    async getWindow() {
      const info = await api.getWindow();
      if (!disposed) {
        workAreas = info?.workAreas ?? [];
        if (Number.isFinite(info?.bounds?.x) && Number.isFinite(info?.bounds?.y)) {
          windowOrigin = info.bounds;
          layout();
        }
      }
      return info;
    },
    moveTo(x, y) {
      const width = stage.clientWidth, height = stage.clientHeight;
      let left = x, top = y, best = Infinity;
      for (const area of workAreas) {
        if (area.width < width || area.height < height) continue;
        const ax = clamp(x, area.x, area.x + area.width - width);
        const ay = clamp(y, area.y, area.y + area.height - height);
        const distance = (ax - x) ** 2 + (ay - y) ** 2;
        if (distance < best) { left = ax; top = ay; best = distance; }
        if (!distance) break;
      }
      // Preserve the host's ability to straddle a shared monitor edge.
      if (best && workAreas.length > 1) {
        const bridgeX = workAreas.some(a => a.y <= y && y + height <= a.y + a.height
          && (x < left ? a.x <= x && a.x + a.width >= left
            : a.x <= left + width && x + width <= a.x + a.width));
        const bridgeY = workAreas.some(a => a.x <= x && x + width <= a.x + a.width
          && (y < top ? a.y <= y && a.y + a.height >= top
            : a.y <= top + height && y + height <= a.y + a.height));
        if (top === y && bridgeX) left = x;
        else if (left === x && bridgeY) top = y;
      }
      const radius = Math.ceil(96 * scalePercent / 100) + 2;
      const dx = clamp(x - left, radius - width / 2, width / 2 - radius);
      const dy = clamp(y - top, radius - height / 2 - 21, height / 2 - 21 - radius);
      api.moveTo(left, top);
      windowOrigin = {x:left, y:top};
      offsetX = dx;
      offsetY = dy;
      layout();
    },
  };
}
const movement = api?.moveTo && api.getWindow ? edgeDrag() : null;
const drag = attachWindowDrag(pet, movement, {
  offset: () => ({ x:offsetX, y:offsetY }),
});
const statusHints = {
  loading: '正在检测 DFSC', unavailable: '当前 DFSC 不支持会话订阅',
  pending: '等待 DFSC 授权，再点取消', stopping: '正在停止跟随',
  denied: '未获授权，可重新订阅或检查权限', busy: 'DFSC 正忙，请稍后重试',
  expired: '连接已断开，请重新订阅',
};
const modeHints = { smart:'智能跟随', current:'跟随当前', pin:'固定当前' };
const fallback = '此版 DFSC 缺少会话列表接口';

function shape() {
  if (disposed || !api?.setInputShape || document.hidden) return;
  const rings = !!dial.page;
  const controls = [strip,feedback].filter(node => !node.hidden).map(node => node.getBoundingClientRect());
  const next = floatingShape({
    state, ring:rings, controls,
    sprint:pack.id === 'duck' && state === 'working' && !motion.matches,
    viewport:{ width:stage.clientWidth,height:stage.clientHeight },
    cx:stage.clientWidth / 2 + (rings ? 0 : offsetX),
    cy:stage.clientHeight / 2 + 21 + (rings ? 0 : offsetY),
    size:rings ? undefined : pet.getBoundingClientRect().width,
    bubble:bubble.hidden ? null : bubble.getBoundingClientRect(),
  });
  const signature = JSON.stringify(next);
  if (signature === lastShape) return;
  lastShape = signature;
  api.setInputShape(next);
}
function notify(text) {
  clearTimeout(feedbackTimer);
  feedback.hidden = !text;
  feedback.textContent = text;
  shape();
  if (text) feedbackTimer = setTimeout(() => notify(''), 3000);
}
function save(patch) {
  try { saveSettings(patch); return true; }
  catch { notify('无法保存，仅本次生效'); return false; }
}
function layout() {
  bubble.hidden = !!dial.page || document.documentElement.hasAttribute('data-dfsc-picker-open')
    || !prefs.bubbles || !bubble.textContent || (state === 'idle' && !pet.classList.contains('touched'));
  strip.hidden = !!dial.page || status !== 'on';
  const radius = Math.ceil(96 * scalePercent / 100);
  const width = stage.clientWidth, height = stage.clientHeight;
  const cx = width / 2, cy = height / 2 + 21;
  offsetX = clamp(offsetX, radius + 2 - cx, width - radius - 2 - cx);
  offsetY = clamp(offsetY, radius + 2 - cy, height - radius - 2 - cy);
  const above = cy + offsetY - radius, below = height - cy - offsetY - radius;
  const lowBubble = above < 51;
  let highStrip = below < 30 || (lowBubble && above >= 30);
  if (windowOrigin) {
    const x = windowOrigin.x + cx + offsetX;
    const y = windowOrigin.y + cy + offsetY;
    const area = workAreas.find(a => x >= a.x && x < a.x + a.width && y >= a.y && y < a.y + a.height);
    if (area) {
      // Keep the usual placement if it can fit the five-row picker.
      const preferredRoom = 187;
      const roomUp = y - radius - area.y - 27;
      const roomDown = area.y + area.height - y - radius - 27;
      if (highStrip && roomUp < preferredRoom && roomDown > roomUp && below >= 30) highStrip = false;
      else if (!highStrip && roomDown < preferredRoom && roomUp > roomDown && above >= 30) highStrip = true;
    }
  }
  const stack = !strip.hidden && lowBubble !== highStrip;
  anchor.style.translate = dial.page ? 'none' : `${offsetX}px ${offsetY}px`;
  strip.style.left = `${cx + offsetX}px`;
  strip.style.top = `${highStrip ? above - 27 : height - below}px`;
  strip.dataset.expandDirection = highStrip ? 'up' : 'down';
  bubble.classList.toggle('below', lowBubble);
  bubble.style.setProperty('--gap', stack ? '35px' : '8px');
  bubble.style.left = `calc(50% - ${offsetX}px + clamp(-18px, ${offsetX}px, 18px))`;
  feedback.style.translate = dial.page ? 'none' : `${-offsetX}px ${-offsetY}px`;
  shape();
}
const dial = createDial({
  stage, scale:prefs.petScale, bubbles:prefs.bubbles, sessions:true, notify,
  onScale(scale, commit) {
    scalePercent = scale;
    anchor.style.setProperty('--factor', scale / 100);
    strip.style.setProperty('--factor', scale / 100);
    return !commit || save({ petScale:scale });
  },
  onPage(page) {
    api?.setContextMenuOpen?.(!!page);
    if (page) pet.classList.remove('touched');
    // Update both visibility and the native mask before the next user gesture.
    feedback.hidden = true;
    layout();
  },
  onAction(id) {
    if (id === 'exit') return api?.close();
    if (id === 'follow') {
      if (status === 'pending') return void activity?.stop();
      if (activity) return void activity.start();
      return;
    }
    if (id === 'stopSessions') return void activity?.stop();
    if (Object.hasOwn(modeHints,id)) {
      if (attention.select(id)) updateAttention(true);
      return;
    }
    if (id === 'swap') {
      pack = packs[(packs.indexOf(pack) + 1) % packs.length];
      save({ packId:pack.id });
    } else if (id === 'motion') {
      prefs.idleAnimations = !prefs.idleAnimations;
      save({ idleAnimations:prefs.idleAnimations });
    } else if (id === 'ringBubbles') {
      prefs.bubbles = !prefs.bubbles;
      save({ bubbles:prefs.bubbles });
    } else return display(RING_LOCAL_STATES[id]);
    paint();
  },
});
$('back').innerHTML = icons.X;
$('sessionsIcon').innerHTML = icons.ChevronDown;
strip.setAttribute('aria-haspopup','dialog');
const syncExpanded = () => strip.setAttribute('aria-expanded',String(document.documentElement.hasAttribute('data-dfsc-picker-open')));
const expanded = new MutationObserver(() => {
  syncExpanded();
  layout();
});
expanded.observe(document.documentElement,{attributes:true,attributeFilter:['data-dfsc-picker-open']});
syncExpanded();
strip.style.setProperty('--factor', prefs.petScale / 100);
$('exit').querySelector('.face span').textContent = '关闭';
$('exit').setAttribute('aria-label','关闭桌宠');
$('exit').disabled = typeof api?.close !== 'function';

let spokenPack, spokenLine, busySince, longWork = false;
function paint() {
  if (disposed || document.hidden) return;
  clearTimeout(touchTimer);
  pet.classList.remove('touched');
  pet.classList.toggle('quiet', !prefs.idleAnimations);
  view.render(pack.id, state);
  dial.sync({ name:pack.name, state, animated:prefs.idleAnimations, bubbles:prefs.bubbles });
  if (spokenPack !== pack) {
    spokenPack = pack;
    spokenLine = petDialogue(pack, state, { long:longWork });
  }
  const line = spokenLine;
  if (!dial.page) pet.setAttribute('aria-label',line ? `摸摸 ${pack.name}，${line}` : `摸摸 ${pack.name}`);
  bubble.textContent = line;
  layout();
}
function display(next) {
  if (disposed) return;
  spokenPack = undefined;
  clearTimeout(terminalTimer);
  state = next;
  if (state === 'success' || state === 'error') terminalTimer = setTimeout(() => display('idle'),4000);
  paint();
}
function badge(id, count) {
  const node = $(id);
  node.hidden = !count;
  node.dataset.count = String(count);
  node.textContent = count > 9 ? '9+' : String(count);
}
function updateAttention(restore = false) {
  const summary = attention.summary();
  const now = performance.now();
  if (summary.running) busySince ??= now;
  longWork = busySince !== undefined && now - busySince >= 3600000;
  if (!summary.running) busySince = undefined;
  const hint = status === 'on' ? summary.lost ? '固定已失效，请重新选择' : modeHints[summary.mode] : statusHints[status] ?? '';
  dial.syncFollow({status, hint, summary});
  badge('sessionsAttention', summary.attention);
  badge('sessionsRunning', summary.running);
  const label = `DFSC 会话列表，待处理 ${summary.attention}，进行中 ${summary.running}`;
  strip.title = typeof host?.showSessions === 'function' ? label : fallback;
  strip.setAttribute('aria-label', label);
  if (status === 'on' && (restore || reportedState !== summary.state)) {
    reportedState = summary.state;
    display(summary.state);
  } else layout();
}
function changeStatus(next) {
  if (disposed) return;
  status = next;
  if (status !== 'on') {
    attention.reset();
    if (reportedState !== undefined) display('idle');
    reportedState = undefined;
  }
  updateAttention();
  if (Object.hasOwn(statusHints,status) && status !== 'loading') notify(statusHints[status]);
  else notify('');
}
async function setup() {
  const declared = await permissionState(host,permission);
  if (disposed || activity) return;
  if (!['granted','ungranted','denied'].includes(declared)) return changeStatus('unavailable');
  activity = bindActivity(host, undefined, changeStatus, {
    permission,
    onSnapshot(snapshot) {
      attention.update(snapshot);
      updateAttention();
    },
  });
  if (declared === 'denied' && activity.status === 'off') changeStatus('denied');
}

strip.addEventListener('click', async event => {
  if (disposed || status !== 'on' || strip.hidden || !event.isTrusted || opening) return;
  if (typeof host?.showSessions !== 'function') return notify(fallback);
  opening = true;
  // settleWithin calls this synchronously, before the first await consumes the gesture.
  const reply = await settleWithin(() => window.dfscHost.showSessions(),5000);
  opening = false;
  if (disposed || reply?.ok === true && reply.value === true) return;
  const message = reply?.error === 'DENIED' ? '会话列表未获授权'
    : reply?.error === 'STALE_CONTEXT' ? '连接已断开，请重新订阅'
      : reply?.error === 'BUSY' ? 'DFSC 正忙，请稍后重试' : '暂时无法打开会话列表';
  notify(message);
});
pet.addEventListener('click', event => {
  if (dial.page || state !== 'idle' || (event.detail && drag.moved)) return;
  clearTimeout(touchTimer);
  bubble.textContent = petDialogue(pack, 'touch', { long:busySince !== undefined && performance.now()-busySince >= 3600000 });
  pet.classList.add('touched');
  layout();
  touchTimer = setTimeout(paint,1300);
});
anchor.hidden = false;
updateAttention();
const visibility = bindVisibility(document.body, () => false, paint);
const observer = new ResizeObserver(shape);
motion.addEventListener('change', shape);
for (const node of [stage, pet, bubble, feedback]) observer.observe(node);
window.addEventListener('pagehide', () => {
  disposed = true;
  void activity?.dispose();
  attention.reset();
  visibility.dispose();
  observer.disconnect();
  motion.removeEventListener('change', shape);
  expanded.disconnect();
  view.dispose();
  drag.dispose();
  clearTimeout(feedbackTimer);
  clearTimeout(touchTimer);
  clearTimeout(terminalTimer);
}, {once:true});
void setup();
