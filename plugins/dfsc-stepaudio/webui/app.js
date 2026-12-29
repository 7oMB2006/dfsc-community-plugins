import { createHostSpeech, createHostVoiceCatalog, hostOffersSpeech } from "./host-voices.js";
import { icon, mountIcons } from "./icons.js";
import { elapsed, generationPixels, mountInteractions, setText, working } from "./interactions.js";
import { createPlayer } from "./player.js";
import { createWorkbench } from "./studio.js";

const state = {
  token: sessionStorage.getItem("stepaudio-webui-token") || new URL(location.href).searchParams.get("token") || "",
  status: null,
  voices: [],
  catalog: { official: [], cloned: [] },
  hostVoices: [],
  voiceState: "loading",
  voiceRequest: 0,
  selectedVoice: "",
  synthStartedAt: 0,
  synthTimer: null,
  settings: null,
  settingsBusy: false,
  settingsConflict: false,
};

const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => [...document.querySelectorAll(selector)];
mountIcons();
const speechPlayer = createPlayer($("#synth-player"), message => setStatus(message, "error"));
const speechPixels = generationPixels($("#synth-form"));
const workbench = createWorkbench(globalThis.dfscHost, api);
mountInteractions();
let hostSpeech;
const isHost = () => $("#synth-source").value === "dfsc";
const voiceKey = voice => voice.kind === "host" ? `host:${voice.id}` : voice.id;
let voiceScope, hostRoute, hostVoicesRevision = 0, voiceDraft, hostResult, previewPlayer, retired = false;
const samples = new Map();
let previewBusy = false, previewRevision = 0;
const hostVoiceCatalog = createHostVoiceCatalog(globalThis.dfscHost, (voices, error, route) => {
  const revision = ++hostVoicesRevision;
  voiceScope = /^[a-f0-9]{64}$/u.test(route?.scope ?? "") ? route.scope : undefined;
  hostRoute = route;
  state.hostVoices = voices;
  if (error === "STALE_CONTEXT") {
    retired = true;
    hostSpeech?.close();
    if (state.selectedVoice.startsWith("host:")) state.selectedVoice = "";
    if (voiceDraft?.kind === "host") { closeAliasDialog(); voiceDraft = undefined; }
    clearPreview();
    clearHostResult();
  }
  const status = $("#host-voices-status");
  status.hidden = false;
  status.textContent = error === "DENIED" ? "未授权读取 DFSC 账户音色。"
    : error === "STALE_CONTEXT" ? "DFSC 账户音色授权已失效。"
      : error ? "无法读取 DFSC 账户音色。" : `DFSC 账户音色：${voices.length} 个`;
  if (state.status) {
    showVoiceScope();
    renderSynthesisVoices();
    updateConnection();
  }
  if (voiceScope) void readHostVoiceSettings(revision);
});
window.addEventListener("pagehide", () => {
  hostVoiceCatalog?.close();
  clearPreview();
  clearHostResult();
}, { once: true });

function hostVoiceSettings(action, fields = {}) {
  if (!voiceScope) throw new Error("宿主账户音色授权已失效。");
  return api("/api/host-voice-settings", { method: "POST", body: JSON.stringify({ scope: voiceScope, action, ...fields }) });
}

async function readHostVoiceSettings(revision = hostVoicesRevision) {
  try {
    const ids = state.hostVoices.map(voice => voice.id);
    const data = await hostVoiceSettings("read", { ids });
    if (revision !== hostVoicesRevision) return;
    const metadata = new Map(data.voices.map(voice => [voice.id, voice]));
    state.hostVoices = state.hostVoices.map(voice => ({
      id: voice.id, kind: "host", name: voice.originalName ?? voice.name, originalName: voice.originalName ?? voice.name, ...metadata.get(voice.id),
    }));
    if (!state.selectedVoice && data.preferred && isHost()) state.selectedVoice = `host:${data.preferred}`;
    showVoiceScope();
    renderSynthesisVoices();
  } catch {
    if (revision === hostVoicesRevision) setVoicesStatus("无法读取本地音色设置。", "error");
  }
}

function showVoiceScope() {
  const scope = $("#voice-scope").value;
  state.voices = [
    ...(scope === "cloned" ? [] : state.catalog.official),
    ...(scope === "official" ? [] : [...state.catalog.cloned, ...state.hostVoices]),
  ];
  renderVoices();
}

function showTokenPanel(show = true) {
  if (!show && !$("#startup").hidden) $("#workspace").classList.add("after-wait");
  $("#startup").hidden = true;
  $("#token-panel").hidden = !show;
  $("#workspace").hidden = show;
  $("#connection-shortcut").hidden = show || !state.status;
  if (show) {
    workbench.reset();
    clearPreview();
    clearSpeechResult();
    state.voiceRequest++;
    endVoiceLoading();
    state.status = null;
    state.catalog = { official: [], cloned: [] };
    state.hostVoices = [];
    state.voices = [];
    state.selectedVoice = "";
    state.settings = null;
    state.settingsConflict = false;
    renderVoices();
    renderSynthesisVoices();
    $("#token-input").focus();
  }
}

function setStatus(message, kind = "") {
  const element = $("#synth-status");
  element.textContent = message;
  element.className = `status ${kind}`;
}

function setVoicesStatus(message, kind = "") {
  const element = $("#voices-status");
  element.textContent = message;
  element.className = `status ${kind}`;
}

