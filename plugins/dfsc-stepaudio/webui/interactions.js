export function setText(element, value) {
  if (element.textContent !== value) element.textContent = value;
}

export function elapsed(milliseconds, finished = false) {
  const seconds = Math.max(0, Math.floor(milliseconds / 1000));
  if (finished && !seconds) return "不到 1 秒";
  const hours = Math.floor(seconds / 3600);
  const mm = Math.floor(seconds / 60) % 60;
  const pad = n => String(n).padStart(2, "0");
  if (hours) return `${hours}:${pad(mm)}:${pad(seconds % 60)}`;
  return seconds >= 60 ? `${mm}:${pad(seconds % 60)}` : `${seconds} 秒`;
}

// Only the label is live. The clock and the decorative matrix are its siblings.
export function working(label, phase, message) {
  let matrix = label.previousElementSibling;
  if (!matrix?.classList.contains("matrix")) {
    matrix = document.createElement("span");
    matrix.className = "matrix";
    matrix.setAttribute("aria-hidden", "true");
    for (const position of [0, 1, 2, 7, 8, 3, 6, 5, 4]) {
      const dot = document.createElement("i");
      dot.style.setProperty("--position", position);
      matrix.append(dot);
    }
    label.before(matrix);
  }
  if (matrix.dataset.phase !== phase) {
    matrix.dataset.phase = phase;
    matrix.hidden = !phase;
  }
  setText(label, message);
}

// These are visual milestones, not time estimates or provider percentages.
const densities = { submitting: .32, waiting: .46, queued: .54, running: .68, received: .78, saving: .86, done: 1 };

export function generationPixels(form) {
  const canvas = document.createElement("canvas");
  canvas.className = "generation-pixels";
  canvas.hidden = true;
  canvas.setAttribute("aria-hidden", "true");
  form.querySelector("[type=submit]").after(canvas);
  const ctx = canvas.getContext("2d");
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  let phase = "", paused = false, fill = 0, time = 0, timer;

  function paint() {
    clearTimeout(timer);
    if (!phase || document.hidden || !canvas.clientWidth) return;
    const motion = !paused && !reduced.matches;
    const goal = densities[phase];
    fill = motion ? Math.min(goal, fill + (phase === "done" ? .14 : .035)) : goal;
    const moving = motion && fill < 1;
    if (moving) time += .14;
    const width = canvas.clientWidth;
    const cols = Math.floor(width / 7);
    const offset = Math.floor((width - cols * 7 + 1) / 2);
    const rows = 11;
    if (canvas.width !== width || canvas.height !== rows * 7) {
      canvas.width = width;
      canvas.height = rows * 7;
    }
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    const style = getComputedStyle(canvas);
    const ink = style.color, empty = style.getPropertyValue("--line");
    // A fixed grain keeps the wave coherent as the lit edge travels through it.
    for (let x = 0; x < cols; x++) {
      const u = (x + .5) / cols;
      const swell = Math.sin(Math.PI * u) * (.58 + .3 * Math.sin(21 * u - time) + .12 * Math.cos(x * 2));
      const height = Math.round(5 * swell);
      for (let y = 0; y < rows; y++) {
        const distance = Math.abs(y - 5);
        const grain = ((x * 31 + y * 47 + x * y * 13) % 101) / 101;
        const rank = .58 * u + .28 * grain + .14 * distance / 5;
        const edge = fill + .065 * Math.sin(time * 1.7 + x * .3 + y) * (1 - fill);
        const lit = fill === 1 || (rank < edge && x < cols - 1);
        ctx.fillStyle = lit ? ink : empty;
        ctx.globalAlpha = !lit ? .75 : distance <= height ? 1 - distance * .06 : .29 + grain * .17;
        const pad = lit ? 0 : 1;
        ctx.fillRect(offset + x * 7 + pad, y * 7 + pad, 6 - pad * 2, 6 - pad * 2);
      }
    }
    if (moving) timer = setTimeout(paint, 60);
  }

  function show(next, freeze = false) {
    if (phase === next && paused === freeze) return;
    if (!next || phase === "done") fill = time = 0;
    phase = next;
    paused = freeze;
    canvas.hidden = !phase;
    canvas.dataset.phase = phase;
    paint();
  }
  function clearDone() {
    if (phase === "done") show("");
  }
  form.addEventListener("input", clearDone);
  new ResizeObserver(paint).observe(canvas);
  document.addEventListener("visibilitychange", paint);
  reduced.addEventListener("change", paint);
  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", paint);
  return { show, clearDone };
}

function chevron() {
  return document.querySelector("#disclosure-chevron").content.cloneNode(true);
}

