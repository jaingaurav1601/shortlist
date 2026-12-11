// Small fetch helpers: every outbound call gets a timeout, and the ones that
// matter get bounded retries. Nothing here retries forever.

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const UA = 'shortlist-agent/1.0 (personal job-hunt agent; +https://github.com/jaingaurav1601/shortlist)';

export async function fetchWithTimeout(url, opts = {}, ms = 12000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  try {
    return await fetch(url, {
      redirect: 'follow',
      ...opts,
      signal: ctrl.signal,
      headers: { 'user-agent': UA, ...(opts.headers || {}) },
    });
  } finally {
    clearTimeout(timer);
  }
}

export class ToolError extends Error {
  constructor(message, { fatal = false, status = 0 } = {}) {
    super(message);
    this.name = 'ToolError';
    this.fatal = fatal; // fatal = retrying this same call cannot help
    this.status = status;
  }
}

export async function getJson(url, { attempts = 3, timeoutMs = 12000 } = {}) {
  let last;
  for (let i = 0; i < attempts; i++) {
    try {
      const res = await fetchWithTimeout(url, {}, timeoutMs);
      if (res.status === 429 || res.status >= 500) {
        throw new ToolError(`HTTP ${res.status}`, { status: res.status });
      }
      if (!res.ok) throw new ToolError(`HTTP ${res.status}`, { status: res.status, fatal: true });
      return await res.json();
    } catch (err) {
      last = err;
      if (err.fatal) break;
      await sleep(400 * (i + 1) + Math.random() * 250);
    }
  }
  throw last instanceof ToolError ? last : new ToolError(String(last && last.message ? last.message : last));
}

export async function getText(url, { attempts = 2, timeoutMs = 10000 } = {}) {
  let last;
  for (let i = 0; i < attempts; i++) {
    try {
      const res = await fetchWithTimeout(url, {}, timeoutMs);
      if (res.status === 429 || res.status >= 500) throw new ToolError(`HTTP ${res.status}`, { status: res.status });
      return { status: res.status, ok: res.ok, finalUrl: res.url, text: res.ok ? await res.text() : '' };
    } catch (err) {
      last = err;
      if (err.fatal) break;
      await sleep(300 * (i + 1));
    }
  }
  throw last instanceof ToolError ? last : new ToolError(String(last));
}