async function api(path, options = {}) {
  const headers = { ...(options.headers ?? {}) };
  if (state.token) headers["x-stepaudio-token"] = state.token;
  if (options.body !== undefined) headers["Content-Type"] = "application/json";
  const response = await fetch(path, { ...options, headers });
  if (response.status === 401) {
    state.token = "";
    sessionStorage.removeItem("stepaudio-webui-token");
    showTokenPanel(true);
    throw new Error("WebUI token 无效，请重新输入。");
  }
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(new Error(payload.error?.message || `请求失败（${response.status}）`), { code: payload.error?.code });
  return payload;
}

function switchTab(name) {
  if (name !== "voices") previewPlayer?.pause();
  $$("audio").forEach(audio => { if (!audio.closest(`#tab-${name}`)) audio.pause(); });
  $$(".tab").forEach((button) => {
    const active = button.dataset.tab === name;
    button.classList.toggle("active", active);
    button.setAttribute("aria-selected", String(active));
    button.tabIndex = active ? 0 : -1;
  });
  $$(".tab-panel").forEach((panel) => { panel.hidden = panel.id !== `tab-${name}`; });
  window.scrollTo({ top: 0 });
  if (name === "settings") void refreshSharedSettings();
}

function focusConnection() {
  switchTab("settings");
  const key = $("#setting-api-key");
  if (!key.disabled) key.focus();
  else $("#managed-notice").focus();
}

function updateConnection() {
  const configured = isHost() ? Boolean(hostSpeech) && !retired : Boolean(state.status?.configured);
  const shortcut = $("#connection-shortcut");
  shortcut.hidden = !state.status || !$("#token-panel").hidden;
  shortcut.textContent = state.status?.configured ? "独立 API 已配置" : "配置独立 API";
  shortcut.dataset.configured = String(Boolean(state.status?.configured));
  $("#synth-cost").textContent = `${isHost() ? "DFSC Broker" : "独立 API"} · 合成可能消耗额度或产生费用`;
  $("#synth-connection").hidden = configured || isHost();
  $("#synth-form button[type=submit]").disabled = !configured || Boolean(state.synthStartedAt);
  const source = $("#synth-source");
  source.disabled = Boolean(state.synthStartedAt);
  for (const button of $$(".voice-actions .primary")) {
    button.disabled = Boolean(state.synthStartedAt) || button.dataset.host === "true" && (!hostSpeech || retired);
  }
  $("#broker-route").hidden = !isHost();
  $("#broker-route").textContent = hostRoute
    ? `${hostRoute.channel === "plan" ? "Step Plan" : "Step API"} · ${hostRoute.region}`
    : "DFSC 将在确认时显示账户和扣费渠道。";
  for (const id of ["instruction", "speed", "volume"]) $(`#synth-${id}`).disabled = isHost();
  for (const option of $("#synth-format").options) option.disabled = isHost() && !["mp3", "wav"].includes(option.value);
}

function voiceName(voice) {
  return voice.name || voice["voice-name"] || voice.voice_id || voice.id || "未命名音色";
}

function voiceOption(name, id, key) {
  const option = new Option("", key);
  const label = document.createElement("span");
  label.textContent = name;
  if (name !== id) {
    const detail = document.createElement("small");
    detail.textContent = ` · ${id}`;
    label.append(detail);
  }
  option.append(label);
  return option;
}

function renderSynthesisVoices() {
  const select = $("#synth-voice");
  const configured = state.status?.sharedSettings
    ? state.settings?.values.voice ?? state.status?.voice
    : state.status?.voice;
  const selected = state.selectedVoice || (!isHost() ? configured : "");
  const known = new Map([...state.catalog.official, ...(isHost() ? state.hostVoices : state.catalog.cloned)]
    .map(voice => [voiceKey(voice), voice]));
  const options = [...known].map(([key, voice]) => voiceOption(voiceName(voice), voice.id, key));
  if (selected && !known.has(selected) && !isHost() && !selected.startsWith("host:")) {
    const label = state.selectedVoice ? "已选音色" : "已配置音色";
    options.push(voiceOption(label, selected, selected));
  }
  const list = select.querySelector(".voice-options") ?? select;
  list.replaceChildren(...options);
  if (selected && [...select.options].some(option => option.value === selected)) select.value = selected;
}

function voiceDescription(voice) {
  return voice.description || voice["voice-description"] || "暂无描述";
}

function voiceScene(voice) {
  return voice.scene || voice.recommended_scene || "";
}

function updateSynthesisElapsed() {
  if (!state.synthStartedAt || document.hidden || $("#tab-synth").hidden) return;
  setText($("#synth-progress-time"), elapsed(Date.now() - state.synthStartedAt));
}

function setSynthesisProgress(event) {
  working($("#synth-progress-label"), event.stage === "waiting" ? "waiting" : "executing", event.message);
  const stages = ["submitting", "waiting", "received", "saving"];
  const active = stages.indexOf(event.stage);
  if (active >= 0) speechPixels.show(event.stage);
  $$(".progress-steps li").forEach((step, index) => {
    step.classList.toggle("active", index === active);
    step.classList.toggle("done", index < active);
    if (index === active) step.setAttribute("aria-current", "step");
    else step.removeAttribute("aria-current");
  });
}

