import { PetRuntime, DfscEventAdapter, PET_STATES, LOCAL_STATES } from './src/pet-runtime.js';
import { loadSettings, saveSettings } from './src/settings-store.js';
import { SessionAggregator } from './src/session-aggregator.js';
import { PACK_DIRECTORIES, loadPetPack, petDialogue } from './src/pet-pack.js';
import { attachPet } from './src/interaction.js';
import { bindPetInstructions } from './src/host-instructions.js';
import { bindActivity } from './src/activity.js';
import { supportsPermission } from './src/host-capabilities.js';
import { openFrontend } from './src/frontend-open.js';
import { createPetView } from './src/pet-view.js';
import { TIANGONG_POOLS } from './src/tiangong-curation.js';
import { bindVisibility } from './src/visibility.js';
import { createPetRing, RING_LOCAL_STATES } from './src/pet-ring.js';

const $ = id => document.getElementById(id);
const labels = ['待机', '思考中', '执行中', '等你确认', '已完成', '遇到问题', '打盹', '摸摸'];
const runtime = new PetRuntime();
const view = createPetView($('pet'));
const settings = loadSettings();
const sessions = new SessionAggregator();
const log = [];
let timer, notice, activity;
let followStatus = 'unavailable';
let disposed = false;
const ring = createPetRing({
  stage: $('petStage'), closeLabel: '隐藏',
  scale: settings.petScale,
  onAction(id) {
    if (id === 'exit') return $('hideBtn').click();
    if (id === 'follow') return $('activityBtn').click();
    if (id === 'motion') return $('animationToggle').click();
    if (id === 'swap') {
      const select = $('packSelect');
      select.selectedIndex = (select.selectedIndex + 1) % packs.length;
      return select.onchange();
    }
    $('states').querySelector(`[data-state="${RING_LOCAL_STATES[id]}"]`).click();
  },
});
function showToast(message) {
  clearTimeout(notice);
  $('toast').textContent = message;
  notice = setTimeout(() => $('toast').textContent = '', 1600);
}
const results = await Promise.allSettled(PACK_DIRECTORIES.map(dir => loadPetPack(`./packs/${dir}/manifest.json`)));
const packs = results.filter(r => r.status === 'fulfilled').map(r => r.value);
if (!packs.length) {
  $('statusLabel').textContent = '无法加载角色';
  $('statusSub').textContent = '请启动 npm run serve，并通过本地预览地址打开。';
  throw new Error('No usable pack');
}
for (const pack of packs) $('packSelect').add(new Option(`${pack.name} · ${pack.description}`, pack.id));
let pack = packs.find(p => p.id === settings.packId) ?? packs[0];
$('bubbleToggle').checked = settings.bubbles;
$('animationToggle').checked = settings.idleAnimations;
function render() {
  if (!runtime.visible) return ring.close(false);
  if (globalThis.document?.hidden) return;
  const state = runtime.machine.state;
  const index = PET_STATES.indexOf(state);
  $('packSelect').value = pack.id;
  $('petName').textContent = `${pack.name} · ${pack.description}`;
  $('statusLabel').textContent = labels[index];
  $('pet').dataset.stateLabel = labels[index];
  $('bubble').textContent = petDialogue(pack, state);
  $('bubble').hidden = !$('bubbleToggle').checked || !$('bubble').textContent;
  $('pet').setAttribute('aria-label',`摸摸 ${pack.name}`);
  $('pet').classList.toggle('quiet', !$('animationToggle').checked);
  view.render(pack.id, state);
  ring.sync({ name: pack.name, state, animated: $('animationToggle').checked, followHint: '此工作台未开放会话订阅',
    local: LOCAL_STATES.includes(state), follow: followStatus });
  for (const button of $('states').children) {
    button.style.setProperty('--chip-position', pack.id === 'tiangong' ? TIANGONG_POOLS[button.dataset.state][0].position : '');
    const selected = button.dataset.state === state;
    button.classList.toggle('selected', selected);
    button.setAttribute('aria-pressed', String(selected));
  }
}
runtime.machine.subscribe(({next}) => {
  render();
  const item = document.createElement('li');
  item.textContent = `${new Date().toLocaleTimeString()}　${labels[PET_STATES.indexOf(next)]}`;
  const list = $('activityList');
  list.prepend(item);
  if (list.children.length > 4) list.lastElementChild.remove();
});
PET_STATES.forEach((state, index) => {
  const button = document.createElement('button');
  button.textContent = labels[index];
  button.className = 'state-chip';
  button.dataset.state = state;
  if (LOCAL_STATES.includes(state)) {
    button.dataset.local = 'true';
    button.title = '本地体验状态，不依赖宿主';
  }
  button.onclick = () => { clearTimeout(timer); runtime.setState(state, {force:true}); };
  $('states').append(button);
});
render();
const detachPet = attachPet($('pet'), $('anchor'), $('petStage'), $('resetBtn'), showToast);
const visibility = bindVisibility(document.body, () => !runtime.visible, () => render());

