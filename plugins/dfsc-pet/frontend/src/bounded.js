// Resolve within a bounded time even when the host never settles its promise.
// The underlying operation cannot be aborted here; callers use host.cancel where available.
export function settleWithin(operation, timeoutMs, timeoutError = 'TIMEOUT') {
  const limit = Number.isFinite(timeoutMs) && timeoutMs >= 0 ? timeoutMs : 10000;
  return new Promise(resolve => {
    let settled = false;
    const finish = reply => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(reply);
    };
    const timer = setTimeout(() => finish({ok:false,error:timeoutError}), limit);
    try {
      Promise.resolve(operation()).then(finish, () => finish({ok:false,error:'UNAVAILABLE'}));
    } catch { finish({ok:false,error:'UNAVAILABLE'}); }
  });
}