function startSynthesisProgress() {
  state.synthStartedAt = Date.now();
  $("#audio-player").pause();
  $("#synth-progress").hidden = false;
  $("#synth-form button[type=submit]").textContent = "正在生成…";
  $("#nav-synth").classList.add("in-progress");
  $("#synth-empty").hidden = true;
  $("#synth-result").hidden = true;
  setSynthesisProgress({ stage: "submitting", message: "正在提交合成请求…" });
  $("#synth-form .generation-pixels").scrollIntoView({ block: "nearest" });
  updateSynthesisElapsed();
  state.synthTimer = setInterval(updateSynthesisElapsed, 500);
}

function stopSynthesisProgress(completed) {
  speechPixels.show(completed ? "done" : "");
  if (state.synthTimer) clearInterval(state.synthTimer);
  state.synthTimer = null;
  state.synthStartedAt = 0;
  $("#synth-progress").hidden = true;
  $("#nav-synth").classList.remove("in-progress");
  working($("#synth-progress-label"), "", "");
}

function syncPreviewButtons() {
  for (const button of $$("[data-sample]")) {
    const cached = samples.has(button.dataset.sample);
    const host = button.dataset.host === "true";
    const label = cached ? "播放样音" : host || state.status?.configured ? "生成试听" : "配置后试听";
    if (button.textContent !== label) button.replaceChildren(icon(cached ? "Play" : "Headphones"), label);
    button.setAttribute("aria-disabled", String(previewBusy || host && (!hostSpeech || retired)));
  }
}

let cards = new Map();
const cardKey = voice => JSON.stringify([voice.kind, voice.id ?? voice.voice_id]);

function renderVoices() {
  const query = $("#voice-search").value.trim().toLowerCase();
  const grid = $("#voice-grid");
  const active = document.activeElement;
  const activeCard = active.closest(".voice-card");
  const action = activeCard ? [...activeCard.querySelectorAll("button")].indexOf(active) : -1;
  const filtered = state.voices.filter((voice) => {
    const haystack = `${voiceName(voice)} ${voice.id ?? voice.voice_id ?? ""} ${voiceDescription(voice)} ${voiceScene(voice)} ${(voice.tags ?? []).join(" ")}`.toLowerCase();
    return !query || haystack.includes(query);
  });
  const empty = $("#voices-empty");
  $("#voice-count").textContent = `${filtered.length} 个`;
  empty.hidden = filtered.length > 0 || state.voiceState !== "ready";
  empty.textContent = query ? "没有匹配的音色。"
    : $("#voice-scope").value === "cloned" ? "此 API 账户没有已复刻音色。" : "没有可显示的音色。";
  const next = new Map();
  const model = $("#synth-model").value;
  for (const voice of filtered) {
    const key = cardKey(voice);
    const broker = voice.kind === "host" || voice.kind === "official" && isHost();
    const signature = JSON.stringify([voice, model, broker, Boolean(voiceScope)]);
    const previous = cards.get(key);
    if (previous?.signature === signature) {
      previous.card.classList.toggle("selected", state.selectedVoice === voiceKey(voice));
      next.set(key, previous);
      continue;
    }
    const id = voice.id ?? voice.voice_id;
    const card = document.createElement("article");
    next.set(key, { card, signature });
    card.className = `voice-card${state.selectedVoice === voiceKey(voice) ? " selected" : ""}`;
    const head = document.createElement("div");
    head.className = "voice-head";
    const avatar = document.createElement("span");
    avatar.className = "voice-avatar";
    avatar.setAttribute("aria-hidden", "true");
    const seed = [...String(id)].reduce((total, char) => total + char.charCodeAt(0), 0);
    for (let index = 0; index < 4; index += 1) {
      const bar = document.createElement("span");
      bar.style.height = `${7 + ((seed >> (index * 2)) % 15)}px`;
      avatar.append(bar);
    }
    const titleWrap = document.createElement("div");
    titleWrap.className = "voice-title-wrap";
    const title = document.createElement("h3");
    title.textContent = voiceName(voice);
    const code = document.createElement("span");
    code.className = "voice-id";
    code.textContent = id;
    titleWrap.append(title, code);
    head.append(avatar, titleWrap);
    const description = document.createElement("p");
    description.className = "voice-desc";
    description.textContent = voice.kind === "host" ? `DFSC 账户音色${voice.description ? ` · ${voice.description}` : ""}` : voiceDescription(voice);
    const scene = document.createElement("span");
    scene.className = "voice-scene";
    scene.textContent = voiceScene(voice);
    const tags = document.createElement("div");
    tags.className = "voice-tags";
    for (const tag of voice.tags ?? []) {
      const chip = document.createElement("span");
      chip.textContent = tag;
      tags.append(chip);
    }
    const actions = document.createElement("div");
    actions.className = "voice-actions";
    const preview = document.createElement("button");
    preview.type = "button";
    preview.className = "secondary";
    const sampleKey = JSON.stringify([broker ? "dfsc" : "independent", model, voiceKey(voice)]);
    preview.dataset.sample = sampleKey;
    preview.dataset.host = String(broker);
    preview.dataset.tip = `${broker ? "DFSC Broker" : "独立 API"} · ${model}`;
    preview.addEventListener("click", () => {
      if (preview.getAttribute("aria-disabled") === "true") return;
      if (broker || state.status?.configured) void previewVoice(id, model, broker, sampleKey);
      else focusConnection();
    });
    const select = document.createElement("button");
    select.type = "button";
    select.className = "primary";
    select.dataset.host = String(voice.kind === "host");
    select.textContent = "用于合成";
    select.disabled = Boolean(state.synthStartedAt) || voice.kind === "host" && (!hostSpeech || retired);
    select.addEventListener("click", () => {
      if (voice.kind === "host") $("#synth-source").value = "dfsc";
      if (voice.kind === "cloned") $("#synth-source").value = "independent";
      rememberVoice(voiceKey(voice));
      updateConnection();
      renderSynthesisVoices();
      renderVoices();
      switchTab("synth");
      $("#synth-text").focus();
    });
    actions.append(preview);
    if (voice.kind === "cloned" || voice.kind === "host" && voiceScope) {
      const rename = document.createElement("button");
      rename.type = "button";
      rename.className = "secondary";
      rename.classList.add("edit-voice");
      rename.textContent = "编辑";
      rename.addEventListener("click", () => openAliasDialog(voice));
      actions.append(rename);
    }
    actions.append(select);
    card.append(head, description, scene, tags, actions);
  }
  let focus;
  for (const [key, entry] of cards) {
    if (entry.card === activeCard) focus = next.get(key)?.card;
    if (!next.has(key)) entry.card.remove();
    else if (next.get(key) !== entry) entry.card.replaceWith(next.get(key).card);
  }
  cards = next;
  let index = 0;
  for (const { card } of cards.values()) {
    const at = grid.children[index++];
    if (at !== card) grid.insertBefore(card, at ?? null);
  }
  syncPreviewButtons();
  if (action >= 0 && document.activeElement !== active)
    (focus?.querySelectorAll("button")[action] ?? $("#voice-search")).focus({ preventScroll: true });
}

