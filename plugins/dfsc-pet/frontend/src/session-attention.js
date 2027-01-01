import { HOST_STATES } from './pet-runtime.js';

const priority = { idle:0, success:1, thinking:2, working:3, waiting:4, error:5 };

export function sessionsSnapshot(value) {
  if (typeof value?.connected !== 'boolean' || !HOST_STATES.includes(value.state) || !Array.isArray(value.sessions)) return;
  const seen = new Set();
  const sessions = [];
  for (const row of value.sessions) {
    const key = row?.key;
    if (typeof key !== 'string' || !key || key.length > 128 || seen.has(key)
        || typeof row.active !== 'boolean' || !HOST_STATES.includes(row.state)) return;
    seen.add(key);
    sessions.push({ key, active:row.active, state:row.state });
  }
  return { connected:value.connected, state:value.connected ? value.state : 'idle', sessions };
}

export function createSessionAttention() {
  let mode, snapshot, pinned, lost;
  function reset() {
    mode = 'smart';
    snapshot = pinned = undefined;
    lost = false;
  }
  reset();
  const current = () => snapshot?.connected ? snapshot.sessions.find(row => row.active) : undefined;
  function update(next) {
    snapshot = next;
    if (pinned && !snapshot.sessions.some(row => row.key === pinned)) {
      pinned = undefined;
      lost = true;
    }
  }
  function select(next) {
    const key = next === 'pin' ? current()?.key : undefined;
    if (next === 'pin' && !key) return false;
    pinned = key;
    lost = false;
    mode = next;
    return true;
  }
  function summary() {
    let attention = 0, running = 0, smart = 'idle', fixed = 'idle';
    for (const row of snapshot?.sessions ?? []) {
      if (row.state === 'error' || row.state === 'waiting') attention++;
      if (row.state === 'thinking' || row.state === 'working') running++;
      if (priority[row.state] > priority[smart]) smart = row.state;
      if (row.key === pinned) fixed = row.state;
    }
    const state = mode === 'smart' ? smart : mode === 'pin' ? fixed : snapshot?.state ?? 'idle';
    return { mode, canPin:!!current(), lost, state, attention, running };
  }
  return { reset, update, select, summary };
}