export function decorateSelect(select) {
  const shell = document.createElement("span");
  shell.className = "select-shell";
  select.replaceWith(shell);
  shell.append(select, chevron());
  if (!CSS.supports("appearance: base-select") || !CSS.supports("selector(::picker(select))")) return;
  if (select.id === "synth-voice") {
    // The picker itself can't paint a custom thumb reliably on Windows.
    const list = document.createElement("div");
    list.className = "voice-options";
    list.append(...select.options);
    const button = document.createElement("button");
    button.type = "button";
    button.append(document.createElement("selectedcontent"));
    select.append(button, list);
  }
  function alignMotion() {
    const rect = select.getBoundingClientRect();
    const above = rect.top > innerHeight - rect.bottom;
    select.style.setProperty("--picker-origin", above ? "bottom" : "top");
    select.style.setProperty("--picker-offset", above ? "4px" : "-4px");
  }
  select.addEventListener("pointerdown", event => { if (event.target === select) alignMotion(); });
  select.addEventListener("keydown", event => {
    if (event.isComposing || event.defaultPrevented || event.ctrlKey || event.metaKey) return;
    if (!select.matches(":open")) return alignMotion();
    if (event.key === "Tab") {
      // Chromium consumes the first Tab to dismiss the picker and refocus the select.
      requestAnimationFrame(() => {
        if (document.activeElement !== select || select.matches(":open")) return;
        const root = select.closest("dialog") ?? document;
        const order = [...root.querySelectorAll("button, input, textarea, select, a[href], summary, [tabindex]")]
          .filter(el => el.tabIndex >= 0 && el.getClientRects().length && !el.matches(":disabled, select *, [inert] *"));
        order[order.indexOf(select) + (event.shiftKey ? -1 : 1)]?.focus();
      });
      return;
    }
    if (event.altKey || !["Home", "End", "ArrowUp", "ArrowDown"].includes(event.key)) return;
    const items = [...select.querySelectorAll("option:enabled:not([hidden])")];
    if (!items.length) return;
    event.preventDefault();
    const step = event.key === "ArrowUp" ? -1 : 1;
    const current = event.target === select ? select.selectedOptions[0] : event.target;
    const next = event.key === "Home" ? 0 : event.key === "End" ? items.length - 1
      : (items.indexOf(current) + step + items.length) % items.length;
    items[next].focus();
  });
}

function tooltips() {
  const tip = document.createElement("div");
  tip.id = "studio-tip";
  tip.setAttribute("role", "tooltip");
  const changes = new MutationObserver(position);
  let anchor, timer;
  function close() {
    clearTimeout(timer);
    changes.disconnect();
    if (anchor?.getAttribute("aria-describedby") === tip.id) anchor.removeAttribute("aria-describedby");
    tip.remove();
    anchor = null;
  }
  function position() {
    if (!anchor) return;
    if (!tip.isConnected) return close();
    const rect = anchor.getBoundingClientRect();
    const dialog = anchor.closest("dialog");
    const top = dialog ? 0 : document.querySelector(".topbar").getBoundingClientRect().bottom;
    if (!anchor.isConnected || !rect.width || rect.bottom <= top || rect.top >= innerHeight ||
        anchor.matches(":disabled, [aria-disabled=true]") || (!dialog && document.querySelector("dialog[open]"))) {
      close();
      return;
    }
    const label = anchor.getAttribute("aria-label");
    const text = anchor.dataset.tip || label;
    setText(tip, text);
    const width = tip.offsetWidth, height = tip.offsetHeight;
    const x = Math.max(8, Math.min(innerWidth - width - 8, rect.left + (rect.width - width) / 2));
    const above = rect.top - height - 7;
    const y = above >= top + 4 ? above : rect.bottom + 7;
    if (y + height > innerHeight - 4) { close(); return; }
    tip.style.left = `${Math.round(x)}px`;
    tip.style.top = `${Math.round(y)}px`;
  }
  function open(button, delay) {
    if (anchor === button || button.matches(":disabled, [aria-disabled=true]")) return;
    close();
    anchor = button;
    timer = setTimeout(() => {
      if (!button.isConnected) return close();
      (button.closest("dialog") ?? document.body).append(tip);
      if (button.dataset.tip && !button.textContent.includes(button.dataset.tip) && !button.hasAttribute("aria-describedby"))
        button.setAttribute("aria-describedby", tip.id);
      changes.observe(document.body, { subtree: true, childList: true, attributes: true,
        attributeFilter: ["aria-label", "aria-disabled", "hidden", "disabled", "open", "data-tip"] });
      position();
    }, delay);
  }
  document.addEventListener("pointerover", event => {
    const button = event.target.closest("[data-tip]");
    if (button && event.pointerType !== "touch") open(button, 340);
  });
  document.addEventListener("pointerout", event => {
    if (anchor?.contains(event.target) && !anchor.contains(event.relatedTarget)) close();
  });
  document.addEventListener("focusin", ({ target }) => {
    if (target.matches("[data-tip]:focus-visible")) open(target, 0);
  });
  document.addEventListener("focusout", ({ target }) => { if (target === anchor) close(); });
  document.addEventListener("keydown", event => {
    if (event.key === "Escape" && anchor) {
      if (tip.isConnected) event.preventDefault();
      close();
    }
  }, true);
  document.addEventListener("scroll", position, true);
  window.addEventListener("resize", position);
  window.addEventListener("blur", close);
}

