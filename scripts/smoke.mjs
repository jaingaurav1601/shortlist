// One-screen check that the configured model answers in the shape the agent
// needs. Run this the moment a key is set, before touching the live app:
//   LLM_PROVIDER=gemini GEMINI_API_KEY=... node scripts/smoke.mjs

import { providerName, callModel } from '../lib/llm.mjs';
import { screenPrompt } from '../lib/screen.mjs';
import { heuristicScreen } from '../lib/heuristic.mjs';

const job = {
  id: 'smoke1',
  title: 'Machine Learning Engineer',
  company: 'Sarva AI',
  location: 'Bengaluru, India',
  description: 'We are hiring an ML engineer with 2-4 years of experience to own document extraction models end to end: training, evaluation and serving. Python and PyTorch required, FastAPI for serving.',
  tags: [],
  salary: '',
  source: 'smoke',
  postedAt: '',
  url: 'https://example.com/smoke',
};
const profile = 'Three years building ML systems. Python, PyTorch, FastAPI. Built document extraction and reconciliation pipelines at a startup. Bengaluru, India.';

console.log('provider:', providerName());
const started = Date.now();
const { system, user } = screenPrompt({ profile, prefs: { locations: ['bengaluru'], yearsExperience: 3 } });
const payload = [{ id: job.id, title: job.title, company: job.company, location: job.location, text: job.description }];
try {
  const res = await callModel({ task: 'smoke', system, user: user.replace('__POSTINGS__', JSON.stringify(payload)), temperature: 0.1 });
  console.log('raw keys:', Object.keys(res.data || {}));
  const first = res.data?.results?.[0];
  console.log('screening result:', JSON.stringify(first));
  const ok = first && ['apply', 'skip', 'ask'].includes(first.verdict) && Number.isFinite(Number(first.fit));
  console.log(ok ? `SMOKE OK in ${Date.now() - started} ms` : 'SMOKE FAILED: response did not match the schema');
  process.exit(ok ? 0 : 1);
} catch (err) {
  console.log('SMOKE FAILED:', err.message);
  console.log('fallback would score it as:', JSON.stringify(heuristicScreen([job], profile, { locations: ['bengaluru'] })[0]));
  process.exit(1);
}
