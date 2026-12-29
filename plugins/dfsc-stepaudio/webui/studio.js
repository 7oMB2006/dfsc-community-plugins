import { audioInput, creationModels, isMp3, maxAudioBytes, musicInput, queryInterval } from "./creation.js";
import { icon } from "./icons.js";
import { decorateSelect, elapsed, generationPixels, setText } from "./interactions.js";
import { createPlayer } from "./player.js";
import { createAssistant } from "./assistant.js";

const $ = selector => document.querySelector(selector);
const hostErrors = {
  DENIED: "DFSC 未授权本次请求。",
  CANCELLED: "已取消请求。已受理的任务仍可能计费。",
  STALE_CONTEXT: "DFSC 账户、授权或原任务已失效。请重新打开工作台。",
  UNAVAILABLE: "当前账户、地区或模型无法通过 DFSC 调用。",
  INVALID_REQUEST: "DFSC 不支持这些参数。",
  BUSY: "DFSC 正在处理其他请求。",
  TIMEOUT: "DFSC 请求超时，未自动重试。",
  PROVIDER_FAILED: "服务端未返回有效结果，未自动重试。",
  TOO_LARGE: "音频超过 16 MiB 上限。",
};
function fail(code) {
  throw Object.assign(new Error(hostErrors[code] ?? "DFSC 请求未完成，未自动重试。"), { code });
}

export function readHostResult(response, kind, job) {
  if (response?.ok !== true) fail(response?.error);
  const value = response.value;
  if (value?.type === "pending" && kind === "music" &&
      /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/iu.test(value.job) && (!job || job === value.job))
    return { kind: "pending", job: value.job };
  if (value?.type !== "audio" || value.mimeType !== "audio/mpeg" || typeof value.data !== "string"
    || value.data.length > Math.ceil(maxAudioBytes / 3) * 4) fail("PROVIDER_FAILED");
  let raw;
  try { raw = atob(value.data); }
  catch { fail("PROVIDER_FAILED"); }
  if (btoa(raw) !== value.data) fail("PROVIDER_FAILED");
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  if (!isMp3(bytes)) fail("PROVIDER_FAILED");
  return { kind: "file", bytes: bytes.length, audioUrl: URL.createObjectURL(new Blob([bytes], { type: value.mimeType })) };
}

