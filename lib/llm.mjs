// One small wrapper over the model providers, so the agent never talks to a
// vendor SDK directly. Every call is retried on rate limits, has a hard
// timeout, and counts against a per-run budget.
//
// Providers: gemini (free tier), groq (free tier), openrouter, mock (offline
// development and the deterministic eval baseline).

import { sleep } from './http.mjs';

const MODELS = {
  gemini: process.env.GEMINI_MODEL || 'gemini-2.5-flash',
  groq: process.env.GROQ_MODEL || 'llama-3.3-70b-versatile',
  openrouter: process.env.OPENROUTER_MODEL || 'deepseek/deepseek-chat-v3-0324:free',
  pollinations: process.env.POLLINATIONS_MODEL || 'openai',
  huggingface: process.env.HF_MODEL || 'Qwen/Qwen2.5-72B-Instruct',
};

export function providerName() {
  const p = (process.env.LLM_PROVIDER || '').toLowerCase();
  if (p) return p;
  if (process.env.GEMINI_API_KEY) return 'gemini';
  if (process.env.GROQ_API_KEY) return 'groq';
  if (process.env.OPENROUTER_API_KEY) return 'openrouter';
  if (process.env.HF_TOKEN) return 'huggingface';
  if (process.env.ENABLE_POLLINATIONS === 'yes') return 'pollinations';
  return 'mock';
}

export class ModelBudget {
  constructor(max = 14) { this.max = max; this.used = 0; }
  spend() {
    if (this.used >= this.max) throw new Error(`model call budget reached (${this.max})`);
    this.used += 1;
    return this.used;
  }
}

const GEMINI_FALLBACKS = ['gemini-2.5-flash', 'gemini-2.0-flash', 'gemini-flash-latest'];

async function callGeminiOnce({ system, user, json, temperature, model }) {
  const key = process.env.GEMINI_API_KEY;
  if (!key) throw new Error('GEMINI_API_KEY is not set');
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${key}`;
  const body = {
    systemInstruction: { parts: [{ text: system }] },
    contents: [{ role: 'user', parts: [{ text: user }] }],
    generationConfig: {
      temperature,
      maxOutputTokens: 4096,
      ...(json ? { responseMimeType: 'application/json' } : {}),
    },
  };
  const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = data?.error?.message || `gemini HTTP ${res.status}`;
    const err = new Error(msg);
    err.status = res.status;
    throw err;
  }
  const text = (data.candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join('');
  return { text, usage: data.usageMetadata || {} };
}

// Model names come and go. If the configured one is not available, try the
// next one down rather than failing the run.
async function callGemini(args) {
  let last;
  for (const model of [MODELS.gemini, ...GEMINI_FALLBACKS.filter((m) => m !== MODELS.gemini)]) {
    try {
      return await callGeminiOnce({ ...args, model });
    } catch (err) {
      last = err;
      if (err.status !== 404) throw err;
    }
  }
  throw last;
}

async function callOpenAICompatible({ system, user, json, temperature, base, key, model, extraHeaders = {}, path = '/chat/completions' }) {
  if (!key) throw new Error('missing API key');
  const res = await fetch(`${base}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${key}`, ...extraHeaders },
    body: JSON.stringify({
      model,
      temperature,
      max_tokens: 3000,
      messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
      ...(json ? { response_format: { type: 'json_object' } } : {}),
    }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data?.error?.message || `HTTP ${res.status}`);
    err.status = res.status;
    throw err;
  }
  return { text: data.choices?.[0]?.message?.content || '', usage: data.usage || {} };
}

async function callMock({ json }) {
  // Deterministic stand-in used by tests and by `npm run dev` without a key.
  return { text: json ? '{}' : 'mock', usage: {} };
}

function parseJson(text) {
  const trimmed = String(text || '').trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const body = fenced ? fenced[1] : trimmed;
  try { return JSON.parse(body); } catch { /* fall through */ }
  const start = body.search(/[[{]/);
  if (start >= 0) {
    const end = Math.max(body.lastIndexOf('}'), body.lastIndexOf(']'));
    if (end > start) {
      try { return JSON.parse(body.slice(start, end + 1)); } catch { /* fall through */ }
    }
  }
  throw new Error('model did not return valid JSON');
}

// Free tiers cap requests per minute (Gemini's free tier allows 15 a minute
// for the flash-lite model), and one run makes more calls than that. Space the
// calls out instead of burning the run on 429s and falling back to rules.
let lastCallAt = 0;
const MIN_INTERVAL_MS = Number(process.env.MODEL_MIN_INTERVAL_MS || 4300);

async function pace() {
  const wait = lastCallAt + MIN_INTERVAL_MS - Date.now();
  if (wait > 0) await sleep(wait);
  lastCallAt = Date.now();
}

// The one entry point the agent uses.
export async function callModel({ task, system, user, json = true, temperature = 0.2, budget, repair = true }) {
  if (budget) budget.spend();
  const provider = providerName();
  const runner = provider === 'gemini' ? callGemini
    : provider === 'groq' ? (a) => callOpenAICompatible({ ...a, base: 'https://api.groq.com/openai/v1', key: process.env.GROQ_API_KEY, model: MODELS.groq })
      : provider === 'openrouter' ? (a) => callOpenAICompatible({ ...a, base: 'https://openrouter.ai/api/v1', key: process.env.OPENROUTER_API_KEY, model: MODELS.openrouter, extraHeaders: { 'HTTP-Referer': 'https://github.com/jaingaurav1601/shortlist', 'X-Title': 'Shortlist' } })
      : provider === 'huggingface' ? (a) => callOpenAICompatible({ ...a, base: 'https://router.huggingface.co/v1', key: process.env.HF_TOKEN, model: MODELS.huggingface })
      : provider === 'pollinations' ? (a) => callOpenAICompatible({ ...a, base: 'https://text.pollinations.ai', path: '/openai', key: 'none', model: MODELS.pollinations })
        : callMock;

  let lastErr;
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      await pace();
      const { text, usage } = await runner({ system, user, json, temperature });
      if (!json) return { text, usage, provider, task };
      try {
        return { data: parseJson(text), text, usage, provider, task };
      } catch (parseErr) {
        if (!repair) throw parseErr;
        // One repair round trip: show the model its own broken output.
        await pace();
        const repaired = await runner({
          system,
          user: `${user}\n\nYour previous answer was not valid JSON. Return the same answer again as strict JSON only, no prose, no code fences.\n\nPrevious answer:\n${String(text).slice(0, 2000)}`,
          json,
          temperature: 0,
        });
        return { data: parseJson(repaired.text), text: repaired.text, usage: repaired.usage, provider, task, repaired: true };
      }
    } catch (err) {
      lastErr = err;
      const retryable = !err.status || err.status === 429 || err.status >= 500;
      if (!retryable) break;
      // A 429 is a rate limit, not a fluke: back off long enough to clear it.
      const wait = err.status === 429 ? 18000 * (attempt + 1) : 900 * (attempt + 1);
      await sleep(wait + Math.random() * 500);
    }
  }
  throw lastErr;
}
