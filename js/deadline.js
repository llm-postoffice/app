// A deadline for requests: fetch has none of its own, so a request without an answer would block a sync or a submission
// for good. The answer counts when the headers and, unless the caller reads it itself, the body are there, each within the
// deadline. Only a missed deadline is tried again; whether a write may be repeated is the caller's decision (senden.js).

export const DEADLINE_MS = 30_000;
export const TRIES = 3;
const UPLOAD_BYTES_PER_MS = 20;   // a large upload gets more time, so that a slow line does not abort it over and over

export class DeadlineError extends Error {
  constructor(ms) {
    super(`no answer within ${ms} ms`);
    this.name = 'DeadlineError';
  }
}

/** One fetch that gives up after the deadline and aborts the request; `init.signal` still aborts it at once. */
export async function fetchWithDeadline(fetch, url, init = {}, { ms = DEADLINE_MS, readBody = true } = {}) {
  const limit = ms + Math.floor((init.body?.length ?? 0) / UPLOAD_BYTES_PER_MS);
  const own = new AbortController();
  const outer = init.signal;
  const stop = () => own.abort();
  outer?.addEventListener('abort', stop, { once: true });
  if (outer?.aborted) stop();
  const within = (promise) => new Promise((resolve, reject) => {
    const timer = setTimeout(() => { reject(new DeadlineError(limit)); own.abort(); }, limit);
    promise.then((x) => { clearTimeout(timer); resolve(x); }, (e) => { clearTimeout(timer); reject(e); });
  });
  try {
    const res = await within(fetch(url, { ...init, signal: own.signal }));
    if (!readBody || typeof res.json !== 'function' || res.status === 204 || res.status === 304) return res;
    let data;
    let failed = null;
    try { data = await within(res.json()); } catch (e) {
      if (e instanceof DeadlineError || outer?.aborted) throw e;
      failed = e;   // not JSON: the caller learns that when it reads the body, as with fetch
    }
    return { ok: res.ok, status: res.status, headers: res.headers, json: async () => { if (failed) throw failed; return data; } };
  } finally {
    outer?.removeEventListener('abort', stop);
  }
}

/** Calls `run` until it does not miss its deadline, at most `tries` times; `onRetry(attempt, tries)` before each repeat. */
export async function withRetries(run, { tries = TRIES, onRetry = () => {} } = {}) {
  for (let attempt = 1; ; attempt++) {
    try { return await run(); } catch (e) {
      if (!(e instanceof DeadlineError) || attempt >= tries) throw e;
      await onRetry(attempt + 1, tries);
    }
  }
}