let voiceDelay;
function endVoiceLoading() {
  clearTimeout(voiceDelay);
  $("#voice-grid").removeAttribute("aria-busy");
  $("#refresh-voices").removeAttribute("aria-disabled");
  $("#voice-loading").hidden = true;
  working($("#voice-loading"), "", "");
}

async function loadVoices() {
  const button = $("#refresh-voices");
  const request = ++state.voiceRequest;
  const scope = $("#voice-scope").value;
  button.setAttribute("aria-disabled", "true");
  $("#voice-grid").setAttribute("aria-busy", "true");
  state.voiceState = "loading";
  showVoiceScope();
  clearTimeout(voiceDelay);
  voiceDelay = setTimeout(() => {
    if (request !== state.voiceRequest) return;
    $("#voice-loading").hidden = false;
    working($("#voice-loading"), "waiting", $("#voice-grid").childElementCount ? "正在刷新…" : "正在读取音色…");
  }, 120);
  try {
    const result = await api(`/api/voices?scope=${encodeURIComponent(scope)}`);
    if (request !== state.voiceRequest || state.status === null) return;
    const clonedSource = result.cloned?.source;
    if (result.official) state.catalog.official = (result.official.voices ?? []).map(voice => ({ ...voice, kind: "official" }));
    if (scope !== "official") state.catalog.cloned = (result.cloned?.voices ?? result.cloned?.data ?? [])
      .map(voice => ({ ...voice, id: voice.id ?? voice.voice_id, kind: "cloned" }));
    const missingConfig = clonedSource === "not-configured" || !state.status.configured;
    const connection = clonedSource === "stale-config" ? "独立配置已变化。请保存新配置并重启工作台。"
      : clonedSource === "error" ? "账户音色读取失败。请检查连接、API Key 及账户权限，再刷新音色。"
        : missingConfig && !hostSpeech ? "尚未连接独立 API，当前仅展示内置音色。"
          : "";
    state.voiceState = scope === "cloned" && connection ? "unavailable" : "ready";
    $("#voice-connection").hidden = !connection;
    $("#voice-connection-message").textContent = connection;
    renderSynthesisVoices();
    showVoiceScope();
    setVoicesStatus(result.official?.source === "local-catalog" ? "内置音色目录" : "");
  } catch (error) {
    if (request === state.voiceRequest) {
      state.voiceState = "unavailable";
      setVoicesStatus(error.message, "error");
    }
  } finally {
    if (request === state.voiceRequest) endVoiceLoading();
  }
}

async function previewVoice(voice, model, broker, key) {
  if (previewBusy || broker && (retired || !hostSpeech)) return;
  const revision = previewRevision;
  previewBusy = true;
  syncPreviewButtons();
  previewPlayer?.pause();
  let url = samples.get(key);
  try {
    if (!url) {
      setVoicesStatus(broker ? "等待 DFSC 确认试听…" : "正在生成试听…");
      const result = broker ? await requestHostSpeech(model, {
        text: "你好，这里是 StepAudio 语音工作台。", voice, format: "wav",
      }) : await api("/api/preview", { method: "POST", body: JSON.stringify({
        connection: state.status.connection, voice, model, response_format: "mp3",
      }) });
      if (revision !== previewRevision) return;
      url = broker ? URL.createObjectURL(result.audio) : result.audioUrl;
      samples.set(key, url);
      if (samples.size > 8) {
        const [oldKey, oldUrl] = samples.entries().next().value;
        if (oldUrl.startsWith("blob:")) URL.revokeObjectURL(oldUrl);
        samples.delete(oldKey);
      }
    }
    setVoicesStatus("");
    if ($("#tab-voices").hidden) return;
    previewPlayer = new Audio(url);
    await previewPlayer.play();
  } catch (error) {
    if (revision !== previewRevision) return;
    if (url && previewPlayer?.error) {
      samples.delete(key);
      if (url.startsWith("blob:")) URL.revokeObjectURL(url);
      setVoicesStatus("样音已过期或无法播放，重新生成试听可能计费。", "error");
    } else setVoicesStatus(error.message, "error");
  } finally {
    previewBusy = false;
    syncPreviewButtons();
  }
}

