import { settleWithin } from './bounded.js';

export function validHost(host) {
  return host?.version === 1 && typeof host.context === 'function'
    && typeof host.subscribe === 'function' && typeof host.invoke === 'function'
    && typeof host.cancel === 'function';
}

export async function permissionState(host, permission, {contextTimeoutMs = 10000} = {}) {
  if (!validHost(host)) return undefined;
  try {
    const reply = await settleWithin(() => host.context(), contextTimeoutMs);
    if (reply?.ok !== true || reply.value?.version !== 1 || !Array.isArray(reply.value.permissions)) return undefined;
    return reply.value.permissions.find(item => item?.permission === permission)?.state;
  } catch { return undefined; }
}

// Declarations permit asking; they do not grant access. This only controls UI visibility.
export async function supportsPermission(host, permission, options) {
  const state = await permissionState(host, permission, options);
  return state !== undefined && state !== 'denied';
}
