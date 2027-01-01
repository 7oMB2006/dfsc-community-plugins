import {loadSettings, saveSettings} from './src/settings-store.js';
import {PACK_DIRECTORIES, loadPetPack, petDialogue} from './src/pet-pack.js';
import {attachWindowDrag} from './src/drag-window.js';
import {createPetView} from './src/pet-view.js';
import {bindVisibility} from './src/visibility.js';
import {createPetRing, RING_LOCAL_STATES} from './src/pet-ring.js';
import {floatingShape} from './src/floating-shape.js';
import {bindActivity} from './src/activity.js';
import {permissionState} from './src/host-capabilities.js';

const api = window.dfscFrontend;
const $ = id => document.getElementById(id);
const stage = $('petStage'), pet = $('pet'), bubble = $('bubble');
const labels = { idle:'待机', thinking:'思考中', working:'执行中', waiting:'等你确认', success:'已完成', error:'遇到问题', sleep:'打盹', touch:'摸摸' };
const view = createPetView(pet);
let timer, terminal, terminalUntil, activity;
let disposed = false, local = true;
let followStatus = 'unavailable', followConnected = false;
let state = 'idle';
let lastShape;
function layout() {
  bubble.hidden = state === 'idle' || !prefs.bubbles || !bubble.textContent || ring.open;
  shape();
}
function shape() {
  if (!api?.setInputShape || globalThis.document?.hidden || $('anchor')?.hidden) return;
  const next = floatingShape({
    state,
    ring: ring.open,
    viewport: { width: stage.clientWidth, height: stage.clientHeight },
    size: ring.open ? undefined : pet.getBoundingClientRect().width,
    labels: ring.open ? [$('ringTitle').parentElement, $('ringHint')].map(node => node.getBoundingClientRect()) : [],
    bubble: ring.open || bubble.hidden ? null : bubble.getBoundingClientRect()
  });
  const signature = JSON.stringify(next);
  if (signature === lastShape) return;
  lastShape = signature;
  api.setInputShape(next);
}
function enableControls() {
  const observer = new ResizeObserver(shape);
  observer.observe(bubble);
  observer.observe(stage);
  observer.observe(pet);
  observer.observe($('ringTitle').parentElement);
  observer.observe($('ringHint'));
  window.addEventListener('pagehide', () => {
    observer.disconnect();
    clearTimeout(timer);
    clearTimeout(terminal);
  }, {once:true});
  $('exit').disabled = !api;
}
const windowDrag = attachWindowDrag(pet, api);
window.addEventListener('pagehide', () => {
  disposed = true;
  void activity?.dispose();
  ring.dispose();
  view.dispose();
  visibility.dispose();
  windowDrag.dispose();
}, {once:true});
const packs = await Promise.all(PACK_DIRECTORIES.map(dir => loadPetPack(`./packs/${dir}/manifest.json`)));
const prefs = loadSettings();
let pack = packs.find(p => p.id === prefs.packId) ?? packs[0];
const ring = createPetRing({ stage, scale: prefs.petScale, onLayout: layout, onAction(id) {
  if (id === 'exit') return api?.close();
  if (id === 'follow') return activity?.toggle();
  if (id === 'swap') {
    pack = packs[(packs.indexOf(pack) + 1) % packs.length];
    saveSettings({ packId: pack.id });
  } else if (id === 'motion') {
    prefs.idleAnimations = !prefs.idleAnimations;
    saveSettings({ idleAnimations: prefs.idleAnimations });
  } else return display(RING_LOCAL_STATES[id], true);
  paint();
} });
enableControls();
function paint() {
  if (globalThis.document?.hidden) return;
  if (terminalUntil && performance.now() >= terminalUntil) {
    clearTimeout(terminal);
    terminalUntil = 0;
    state = 'idle';
    local = false;
  }
  clearTimeout(timer);
  pet.classList.remove('touched');
  pet.classList.toggle('quiet', !prefs.idleAnimations);
  view.render(pack.id, state);
  pet.dataset.stateLabel = labels[state];
  ring.sync({ name: pack.name, state, animated: prefs.idleAnimations, local, follow: followStatus, connected: followConnected });
  const line = petDialogue(pack, state);
  pet.setAttribute('aria-label',line ? `摸摸 ${pack.name}，${line}` : `摸摸 ${pack.name}`);
  bubble.textContent = line;
  layout();
}
function display(next, preview = false) {
  if (disposed) return;
  clearTimeout(timer);
  clearTimeout(terminal);
  terminalUntil = 0;
  state = next;
  local = preview;
  if (state === 'success' || state === 'error') {
    terminalUntil = performance.now() + 4000;
    terminal = setTimeout(() => display('idle'), 4000);
  }
  paint();
}
paint();
const visibility = bindVisibility(document.body, () => false, () => paint());
async function setupFollow() {
  const host = window.dfscHost;
  const permission = await permissionState(host, 'agent.follow');
  if (disposed) return;
  if (permission === 'denied') {
    ring.sync({ followHint: '请在 DFSC 插件权限中允许跟随' });
  } else if (permission === 'granted' || permission === 'ungranted') {
    ring.sync({ canRetry: true });
    activity = bindActivity(host, display, (status, connected) => {
      followStatus = status;
      followConnected = connected;
      ring.sync({ follow: status, connected });
      shape();
    }, { permission: 'agent.follow' });
  }
}
void setupFollow();
pet.onclick = e => {
  if (ring.open || state !== 'idle' || (e.detail && windowDrag.moved)) return;
  clearTimeout(timer);
  bubble.textContent = petDialogue(pack, 'touch');
  bubble.hidden = !prefs.bubbles || !bubble.textContent;
  pet.classList.add('touched');
  shape();
  timer = setTimeout(paint,1300);
};