// The native scrolling element owns all offsets. Only the thumb receives pointer input.
function scrollThumb(content, name) {
  const page = content === document.documentElement;
  const rail = document.createElement("div"), thumb = document.createElement("div");
  rail.className = page ? "scroll-rail page-rail" : "scroll-rail";
  thumb.className = "scroll-thumb";
  thumb.tabIndex = 0;
  thumb.setAttribute("role", "scrollbar");
  thumb.setAttribute("aria-label", name);
  thumb.setAttribute("aria-controls", content.id);
  thumb.setAttribute("aria-orientation", "vertical");
  rail.append(thumb);
  if (page) document.body.append(rail);
  else content.after(rail);
  content.classList.add("trackless");
  let travel, range, grip;
  function sync() {
    const height = rail.clientHeight;
    range = content.scrollHeight - content.clientHeight;
    const hidden = range <= 0 || !height || !content.clientHeight;
    if (thumb.hidden !== hidden) thumb.hidden = hidden;
    if (hidden) { grip = undefined; return; }
    const length = Math.min(height, page ? 72 : 44,
      Math.max(page ? 44 : 20, Math.round(height * content.clientHeight / content.scrollHeight)));
    travel = height - length;
    const progress = Math.min(1, Math.max(0, content.scrollTop / range));
    thumb.style.height = `${length}px`;
    thumb.style.transform = `translateY(${Math.round(progress * travel)}px)`;
    thumb.setAttribute("aria-valuenow", String(Math.round(progress * 100)));
  }
  thumb.addEventListener("keydown", event => {
    const step = Math.max(40, content.clientHeight - 64);
    const delta = { ArrowUp: -40, ArrowDown: 40, PageUp: -step, PageDown: step, Home: -range, End: range }[event.key];
    if (delta === undefined) return;
    event.preventDefault();
    content.scrollTop += delta;
  });
  thumb.addEventListener("pointerdown", event => {
    if (event.button || !event.isPrimary || !travel) return;
    grip = event.clientY - thumb.getBoundingClientRect().top;
    thumb.setPointerCapture(event.pointerId);
  });
  thumb.addEventListener("pointermove", event => {
    if (grip === undefined || !travel || !thumb.hasPointerCapture(event.pointerId)) return;
    content.scrollTop = (event.clientY - rail.getBoundingClientRect().top - grip) * range / travel;
  });
  for (const event of ["lostpointercapture", "pointercancel", "pointerup"])
    thumb.addEventListener(event, () => { grip = undefined; });
  if (!page) {
    thumb.addEventListener("wheel", event => {
      if (event.ctrlKey || !event.deltaY) return;
      const before = content.scrollTop;
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? content.clientHeight : 1;
      content.scrollTop += event.deltaY * unit;
      if (content.scrollTop !== before) event.preventDefault();
    }, { passive: false });
    new MutationObserver(sync).observe(content, { childList: true, characterData: true, subtree: true });
  }
  (page ? document : content).addEventListener("scroll", sync, { passive: true });
  const observer = new ResizeObserver(sync);
  observer.observe(page ? document.body : content);
  observer.observe(rail);
  sync();
}

export function mountInteractions() {
  const root = document.documentElement, header = document.querySelector(".topbar");
  new ResizeObserver(() => root.style.setProperty("--header-height", `${header.offsetHeight}px`)).observe(header);
  const visibility = () => root.classList.toggle("background", document.hidden);
  document.addEventListener("visibilitychange", visibility);
  visibility();
  document.addEventListener("focusin", ({ target }) => {
    if (target.closest("dialog, option") || !target.matches(":focus-visible")) return;
    requestAnimationFrame(() => {
      if (document.activeElement !== target || target.classList.contains("scroll-thumb")) return;
      const rect = target.getBoundingClientRect();
      if (rect.top < header.offsetHeight + 4 || rect.bottom > innerHeight - 4)
        target.scrollIntoView({ block: "nearest" });
    });
  });
  tooltips();
  for (const select of document.querySelectorAll("select:not([multiple])")) decorateSelect(select);
  for (const summary of document.querySelectorAll("summary")) {
    summary.prepend(chevron());
    const details = summary.parentElement;
    details.addEventListener("keydown", event => {
      if (!details.open || event.key !== "Escape" || event.defaultPrevented || event.isComposing ||
          event.target.matches("select, option")) return;
      event.preventDefault();
      summary.focus();
      details.open = false;
    });
  }
  scrollThumb(root, "工作台滚动位置");
  for (const track of document.querySelectorAll(".track")) {
    const panel = track.closest("[role=tabpanel]").id;
    for (const [tag, name] of [["h4", "作品标题"], ["pre", "返回的歌词"]]) {
      const content = track.querySelector(tag);
      content.id = `${panel}-${tag}`;
      const wrap = document.createElement("div");
      wrap.className = "scroll-area";
      content.replaceWith(wrap);
      wrap.append(content);
      scrollThumb(content, name);
    }
  }
}