function rememberVoice(key) {
  state.selectedVoice = key;
  if (key.startsWith("host:") && voiceScope)
    void hostVoiceSettings("select", { voiceId: key.slice(5) }).catch(error => setVoicesStatus(error.message, "error"));
}

function clearPreview() {
  previewRevision++;
  if (previewPlayer) { previewPlayer.pause(); previewPlayer.removeAttribute("src"); previewPlayer.load(); }
  for (const url of samples.values()) if (url.startsWith("blob:")) URL.revokeObjectURL(url);
  samples.clear();
  previewPlayer = undefined;
}

function clearHostResult() {
  if (hostResult) clearSpeechResult();
}

function clearSpeechResult() {
  speechPixels.clearDone();
  speechPlayer.load(null);
  if (hostResult) URL.revokeObjectURL(hostResult);
  hostResult = undefined;
  $("#download-link").removeAttribute("href");
  $("#synth-result").hidden = true;
  $("#synth-empty").hidden = false;
}

async function requestHostSpeech(model, parameters) {
  if (hostSpeech.busy) throw new Error("已有宿主合成请求正在处理。");
  $("#broker-pending").hidden = false;
  try { return await hostSpeech.speak(model, parameters); }
  finally { $("#broker-pending").hidden = true; }
}

const settingsFields = {
  mode: "mode", base_url: "base-url", model: "model", voice: "voice",
  instruction: "instruction", response_format: "format",
};
const settingsDefaults = { mode: "stepplan", model: "stepaudio-2.5-tts", response_format: "mp3" };
const savedField = (settings, key) => {
  const value = settings.values[key] ?? settingsDefaults[key] ?? "";
  return ["mode", "response_format"].includes(key) ? (value.trim().toLowerCase() || settingsDefaults[key]) : value;
};
const setting = (id) => $(`#setting-${id}`);
function setSettingsStatus(message, kind = "") {
  $("#settings-status").textContent = message;
  $("#settings-status").className = `status ${kind}`;
}
function sharedDraft() {
  return Object.fromEntries(Object.entries(settingsFields).flatMap(([key, id]) =>
    setting(id).value === savedField(state.settings, key) ? [] : [[key, setting(id).value]]));
}
function syncSettingsControls() {
  const writable = state.status && (!state.status.managed || state.settings?.writable);
  Object.values(settingsFields).forEach(id => { setting(id).disabled = !writable || state.settingsBusy; });
  setting("api-key").disabled = !writable || state.settingsBusy;
  setting("output-dir").disabled = !writable || state.status?.managed || state.settingsBusy;
  $("#settings-form button[type=submit]").disabled = !writable || state.settingsBusy || state.settingsConflict;
  $("#settings-reload").hidden = !state.settingsConflict;
  $("#settings-reload").disabled = state.settingsBusy;
  $(".settings-actions").classList.toggle("needs-action", state.settingsConflict && !state.settingsBusy);
}
function applySharedSettings(value) {
  const previous = state.settings;
  state.settings = value;
  state.settingsConflict = false;
  for (const [key, id] of Object.entries(settingsFields)) setting(id).value = savedField(value, key);
  setting("output-dir").value = value.values.output_dir ?? "";
  setting("api-key").value = "";
  setting("api-key").placeholder = value.hasKey ? "已保存，留空保留" : "输入独立连接的 API Key";
  if (!previous || $("#synth-instruction").value === savedField(previous, "instruction"))
    $("#synth-instruction").value = savedField(value, "instruction");
  for (const key of ["model", "response_format"]) {
    const select = $(`#synth-${settingsFields[key]}`);
    const next = savedField(value, key) || settingsDefaults[key];
    if (previous && select.value !== (savedField(previous, key) || settingsDefaults[key])) continue;
    if (![...select.options].some(option => option.value === next)) select.add(new Option(next, next));
    select.value = next;
  }
  const notice = $("#managed-notice");
  notice.hidden = false;
  notice.textContent = value.writable ? "独立 API 配置与插件中心同步。使用 DFSC Broker 时由宿主单独授权和计费。"
    : "独立配置未开放编辑。DFSC Broker 由宿主单独授权，无需在此填写密钥。";
  syncSettingsControls();
  renderSynthesisVoices();
  renderVoices();
}
function settingsConflict() {
  state.settingsConflict = true;
  setSettingsStatus("配置已在插件中心或其他窗口更新。当前草稿已保留。", "error");
  syncSettingsControls();
}
let settingsRead;
async function refreshSharedSettings(discard = false) {
  if (!state.status?.sharedSettings || settingsRead || state.settingsBusy || state.settingsConflict && !discard) return;
  try {
    const status = state.status;
    settingsRead = api("/api/settings");
    const value = await settingsRead;
    if (state.status !== status || state.settingsBusy) return;
    if (state.settings?.revision === value.revision && state.settings?.selection === value.selection
      && state.settings.writable === value.writable && !discard) return;
    if (!discard && state.settings && (setting("api-key").value || Object.keys(sharedDraft()).length)) return settingsConflict();
    const updating = Boolean(state.settings);
    applySharedSettings(value);
    if (updating) await loadStatus(true);
    if (discard) setSettingsStatus("已载入当前配置。", "ok");
  } catch (error) {
    if (error.code !== "SETTINGS_BUSY") setSettingsStatus(error.message, "error");
  } finally { settingsRead = undefined; }
}

