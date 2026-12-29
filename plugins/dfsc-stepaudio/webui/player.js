import { maxAudioBytes } from "./creation.js";

function formatTime(value) {
  const seconds = Math.floor(value);
  const hours = Math.floor(seconds / 3600);
  const minutes = String(Math.floor(seconds / 60) % 60);
  return `${hours ? `${hours}:${minutes.padStart(2, "0")}` : minutes}:${String(seconds % 60).padStart(2, "0")}`;
}

// Decode at low resolution just for the overview. Playback never depends on this optional step.
async function peaksFor(url) {
  const response = await fetch(url);
  if (!response.ok || Number(response.headers.get("content-length")) > maxAudioBytes) return;
  const bytes = await response.arrayBuffer();
  if (bytes.byteLength > maxAudioBytes) return;
  const buffer = await new OfflineAudioContext(1, 1, 8000).decodeAudioData(bytes);
  const samples = buffer.getChannelData(0);
  const peaks = new Float32Array(128);
  for (let i = 0; i < samples.length; i++) {
    const slot = Math.floor(i * peaks.length / samples.length);
    peaks[slot] = Math.max(peaks[slot], Math.abs(samples[i]));
  }
  const maximum = Math.max(.001, ...peaks);
  return peaks.map(value => value / maximum);
}

export function createPlayer(root, onError) {
  const base = document.querySelector("#synth-player");
  if (root !== base) {
    const clone = base.cloneNode(true);
    for (const node of clone.querySelectorAll("[id]")) node.removeAttribute("id");
    root.replaceChildren(...clone.childNodes);
  }
  const find = selector => root.querySelector(selector);
  const audio = find("audio"), canvas = find("canvas"), controls = find(".audio-player");
  const play = find(".audio-play"), mute = find(".audio-icon");
  const seek = find(".audio-seek"), volume = find(".audio-volume");
  const [current, end] = controls.querySelectorAll(".audio-time");
  let peaks, version = 0;

  function progress() {
    const duration = Number.isFinite(audio.duration) ? audio.duration : 0;
    const fraction = duration ? audio.currentTime / duration : 0;
    current.textContent = formatTime(audio.currentTime);
    end.textContent = formatTime(duration);
    seek.disabled = !duration;
    seek.value = String(Math.round(fraction * 1000));
    seek.style.setProperty("--range-progress", `${fraction * 100}%`);
    seek.setAttribute("aria-valuetext", duration ? `${current.textContent} / ${end.textContent}` : "音频加载中");
    if (!peaks) return;
    const ctx = canvas.getContext("2d");
    const css = getComputedStyle(root);
    const active = css.getPropertyValue("--accent"), idle = css.getPropertyValue("--wave");
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    const step = canvas.width / peaks.length;
    peaks.forEach((value, i) => {
      const height = Math.max(4, Math.round(value * canvas.height));
      ctx.fillStyle = i / peaks.length < fraction ? active : idle;
      ctx.fillRect(Math.round(i * step), (canvas.height - height) / 2, 4, height);
    });
  }
  function playback() {
    const playing = !audio.paused && !audio.ended;
    controls.dataset.playing = String(playing);
    play.setAttribute("aria-label", playing ? "暂停音频" : "播放音频");
  }
  function updateVolume() {
    const muted = audio.muted || !audio.volume;
    controls.dataset.muted = String(muted);
    mute.setAttribute("aria-label", muted ? "取消静音" : "静音");
    volume.value = String(audio.volume);
    volume.style.setProperty("--range-progress", `${audio.volume * 100}%`);
    volume.setAttribute("aria-valuetext", `${Math.round(audio.volume * 100)}%`);
  }
  play.addEventListener("click", async () => {
    if (!audio.getAttribute("src")) return;
    try {
      if (audio.paused) await audio.play();
      else audio.pause();
    } catch { onError("音频播放失败，请下载后试听。"); }
  });
  seek.addEventListener("input", () => {
    if (!Number.isFinite(audio.duration)) return;
    audio.currentTime = Number(seek.value) / 1000 * audio.duration;
    progress();
  });
  mute.addEventListener("click", () => {
    if (!audio.volume) { audio.volume = 1; audio.muted = false; }
    else audio.muted = !audio.muted;
  });
  volume.addEventListener("input", () => {
    audio.volume = Number(volume.value);
    if (audio.volume) audio.muted = false;
  });
  for (const event of ["loadedmetadata", "durationchange", "timeupdate"]) audio.addEventListener(event, progress);
  for (const event of ["play", "pause", "ended"]) audio.addEventListener(event, playback);
  audio.addEventListener("volumechange", updateVolume);
  audio.addEventListener("error", () => {
    if (audio.getAttribute("src")) onError("音频不可播放或已过期，请检查下载文件。");
  });
  playback();
  updateVolume();
  return {
    load(result) {
      const revision = ++version;
      audio.pause();
      canvas.hidden = true;
      peaks = undefined;
      if (result) audio.src = result.audioUrl;
      else audio.removeAttribute("src");
      audio.load();
      progress();
      playback();
      if (!result || !result.bytes || result.bytes > maxAudioBytes) return;
      void peaksFor(result.audioUrl).then(values => {
        if (!values || revision !== version) return;
        peaks = values;
        canvas.hidden = false;
        progress();
      }).catch(() => {});
    },
  };
}
