const STATE_BY_EVENT = {
  'session.started': 'thinking',
  started: 'thinking',
  thinking: 'thinking',
  'agent.thinking': 'thinking',
  'tool.started': 'working',
  'tool.completed': 'working',
  'input.required': 'waiting',
  'session.completed': 'success',
  completed: 'success',
  'session.failed': 'error',
  failed: 'error'
};
const PRIORITY = { idle: 0, success: 1, thinking: 2, working: 3, waiting: 4, error: 5 };

export function normalizeAgentEvent(event = {}) {
  const type = event.type || event.event;
  const state = STATE_BY_EVENT[type];
  if (!state) return null;
  return { type, state, sessionId: event.sessionId || event.session_id || 'default', detail: event.message || event.toolName || '' };
}

export class SessionAggregator {
  #sessions = new Map();
  #listeners = new Set();
  accept(rawEvent) {
    const event = normalizeAgentEvent(rawEvent);
    if (!event) return null;
    this.#sessions.set(event.sessionId, { ...event, updatedAt: Date.now() });
    const summary = this.summary();
    this.#listeners.forEach(listener => listener(summary, event));
    return summary;
  }
  summary() {
    const sessions = [...this.#sessions.values()];
    const highest = sessions.reduce((winner, item) => PRIORITY[item.state] > PRIORITY[winner.state] ? item : winner, { state: 'idle' });
    return { state: highest.state, focusSessionId: highest.sessionId === 'default' && !sessions.length ? null : highest.sessionId, total: sessions.length, running: sessions.filter(s => ['thinking', 'working'].includes(s.state)).length, waiting: sessions.filter(s => s.state === 'waiting').length, errors: sessions.filter(s => s.state === 'error').length, sessions };
  }
  subscribe(listener) { this.#listeners.add(listener); return () => this.#listeners.delete(listener); }
  clear(sessionId) { this.#sessions.delete(sessionId); return this.summary(); }
}