function accept(event) {
  const summary = sessions.accept(event);
  if (!summary) return;
  const {running, waiting, errors, state} = summary;
  $('sessionSummary').textContent = `运行 ${running} · 等待 ${waiting} · 异常 ${errors}`;
  log.unshift(`${event.type} · ${String(event.sessionId ?? 'default').slice(0,48)} → ${state}`);
  log.splice(12);
  $('eventLog').textContent = log.join('\n');
  runtime.setState(state, {force:runtime.machine.state !== state});
}
function showHostState(state, source) {
  clearTimeout(timer);
  sessions.clear('preview-demo');
  log.unshift(`${source} → ${state}`);
  log.splice(12);
  $('eventLog').textContent = log.join('\n');
  $('sessionSummary').textContent = `已连接 · ${labels[PET_STATES.indexOf(state)]}`;
  runtime.setState(state, {force:runtime.machine.state !== state, returnToIdleMs:4000});
}
const adapter = new DfscEventAdapter({onEvent(event) {
  clearTimeout(timer);
  sessions.clear('preview-demo');
  accept(event);
}});
adapter.start();
const binding = bindPetInstructions(window.dfscHost, {
  onConnection(connected) {
    if (disposed) return;
    $('connection').textContent = connected ? 'DFSC · 仅接收确认后的状态' : '连接已失效 · 本地预览';
    if (connected) return;
    clearTimeout(timer);
    sessions.clear('preview-demo');
    runtime.setState('idle', {force:true});
    $('activityList').replaceChildren();
    log.length = 0;
    $('eventLog').textContent = '等待事件…';
    $('sessionSummary').textContent = '无活动会话';
  },
  onState(state) {
    if (disposed) return;
    showHostState(state, 'DFSC 手动');
    $('sessionSummary').textContent = '仅显示手动投递的状态，不监听后台会话';
  }
});
async function setupHostFeatures() {
  const host = window.dfscHost;
  if (!host) return;
  const [canSubscribe, canOpen] = await Promise.all([
    supportsPermission(host, 'agent.activity'), supportsPermission(host, 'frontend.open'),
  ]);
  if (disposed) return;
  if (canSubscribe) {
    const button = $('activityBtn');
    ring.sync({ canRetry: true });
    const text = {off:'跟随当前会话',on:'停止跟随',pending:'等待授权…',stopping:'正在停止…',
      denied:'已拒绝 · 点击重试',expired:'连接失效 · 点击重连',busy:'宿主忙 · 点击重试',unavailable:'暂不可用 · 点击重试'};
    activity = bindActivity(host, state => showHostState(state, 'DFSC 订阅'), status => {
      followStatus = status;
      ring.sync({ follow: status });
      button.textContent = text[status];
      button.disabled = status === 'pending' || status === 'stopping';
      if (status === 'on') $('sessionSummary').textContent = '已订阅 · 等待新状态';
      else if (status === 'expired') $('sessionSummary').textContent = '订阅已断开 · 点击重新连接';
      else if (status === 'off') $('sessionSummary').textContent = '未订阅会话状态';
    });
    button.hidden = false;
    button.onclick = () => activity.toggle();
    ring.sync({ follow: activity.status });
  }
  if (canOpen) {
    const button = $('openPetBtn');
    let opening = false;
    button.hidden = false;
    button.onclick = async () => {
      if (opening) return;
      opening = true;
      button.disabled = true;
      const result = await openFrontend(host, 'companion', 'floating');
      if (disposed) return;
      showToast(result?.ok && result.value?.opened ? '已打开桌面伙伴' : '打开失败，请检查宿主支持后重试');
      opening = false;
      button.disabled = false;
    };
  }
}
void setupHostFeatures();
window.addEventListener('pagehide', () => {
  disposed = true;
  ring.dispose();
  view.dispose();
  clearTimeout(timer);
  adapter.stop();
  detachPet();
  visibility.dispose();
  activity?.dispose();
  runtime.dispose();
  binding.then(stop => stop());
}, {once:true});
$('simulateBtn').onclick = () => {
  clearTimeout(timer);
  const steps = ['started', 'tool.started', 'completed'];
  function step() {
    if (!steps.length) {
      runtime.setState(sessions.clear('preview-demo').state, {force:true});
      return;
    }
    accept({type:steps.shift(), sessionId:'preview-demo'});
    timer = setTimeout(step, 1400);
  }
  step();
};
$('hideBtn').onclick = () => {
  runtime.toggle();
  $('anchor').hidden = !runtime.visible;
  visibility.sync();
  $('hideBtn').textContent = runtime.visible ? '隐藏桌宠' : '显示桌宠';
};
$('packSelect').onchange = () => {
  pack = packs[$('packSelect').selectedIndex];
  render();
  saveSettings({packId:pack.id});
};
for (const [id,key] of [['bubbleToggle','bubbles'],['animationToggle','idleAnimations']]) {
  $(id).onchange = () => { render(); saveSettings({[key]:$(id).checked}); };
}
function drawer(open) {
  $('eventDrawer').hidden = !open;
  $('detailsBtn').setAttribute('aria-expanded', String(open));
  $('detailsBtn').textContent = open ? '收起事件流' : '查看事件流';
  if (!open) $('detailsBtn').focus();
}
$('detailsBtn').onclick = () => drawer($('eventDrawer').hidden);
$('closeDrawer').onclick = () => drawer(false);
window.addEventListener('keydown', e => {
  if (e.repeat || e.isComposing || e.altKey || e.metaKey || e.ctrlKey || e.target.matches('input,textarea,select,[contenteditable]')) return;
  const key = e.key.toLowerCase();
  if (key === 'escape' && !$('eventDrawer').hidden) drawer(false);
  if (key === 'd') $('simulateBtn').click();
  if (key === 's') $('hideBtn').click();
  if (key === 'p') {
    const select = $('packSelect');
    select.selectedIndex = (select.selectedIndex + 1) % packs.length;
    select.onchange();
  }
  if (/^[1-8]$/.test(key)) $('states').children[Number(key)-1].click();
});