async function loadStatus(settingsLoaded = false) {
  const status = await api("/api/status");
  const previous = state.status;
  const offersSpeech = !state.status && await hostOffersSpeech(globalThis.dfscHost);
  const firstStatus = !state.status;
  if (previous?.connection !== status.connection) {
    state.catalog.cloned = [];
    clearPreview();
    if (!hostResult) clearSpeechResult();
    if (state.selectedVoice && !state.selectedVoice.startsWith("host:")) state.selectedVoice = "";
  }
  if (hostVoiceCatalog && firstStatus) $("#voice-scope").value = "all";
  state.status = status;
  showVoiceScope();
  await workbench.configure(status);
  if (firstStatus && offersSpeech && !retired) {
    hostSpeech = createHostSpeech(globalThis.dfscHost);
    $("#synth-source-field").hidden = false;
    $("#synth-source").value = "dfsc";
  }
  if (firstStatus) void hostVoiceCatalog?.load(true);
  renderSynthesisVoices();
  updateConnection();
  if (status.sharedSettings) {
    syncSettingsControls();
    if (!settingsLoaded) {
      const notice = $("#managed-notice");
      notice.hidden = false;
      notice.textContent = "正在读取 DFSC 保存的配置。";
      await refreshSharedSettings();
    }
    if (!state.status) return;
    showTokenPanel(false);
    await loadVoices();
    return;
  }
  state.settings = null;
  state.settingsConflict = false;
  $("#setting-mode").value = status.mode ?? "stepplan";
  $("#setting-base-url").value = status.baseUrl ?? "";
  $("#setting-model").value = status.model ?? "stepaudio-2.5-tts";
  $("#setting-output-dir").value = status.outputDir ?? "";
  $("#setting-voice").value = status.voice ?? "";
  $("#setting-instruction").value = status.instruction ?? "";
  $("#setting-format").value = status.responseFormat ?? "mp3";
  if (!previous || $("#synth-instruction").value === (previous.instruction ?? ""))
    $("#synth-instruction").value = status.instruction ?? "";
  $("#synth-model").value = status.model ?? "stepaudio-2.5-tts";
  $("#synth-format").value = status.responseFormat ?? "mp3";
  $("#managed-notice").hidden = !status.managed;
  if (status.managed) $("#managed-notice").textContent = "请从 DFSC 插件中心打开工作台，再编辑独立 API 配置。";
  setting("api-key").placeholder = status.configured ? "已保存，留空保留" : "输入独立连接的 API Key";
  syncSettingsControls();
  showTokenPanel(false);
  await loadVoices();
}

async function synthesizeStream(body) {
  const headers = {};
  if (state.token) headers["x-stepaudio-token"] = state.token;
  headers["Content-Type"] = "application/json";
  const response = await fetch("/api/synthesize/stream", { method: "POST", headers, body: JSON.stringify(body) });
  if (response.status === 401) {
    state.token = "";
    sessionStorage.removeItem("stepaudio-webui-token");
    showTokenPanel(true);
    throw new Error("WebUI token 无效，请重新输入。");
  }
  if (!response.ok) {
    const payload = await response.json().catch(() => ({}));
    throw new Error(payload.error?.message || `请求失败（${response.status}）`);
  }
  if (!response.body) throw new Error("当前浏览器不支持流式进度。");
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  const consume = (line) => {
    if (!line.trim()) return null;
    const event = JSON.parse(line);
    if (event.type === "progress") setSynthesisProgress(event);
    if (event.type === "done") return { ...event.result, elapsedMs: event.elapsedMs };
    if (event.type === "error") throw new Error(event.error?.message || "合成失败。");
    return null;
  };
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let newline;
    while ((newline = buffer.indexOf("\n")) >= 0) {
      const result = consume(buffer.slice(0, newline));
      buffer = buffer.slice(newline + 1);
      if (result) return result;
    }
  }
  buffer += decoder.decode();
  const result = consume(buffer);
  if (result) return result;
  throw new Error("连接提前关闭，未收到完整合成结果。");
}

async function synthesize(event) {
  event.preventDefault();
  const broker = isHost();
  const connection = state.status?.connection;
  if (state.synthStartedAt || (broker ? !hostSpeech || retired : !state.status?.configured)) return;
  const voice = $("#synth-voice").value, model = $("#synth-model").value, format = $("#synth-format").value;
  if (broker && (!voice || !["mp3", "wav"].includes(format))) {
    setStatus("请选择音色和 MP3 或 WAV 格式。", "error");
    return;
  }
  clearHostResult();
  startSynthesisProgress();
  updateConnection();
  setStatus("正在调用 StepAudio，请稍候。");
  let completed = false;
  try {
    let result;
    if (broker) {
      setSynthesisProgress({ stage: "waiting", message: "等待宿主确认并生成…" });
      const id = voice.startsWith("host:") ? voice.slice(5) : voice;
      const { bytes, audio } = await requestHostSpeech(model, { text: $("#synth-text").value, voice: id, format });
      if (retired) return;
      hostResult = URL.createObjectURL(audio);
      result = { audioUrl: hostResult, bytes, voice: id, model, response_format: format, elapsedMs: Date.now() - state.synthStartedAt };
    } else result = await synthesizeStream({
      connection,
      text: $("#synth-text").value,
      voice: $("#synth-voice").value,
      model: $("#synth-model").value,
      instruction: $("#synth-instruction").value,
      response_format: $("#synth-format").value,
      speed: Number($("#synth-speed").value),
      volume: Number($("#synth-volume").value),
    });
    if (!broker && connection !== state.status?.connection) throw new Error("连接已变化，未加载旧连接的结果。");
    if (!result?.audioUrl) throw new Error("未收到合成音频。");
    $("#synth-empty").hidden = true;
    $("#synth-result").hidden = false;
    speechPlayer.load(result);
    $("#result-voice").textContent = result.voice_name || result.voice || "—";
    $("#result-model").textContent = result.model ?? "—";
    $("#result-size").textContent = result.bytes ? `${(result.bytes / 1024).toFixed(1)} KB` : "";
    const download = $("#download-link");
    download.href = result.audioUrl;
    download.download = `stepaudio-${Date.now()}.${result.response_format ?? "mp3"}`;
    setStatus(`生成完成 · 用时 ${elapsed(result.elapsedMs ?? Date.now() - state.synthStartedAt, true)}`, "ok");
    completed = true;
  } catch (error) {
    $("#synth-empty").hidden = false;
    setStatus(error.message, "error");
  } finally {
    stopSynthesisProgress(completed);
    $("#synth-form button[type=submit]").textContent = "生成语音";
    updateConnection();
  }
}