function initEditor(assistant) {
  for (const counter of document.querySelectorAll("[data-count]")) {
    const input = $(`#${counter.dataset.count}`);
    const count = () => { counter.textContent = `${input.value.length} / ${input.maxLength}`; };
    input.addEventListener("input", count);
    count();
  }
  const songMode = () => { $("#song-fields").hidden = $("#instrumental").checked; };
  for (const option of document.querySelectorAll("#music-form [name=kind]"))
    option.addEventListener("change", songMode);
  songMode();
  for (const button of document.querySelectorAll("[data-insert], [data-section]")) {
    button.addEventListener("click", () => {
      const section = button.dataset.section;
      const input = section ? $("#lyrics") : button.form.querySelector("textarea");
      const prefix = input.value.slice(0, input.selectionStart);
      const text = section ? `${prefix && !prefix.endsWith("\n") ? "\n" : ""}[${section}]\n`
        : `${prefix && input.id === "caption" ? "，" : ""}${button.dataset.insert}`;
      if (input.value.length - input.selectionEnd + input.selectionStart + text.length > input.maxLength) {
        input.setCustomValidity("插入后将超过字数限制。");
        input.reportValidity();
        input.setCustomValidity("");
        return;
      }
      input.setRangeText(text, input.selectionStart, input.selectionEnd, "end");
      input.focus();
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
  }

  const roles = $("#roles"), scripts = $("#scripts");
  function lines() {
    const people = [...roles.children].map(row => ({
      name: row.children[0].value.trim(), description: row.children[1].value.trim(),
    }));
    const script = [...scripts.children].map(row => {
      const speaker = row.querySelector("select");
      const text = row.children[1].value.trim();
      if (speaker.value) return { speaker: speaker.selectedOptions[0].textContent, text };
      return { text: text && !/^\[.*\]$/u.test(text) ? `[${text}]` : text };
    });
    return { ...(people.length && { roles: people }), ...(script.length && { scripts: script }) };
  }
  function update(refreshRoles = true) {
    if (refreshRoles) {
      for (const select of scripts.querySelectorAll("select")) {
        const selected = select.value;
        select.replaceChildren(new Option("音效", ""));
        for (const row of roles.children) select.add(new Option(row.children[0].value.trim() || "未命名", row.id));
        select.value = selected;
        select.closest(".lines > div").querySelector("input").placeholder = selected ? "角色台词" : "例如：窗外的风声";
      }
    }
    const draft = lines();
    for (const [target, rows, max] of [["role", draft.roles, 500], ["line", draft.scripts, 1000]]) {
      const size = (rows ?? []).reduce((sum, row) => sum + Object.values(row).join("").length, 0);
      const count = $(`#${target}-count`);
      count.textContent = `${size} / ${max}`;
      count.classList.toggle("over", size > max);
    }
  }
  function addRow(person) {
    const row = document.createElement("div");
    row.id = `row-${crypto.randomUUID()}`;
    const who = document.createElement(person ? "input" : "select");
    if (person) { who.placeholder = "角色名"; who.maxLength = 500; }
    who.setAttribute("aria-label", person ? "角色名" : "台词角色或音效");
    const content = document.createElement("input");
    content.placeholder = person ? "声音描述" : "台词或音效";
    content.setAttribute("aria-label", content.placeholder);
    content.maxLength = person ? 500 : 1000;
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "icon-button";
    remove.setAttribute("aria-label", person ? "移除角色" : "移除此行");
    remove.dataset.tip = "";
    remove.append(icon("X"));
    remove.addEventListener("click", () => {
      if (person && [...scripts.querySelectorAll("select")].some(item => item.value === row.id)) {
        who.setCustomValidity("该角色仍有台词，请先修改台词的角色。");
        who.reportValidity();
        who.setCustomValidity("");
        return;
      }
      const neighbor = row.nextElementSibling ?? row.previousElementSibling;
      row.remove();
      update();
      $("#script-editor").dispatchEvent(new Event("rows-removed"));
      const add = person ? $("#add-role") : $("#add-line");
      const next = $("#script-editor").hidden ? $("#audio-source") : neighbor?.querySelector("input, select") ?? add;
      next.focus();
    });
    row.append(who, content, remove);
    if (!person) assistant.line(content, row, who, () => {
      const index = [...scripts.children].indexOf(row);
      const used = lines().scripts.reduce((sum, line, i) =>
        sum + (line.speaker?.length ?? 0) + (i === index ? 0 : line.text.length), 0);
      return Math.max(0, 1000 - used - (who.value ? 0 : 2));
    });
    if (!person) decorateSelect(who);
    (person ? roles : scripts).append(row);
    update();
    who.focus();
  }
  $("#add-role").addEventListener("click", () => addRow(true));
  $("#add-line").addEventListener("click", () => addRow(false));
  $("#script-editor").addEventListener("input", ({ target }) => {
    if (target.matches("select"))
      target.closest(".lines > div").querySelector("input").placeholder = target.value ? "角色台词" : "例如：窗外的风声";
    update(target.matches("#roles input:first-child"));
  });
  update();
  return lines;
}

function createShelf(panel, notify) {
  const find = selector => panel.querySelector(selector);
  const player = createPlayer(find(".track-player"), message => notify(message, true));
  let tracks = [];
  function show(track) {
    find(".result-empty").hidden = Boolean(track);
    find(".track").hidden = !track;
    player.load(track);
    find("h4").textContent = track?.title ?? "";
    find("h4").scrollTop = 0;
    find(".result-meta").textContent = track ? `${track.source} · ${track.time} · ${(track.bytes / 1024).toFixed(1)} KB` : "";
    find("details").hidden = !track?.lyrics;
    find("pre").textContent = track?.lyrics ?? "";
    find("pre").scrollTop = 0;
    const link = find("a");
    if (track) {
      link.href = track.audioUrl;
      link.download = track.filename;
    } else link.removeAttribute("href");
    find(".takes").hidden = tracks.length < 2;
    find(".takes div").replaceChildren(...tracks.map(item => {
      const button = document.createElement("button");
      const title = document.createElement("span");
      title.textContent = item.title;
      button.dataset.tip = item.title;
      button.setAttribute("aria-pressed", String(item === track));
      button.append(icon(item.icon), title, item.time);
      button.addEventListener("click", () => {
        show(item);
        find(".takes [aria-pressed=true]").focus({ preventScroll: true });
      });
      return button;
    }));
  }
  function release(track) {
    if (track.broker) URL.revokeObjectURL(track.audioUrl);
  }
  return {
    add(track) {
      tracks.unshift(track);
      if (tracks.length > 5) release(tracks.pop());
      show(track);
    },
    clear(broker) {
      const removed = tracks.filter(item => broker === undefined || item.broker === broker);
      if (!removed.length) return;
      tracks = tracks.filter(item => !removed.includes(item));
      show(tracks[0]);
      removed.forEach(release);
    },
  };
}

export function createWorkbench(bridge, api) {
  const assistant = createAssistant(bridge);
  const lines = initEditor(assistant);
  let retired = false;
  async function permissions() {
    if (!bridge || retired || bridge.version !== 1 ||
      !["context", "invoke", "cancel", "subscribe"].every(key => typeof bridge[key] === "function")) return [];
    try {
      const result = await bridge.context();
      if (result?.ok === true && result.value?.version === 1 && Array.isArray(result.value.permissions))
        return result.value.permissions;
    } catch { /* Missing context must not select a different account. */ }
    return [];
  }
  const pages = Object.keys(creationModels).map(kind => createPage(kind, bridge, api, permissions, lines));
  let unsubscribe;
  if (typeof bridge?.subscribe === "function") {
    unsubscribe = bridge.subscribe(event => {
      if (event?.status !== "invalidated") return;
      retired = true;
      assistant.retire();
      pages.forEach(page => page.reset(true));
    });
  }
  const reset = () => pages.forEach(page => page.reset());
  window.addEventListener("pagehide", () => { unsubscribe?.(); assistant.retire(); reset(); }, { once: true });
  return {
    reset,
    async configure(status) {
      const available = await permissions();
      assistant.configure(available);
      pages.forEach(page => page.configure(status, retired ? [] : available));
    },
  };
}

function createPage(kind, bridge, api, permissions, lines) {
  const form = $(`#${kind}-form`), source = $(`#${kind}-source`), nav = $(`#nav-${kind}`);
  form.append($("#creation-actions").content.cloneNode(true));
  form.parentElement.append($("#creation-result").content.cloneNode(true));
  const find = selector => form.querySelector(selector);
  const submit = find("[type=submit]"), stop = find(".stop"), poll = find(".poll"), follow = find(".follow");
  const leave = find(".leave"), confirmation = find(".leave-confirm"), keep = find(".keep");
  const task = find(".task"), notice = find(".connection-notice");
  const stage = task.querySelector("strong"), clock = task.querySelector("time"), info = task.querySelector("small");
  stage.id = `${kind}-stage`;
  find(".status").id = `${kind}-status`;
  task.setAttribute("aria-labelledby", stage.id);
  task.setAttribute("role", "group");
  const model = creationModels[kind], permission = `model.${kind}`;
  const music = kind === "music";
  const broker = () => source.value === "dfsc";
  const shelf = createShelf(form.nextElementSibling, notify);
  const pixels = generationPixels(form);
  let status, grant, current, ticker, invalid;
  if (bridge) {
    source.add(new Option("DFSC Broker", "dfsc"));
    source.value = "dfsc";
  } else source.closest("label").hidden = true;

  function notify(message, error = false) {
    if (invalid) {
      invalid.removeAttribute("aria-invalid");
      invalid.removeAttribute("aria-describedby");
      invalid = undefined;
      form.append(find(".status"));
    }
    find(".status").textContent = message;
    find(".status").classList.toggle("error", error);
    find(".status").classList.toggle("ok", Boolean(message) && !error);
  }
  function showInputError(message) {
    notify(message, true);
    const rows = [...form.querySelectorAll(".lines input")];
    const blank = rows.find(input => !input.value.trim());
    const inScript = !music && rows.length && !broker() && (blank || form.querySelector(".over") || $("#roles").childElementCount);
    if (inScript) $("#script-editor").open = true;
    const target = music ? $("#caption") : broker() && rows.length ? source
      : inScript ? blank ?? $("#script-editor summary") : $("#instruction");
    invalid = target;
    target.setAttribute("aria-invalid", "true");
    target.setAttribute("aria-describedby", `${kind}-status`);
    const status = find(".status");
    if (inScript) $("#script-editor summary").after(status);
    else form.prepend(status);
    target.focus();
    if (!inScript) status.scrollIntoView({ block: "nearest" });
  }
  function route() {
    return broker() ? "DFSC Broker" : `独立 API · ${status?.mode === "stepplan" ? "Step Plan" : "开放平台 / 网关"}`;
  }
  function render() {
    const host = broker();
    const blocked = host ? grant === "denied" ? "DFSC 已拒绝此权限。" : !grant ? "当前宿主未开放此能力。" : ""
      : status?.configured && status.connection ? "" : "独立 API 尚未配置。";
    notice.hidden = !blocked;
    notice.querySelector("p").textContent = blocked;
    notice.querySelector("button").hidden = host;
    const focused = document.activeElement;
    const fromTask = task.contains(focused) || focused === submit;
    source.disabled = !bridge || Boolean(current);
    if (!music) {
      $("#script-editor").hidden = host && !$("#roles").childElementCount && !$("#scripts").childElementCount;
      $("#script-note").hidden = !host;
    }
    find(".cost").textContent = `${route()} · ${model} · 可能计费`;
    submit.disabled = Boolean(current || blocked);
    submit.querySelector("span").textContent = current ? (current.job ? "任务已提交" : "正在处理…")
      : !music ? "生成场景音频" : $("#instrumental").checked ? "生成纯音乐" : "生成歌曲";
    task.hidden = !current;
    nav.classList.toggle("in-progress", Boolean(current));
    if (current) renderTask();
    else {
      setText(stage, "");
      task.classList.remove("needs-action");
      nav.classList.remove("needs-action");
    }
    if (fromTask && (focused.matches(":disabled") || focused.closest("[hidden]"))) {
      (current ? task : submit.disabled ? source : submit).focus({ preventScroll: true });
    }
    if (current && document.activeElement === task && task.getBoundingClientRect().top >= 0)
      task.scrollIntoView({ block: "nearest" });
  }
  function renderClock() {
    const left = Math.max(0, Math.ceil((current.next - Date.now()) / 1000));
    setText(clock, elapsed(Date.now() - current.start));
    setText(info, current.job
      ? `任务 ${current.job.slice(0, 8)} · ${current.auto ? `${left} 秒后查询` : "仅跟踪原任务"}` : "取消后仍可能计费");
    if (!poll.hidden) {
      const disabled = !current.auto && left > 0;
      if (poll.disabled !== disabled) poll.disabled = disabled;
      setText(poll, current.auto ? "暂停查询" : left ? `${left} 秒后可查` : "查询进度");
    }
  }
  function renderTask() {
    const busy = Boolean(current.request || current.authorizing);
    const pending = Boolean(current.job);
    const manual = pending && !busy && !current.auto;
    const phase = pending ? current.running ? "running" : "queued" : music ? "submitting" : "waiting";
    const message = current.request?.cancelled ? "正在取消请求…" : !pending ? current.broker ? "等待 DFSC 确认或返回…" : "正在提交…"
      : current.authorizing ? "正在申请持续授权…" : busy ? "正在查询…"
        : current.auto ? (current.running ? "生成中" : "等待结果") : current.confirming ? "结束跟踪？" : "等待手动查询";
    pixels.show(phase, Boolean(manual || current.request?.cancelled));
    setText(stage, message);
    info.title = current.job ?? "";
    nav.classList.toggle("needs-action", manual);
    task.classList.toggle("needs-action", Boolean(current.confirming));
    stop.hidden = !current.request;
    stop.disabled = Boolean(current.request?.cancelled);
    confirmation.hidden = !current.confirming;
    leave.hidden = !pending || busy || current.auto || current.confirming;
    poll.hidden = !pending || busy || current.confirming;
    follow.hidden = !pending || busy || !current.broker || current.auto || current.confirming || current.authorized ||
      grant === "granted" || typeof bridge.requestPermission !== "function";
    renderClock();
  }
  function input() {
    if (music) {
      const instrumental = $("#instrumental").checked, lyrics = $("#lyrics").value.trim();
      return musicInput({ caption: $("#caption").value, instrumental, ...(!instrumental && lyrics && { lyrics }) });
    }
    const instruction = $("#instruction").value.trim(), script = lines();
    if (broker() && (script.roles || script.scripts))
      throw new Error("草稿中有角色或剧本，DFSC 仅支持场景描述。请换回独立 API 或先移除这些行。");
    return audioInput({ ...(instruction && { instruction }), ...script }, broker());
  }
  function cancel() {
    const request = current?.request;
    if (!request || request.cancelled) return;
    request.cancelled = true;
    if (current.broker) void Promise.resolve().then(() => bridge.cancel(request.id)).catch(() => {});
    else request.controller.abort();
    render();
  }
  function finish(completed = false) {
    clearInterval(ticker);
    pixels.show(completed ? "done" : "");
    current = undefined;
    render();
  }
  function reset(host) {
    pixels.clearDone();
    if (host === true) grant = undefined;
    if (current && (host === undefined || host === current.broker)) {
      cancel();
      finish();
      notify("连接或授权已变化，已停止处理。未重新提交。", true);
    }
    shelf.clear(host);
    render();
  }
  async function run(operation, automatic = false) {
    if (current !== operation || operation.request) return;
    const request = { id: crypto.randomUUID(), controller: new AbortController() };
    operation.request = request;
    operation.auto = false;
    notify("");
    render();
    try {
      const parameters = operation.job ? { job: operation.job } : operation.input;
      let result;
      if (operation.broker) {
        if (automatic && !operation.authorized) {
          const available = await permissions();
          if (current !== operation || request.cancelled) return;
          if (available.find(item => item.permission === permission)?.state !== "granted") return;
        }
        const response = await bridge.invoke(request.id, permission, { model, parameters });
        if (current !== operation) return;
        if (request.cancelled) fail("CANCELLED");
        result = readHostResult(response, kind, operation.job);
      } else {
        result = await api(`/api/studio/${operation.job ? "query" : kind}`, {
          method: "POST", signal: request.controller.signal,
          body: JSON.stringify({ connection: operation.connection, input: parameters }),
        });
        if (current !== operation) return;
        if (request.cancelled) fail("CANCELLED");
      }
      if (result.kind === "pending") {
        if (!music || !result.job || operation.job && operation.job !== result.job) fail("PROVIDER_FAILED");
        operation.job = result.job;
        operation.running = result.status === "RUNNING";
        if (operation.broker) {
          const available = await permissions();
          if (current !== operation || request.cancelled) return;
          grant = available.find(item => item.permission === permission)?.state;
        }
        operation.auto = ++operation.rounds <= 60 && (!operation.broker || grant === "granted" || operation.authorized);
        return;
      }
      if (result.kind !== "file" || !result.audioUrl) fail("PROVIDER_FAILED");
      const title = music ? `${operation.input.instrumental ? "纯音乐" : "歌曲"} · ${operation.input.caption}`
        : operation.input.instruction ?? operation.input.scripts[0].text;
      shelf.add({ ...result, title, broker: operation.broker, source: operation.source,
        icon: !music ? "AudioLines" : operation.input.instrumental ? "Piano" : "Mic",
        lyrics: music && !operation.input.instrumental ? result.lyrics : undefined,
        filename: `${model}-${operation.start}.mp3`,
        time: new Date().toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit", second: "2-digit" }) });
      finish(true);
      notify(`生成完成 · 用时 ${elapsed(Date.now() - operation.start, true)}`);
    } catch (error) {
      if (current !== operation) return;
      const code = request.cancelled ? "CANCELLED" : error.code;
      if (code === "DENIED") operation.authorized = false;
      if (["STALE_CONTEXT", "STALE_CONFIG"].includes(code)) reset(operation.broker);
      if (!operation.job || ["MUSIC_FAILED", "STALE_CONTEXT", "STALE_CONFIG"].includes(code)) finish();
      const message = operation.broker || request.cancelled
        ? hostErrors[code] ?? "DFSC 请求未完成。" : error.message;
      notify(operation.job && current ? `${message} 已暂停，可继续查询原任务。` : message, true);
    } finally {
      if (current === operation) {
        operation.request = undefined;
        operation.next = Date.now() + queryInterval;
        render();
      }
    }
  }
  form.addEventListener("submit", event => {
    event.preventDefault();
    if (current || submit.disabled) return;
    let parameters;
    try { parameters = input(); }
    catch (error) { showInputError(error.message); return; }
    current = { input: parameters, broker: broker(), connection: status.connection, source: route(),
      start: Date.now(), next: 0, rounds: 0 };
    ticker = setInterval(() => {
      if (current?.auto && Date.now() >= current.next) void run(current, true);
      else if (current && !document.hidden && !task.closest("[hidden]")) renderClock();
    }, 500);
    void run(current);
  });
  form.addEventListener("input", () => { if (invalid) notify(""); });
  poll.addEventListener("click", () => {
    if (!current?.job || current.request || current.authorizing || current.confirming) return;
    if (current.auto) { current.auto = false; render(); }
    else if (Date.now() >= current.next) { current.rounds = 0; void run(current); }
  });
  leave.addEventListener("click", () => {
    if (!current?.job || current.request || current.authorizing || current.auto) return;
    current.confirming = true;
    renderTask();
    keep.focus({ preventScroll: true });
    task.scrollIntoView({ block: "nearest" });
  });
  function retainTask() {
    if (!current?.confirming) return;
    current.confirming = false;
    renderTask();
    leave.focus();
  }
  keep.addEventListener("click", retainTask);
  confirmation.addEventListener("keydown", event => {
    if (event.key !== "Escape" || event.defaultPrevented) return;
    event.preventDefault();
    retainTask();
  });
  find(".discard").addEventListener("click", () => {
    if (!current?.confirming) return;
    finish();
    notify("已结束本页跟踪，未取消上游任务。");
    $("#caption").focus();
  });
  follow.addEventListener("click", async () => {
    const op = current;
    if (!op?.broker || !op.job || op.request || op.auto || op.authorizing || op.confirming) return;
    op.authorizing = true;
    render();
    try {
      const response = await bridge.requestPermission(permission, model);
      if (op !== current) return;
      if (!response?.ok || response.value?.granted !== true) fail("DENIED");
      op.authorized = op.auto = true;
      op.rounds = 0;
      notify("");
    } catch {
      if (op === current) notify("未获得持续授权，仍可手动查询原任务。", true);
    } finally {
      op.authorizing = false;
      render();
    }
  });
  stop.addEventListener("click", cancel);
  source.addEventListener("change", () => { pixels.clearDone(); notify(""); render(); });
  if (music) {
    for (const option of form.querySelectorAll("[name=kind]")) option.addEventListener("change", render);
  } else {
    $("#script-editor").addEventListener("rows-removed", () => {
      if ((broker() || invalid) && !current) notify("");
      render();
    });
  }
  return {
    reset,
    configure(next, available) {
      if (status && status.connection !== next.connection) reset(false);
      status = next;
      grant = available.find(item => item.permission === permission)?.state;
      render();
    },
  };
}
