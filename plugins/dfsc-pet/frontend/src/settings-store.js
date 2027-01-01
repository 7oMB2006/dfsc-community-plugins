const KEY = 'dfsc-pet:settings:v1';
export const DEFAULT_SETTINGS = Object.freeze({
  alwaysOnTop: true, bubbles: true, idleAnimations: true, packId: 'pip', petScale: 100
});

export function normalizePetScale(value) {
  if (!Number.isFinite(value)) return DEFAULT_SETTINGS.petScale;
  return Math.max(60, Math.min(120, Math.round(value / 5) * 5));
}

export function loadSettings(storage = globalThis.localStorage) {
  try {
    const parsed = JSON.parse(storage.getItem(KEY) || '{}');
    if (parsed?.packId === 'default') parsed.packId = 'astrid';
    return { ...DEFAULT_SETTINGS, ...parsed, petScale: normalizePetScale(parsed?.petScale) };
  } catch { return { ...DEFAULT_SETTINGS }; }
}

export function saveSettings(patch, storage = globalThis.localStorage) {
  const next = { ...loadSettings(storage), ...patch };
  if (Object.hasOwn(patch, 'petScale')) next.petScale = normalizePetScale(patch.petScale);
  storage.setItem(KEY, JSON.stringify(next));
  return next;
}