async function saveSettings(event) {
  event.preventDefault();
  if (state.settingsBusy || state.settingsConflict || state.status?.managed && !state.settings?.writable) return;
  const focused = document.activeElement;
  state.settingsBusy = true;
  syncSettingsControls();
  try {
    if (state.settings) {
      await settingsRead?.catch(() => {});
      const values = sharedDraft();
      const apiKey = setting("api-key").value;
      if (!Object.keys(values).length && !apiKey) { setSettingsStatus("没有未保存的修改。"); return; }
      const saved = await api("/api/settings", { method: "POST", body: JSON.stringify({
        revision: state.settings.revision, selection: state.settings.selection, values, ...(apiKey ? { apiKey } : {}),
      }) });
      const connectionChanged = apiKey || ["mode", "base_url", "model"].some(key => Object.hasOwn(values, key));
      applySharedSettings(saved);
      if (connectionChanged || !state.status?.configured) {
        try { await loadStatus(true); }
        catch (error) { setSettingsStatus(`已保存，但无法刷新页面：${error.message}`, "error"); return; }
      }
      setSettingsStatus(connectionChanged
        ? "设置已保存。WebUI 已使用新连接；已有 MCP 会话需重启才能使用新连接。"
        : "设置已保存。", "ok");
      return;
    }
    await api("/api/settings", {
      method: "POST",
      body: JSON.stringify({
        mode: $("#setting-mode").value,
        baseUrl: $("#setting-base-url").value,
        model: $("#setting-model").value,
        apiKey: $("#setting-api-key").value,
        outputDir: $("#setting-output-dir").value,
        voice: $("#setting-voice").value,
        instruction: $("#setting-instruction").value,
        responseFormat: $("#setting-format").value,
      }),
    });
    $("#setting-api-key").value = "";
    setSettingsStatus("设置已保存。", "ok");
    await loadStatus();
  } catch (error) {
    if (error.code === "SETTINGS_CONFLICT") settingsConflict();
    else setSettingsStatus(error.message, "error");
  } finally {
    state.settingsBusy = false;
    syncSettingsControls();
    if ($("#settings-form").contains(focused) && document.activeElement === document.body)
      (state.settingsConflict ? $("#settings-reload") : focused).focus({ preventScroll: true });
  }
}

function openAliasDialog(voice) {
  voiceDraft = voice;
  $("#alias-voice-id").value = voice.id;
  $("#alias-name").value = voice.alias_name || voice.name || voice.id;
  $("#alias-description").value = voice.description || "";
  $("#alias-tags").value = (voice.tags ?? []).join(", ");
  $("#alias-status").textContent = "";
  $("#alias-status").className = "status";
  $("#alias-dialog").showModal();
}

function closeAliasDialog() {
  const dialog = $("#alias-dialog");
  if (dialog.open) dialog.close();
}

async function saveAlias(event) {
  event.preventDefault();
  const voiceId = $("#alias-voice-id").value;
  const name = $("#alias-name").value.trim();
  const description = $("#alias-description").value.trim();
  const tags = $("#alias-tags").value.split(/[,，]/).map((tag) => tag.trim()).filter(Boolean);
  const button = $("#alias-form button[type=submit]");
  button.disabled = true;
  try {
    if (voiceDraft?.kind === "host") {
      await hostVoiceSettings("rename", { voiceId, name, description, tags });
      if (voiceScope) await readHostVoiceSettings();
    } else {
      await api("/api/voice-alias", { method: "POST", body: JSON.stringify({ voiceId, name, description, tags }) });
      await loadVoices();
    }
    closeAliasDialog();
  } catch (error) {
    $("#alias-status").textContent = error.message;
    $("#alias-status").className = "status error";
  } finally {
    button.disabled = false;
  }
}

async function resetAlias() {
  const voiceId = $("#alias-voice-id").value;
  const button = $("#alias-reset");
  button.disabled = true;
  try {
    if (voiceDraft?.kind === "host") {
      await hostVoiceSettings("reset", { voiceId });
      if (voiceScope) await readHostVoiceSettings();
    } else {
      await api(`/api/voice-alias/${encodeURIComponent(voiceId)}`, { method: "DELETE" });
      await loadVoices();
    }
    closeAliasDialog();
  } catch (error) {
    $("#alias-status").textContent = error.message;
    $("#alias-status").className = "status error";
  } finally {
    button.disabled = false;
  }
}

