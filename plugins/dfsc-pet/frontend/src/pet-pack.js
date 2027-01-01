const REQUIRED_STATES = ['idle', 'thinking', 'working', 'waiting', 'success', 'error'];
const SAFE_ID = /^[a-z0-9][a-z0-9-_]{1,63}$/;

// Directory order is the wheel order. Astrid retains her original directory.
export const PACK_DIRECTORIES = Object.freeze(['pip', 'echo', 'default', 'miso', 'tiangong', 'duck']);

export function createDialoguePicker(random = Math.random) {
  const history = new WeakMap();
  const valid = list => Array.isArray(list)
    ? [...new Set(list.filter(line => typeof line === 'string' && line.trim()))] : [];
  return (pack, state, { hour = new Date().getHours(), long = false } = {}) => {
    const regular = valid(pack.dialogue?.[state]);
    if (!regular.length) return '';
    if (!history.has(pack)) history.set(pack, new Map());
    const states = history.get(pack);
    const memory = states.get(state) ?? { bags: new Map() };
    states.set(state, memory);
    const roll = random();
    const context = long ? 'long' : hour >= 5 && hour < 10 ? 'morning'
      : hour >= 23 || hour < 5 ? 'night' : null;
    const special = roll < .03 ? 'rare' : roll < .25 ? context : null;
    const extras = special ? valid(pack.dialogueExtras?.[special]?.[state]) : [];
    const key = extras.some(line => line !== memory.last) ? special : 'regular';
    let bag = memory.bags.get(key);
    if (!bag?.length) {
      bag = key === 'regular' ? regular : extras;
      memory.bags.set(key, bag);
    }
    let index = Math.floor(random() * bag.length);
    if (bag[index] === memory.last && bag.length > 1) index = (index + 1) % bag.length;
    memory.last = bag.splice(index, 1)[0];
    return memory.last;
  };
}

export const petDialogue = createDialoguePicker();

export function validatePetPack(manifest) {
  const errors = [];
  if (!manifest || typeof manifest !== 'object') return ['manifest must be an object'];
  if (manifest.schemaVersion !== 1) errors.push('schemaVersion must be 1');
  if (!SAFE_ID.test(manifest.id || '')) errors.push('id must be 2-64 lowercase characters');
  if (!manifest.name || typeof manifest.name !== 'string') errors.push('name is required');
  if (!manifest.states || typeof manifest.states !== 'object') errors.push('states are required');
  else REQUIRED_STATES.forEach(state => {
    if (!manifest.states[state]?.animation) errors.push(`states.${state}.animation is required`);
  });
  if (!manifest.dialogue || typeof manifest.dialogue !== 'object') errors.push('dialogue is required');
  else REQUIRED_STATES.forEach(state => {
    if (!Array.isArray(manifest.dialogue[state]) || manifest.dialogue[state].some(text => typeof text !== 'string')) errors.push(`dialogue.${state} must be an array of strings`);
  });
  return errors;
}

export async function loadPetPack(url, { fetchImpl = fetch } = {}) {
  const response = await fetchImpl(url, { headers: { Accept: 'application/json' } });
  if (!response.ok) throw new Error(`Pet Pack request failed: ${response.status}`);
  const manifest = await response.json();
  const errors = validatePetPack(manifest);
  if (errors.length) throw new Error(`Invalid Pet Pack: ${errors.join('; ')}`);
  return Object.freeze(manifest);
}