$("#token-form").addEventListener("submit", (event) => {
  event.preventDefault();
  state.token = $("#token-input").value.trim();
  sessionStorage.setItem("stepaudio-webui-token", state.token);
  void startWorkspace();
});

$$(".tab").forEach((button) => button.addEventListener("click", () => switchTab(button.dataset.tab)));
$(".tabs").addEventListener("keydown", event => {
  const tabs = $$(".tab"), index = tabs.indexOf(event.target);
  if (index < 0 || !["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
  event.preventDefault();
  const next = event.key === "Home" ? 0 : event.key === "End" ? tabs.length - 1
    : (index + (event.key === "ArrowLeft" ? -1 : 1) + tabs.length) % tabs.length;
  switchTab(tabs[next].dataset.tab);
  tabs[next].focus();
});
$$("[data-connect], #connection-shortcut").forEach(button => button.addEventListener("click", focusConnection));
$("#refresh-voices").addEventListener("click", () => {
  if (state.voiceState === "loading") return;
  if (state.status && $("#voice-scope").value !== "official") void hostVoiceCatalog?.load(true);
  void loadVoices();
});
$("#voice-scope").addEventListener("change", loadVoices);
$("#voice-search").addEventListener("input", renderVoices);
$("#synth-form").addEventListener("submit", synthesize);
$("#cancel-broker").addEventListener("click", () => hostSpeech?.cancel());
$("#synth-source").addEventListener("change", () => {
  state.selectedVoice = "";
  updateConnection();
  renderSynthesisVoices();
  renderVoices();
  if (isHost() && voiceScope) void readHostVoiceSettings();
});
$("#synth-model").addEventListener("change", renderVoices);
$("#synth-voice").addEventListener("change", event => {
  rememberVoice(event.target.value);
  renderVoices();
});
$("#settings-form").addEventListener("submit", saveSettings);
$("#settings-reload").addEventListener("click", () => void refreshSharedSettings(true));
window.setInterval(() => {
  if (!document.hidden && $("#token-panel").hidden && !$("#tab-settings").hidden) void refreshSharedSettings();
}, 4000);
$("#alias-form").addEventListener("submit", saveAlias);
$("#alias-reset").addEventListener("click", resetAlias);
$("#alias-close").addEventListener("click", closeAliasDialog);
$("#alias-dialog").addEventListener("close", () => {
  if (voiceDraft && !$("#tab-voices").hidden && $("#token-panel").hidden && document.activeElement === document.body)
    (cards.get(cardKey(voiceDraft))?.card.querySelector(".edit-voice") ?? $("#voice-search")).focus({ preventScroll: true });
  voiceDraft = undefined;
});
$("#synth-text").addEventListener("input", () => { $("#text-count").textContent = $("#synth-text").value.length; });
$("#synth-speed").addEventListener("input", () => { $("#speed-value").textContent = Number($("#synth-speed").value).toFixed(2); });
$("#synth-volume").addEventListener("input", () => { $("#volume-value").textContent = Number($("#synth-volume").value).toFixed(2); });

async function acceptDfscTicket() {
  const url = new URL(location.href);
  const fragment = new URLSearchParams(url.hash.slice(1));
  if (!fragment.has('dfsc-ticket')) return false;
  const ticket = fragment.get('dfsc-ticket');
  url.hash = '';
  history.replaceState(null, '', url);
  try {
    const response = await fetch('/.well-known/dfsc-webui/redeem', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ticket }),
    });
    if (!response.ok) return false;
    const { session } = await response.json();
    if (typeof session !== 'string' || !/^[A-Za-z0-9_-]{43}$/u.test(session)) return false;
    state.token = session;
    sessionStorage.setItem("stepaudio-webui-token", session);
    return true;
  } catch { return false; }
}

let starting = false;
async function startWorkspace(boot = false) {
  if (starting) return;
  starting = true;
  const panel = $("#startup"), label = panel.querySelector("[role=status]");
  $("#retry-startup").hidden = true;
  $("#token-panel").hidden = true;
  $("#workspace").classList.remove("after-wait");
  panel.hidden = true;
  $("#token-status").textContent = "";
  const delay = setTimeout(() => {
    if (!$("#workspace").hidden || !$("#token-panel").hidden) return;
    panel.hidden = false;
    working(label, "waiting", "正在打开音频工作台…");
  }, 120);
  try {
    if (boot) {
      await acceptDfscTicket();
      const url = new URL(location.href);
      if (url.searchParams.has("token")) {
        state.token = url.searchParams.get("token") || "";
        sessionStorage.setItem("stepaudio-webui-token", state.token);
        url.searchParams.delete("token");
        history.replaceState(null, "", url);
      }
    }
    await loadStatus();
  } catch (error) {
    if (!$("#token-panel").hidden) $("#token-status").textContent = boot ? "" : error.message;
    else {
      panel.hidden = false;
      working(label, "", "无法打开工作台，请检查本地服务。");
      $("#retry-startup").hidden = false;
    }
  } finally {
    clearTimeout(delay);
    starting = false;
    if ($("#retry-startup").hidden) panel.hidden = true;
  }
}

$("#retry-startup").addEventListener("click", () => void startWorkspace());
window.addEventListener('hashchange', async () => {
  if (await acceptDfscTicket() && !$("#token-panel").hidden) void startWorkspace();
});
void startWorkspace(true);
