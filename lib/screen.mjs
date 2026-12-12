// The screening step on its own, so the eval harness and the agent run the
// exact same prompt and the exact same validation.

import { clip } from './text.mjs';
import { heuristicScreen } from './heuristic.mjs';
import { callModel } from './llm.mjs';

export function screenPrompt({ profile, prefs }) {
  const system = `You screen job postings for one person. Judge eligibility FIRST, then fit. Most tools get this backwards and waste the person's week.

For each posting decide:
1. Eligibility: is there a hard blocker in the text? Work authorisation or a required country of residence, years of experience clearly above theirs, a mandatory stack they do not have, a licence or degree they do not hold. Only use what the posting says. If the posting is silent, it is not a blocker.
   Location: remote-from-India counts. Treat a posting as eligible when it says worldwide, anywhere, global, APAC, Asia, IST-friendly, "remote" with no country restriction, or names a city in India. Treat it as a blocker only when it names a country or region that excludes India (US only, Canada, EMEA, Europe, UK, LATAM, Australia, Japan, Singapore, and similar). Do not reject a role just because it is remote, and do not reject it because the company is American: only the location rule in the text matters.
2. Fit: 0-100, how well the actual work matches what this person has done.
3. verdict: "apply" when eligible and fit >= 45, "skip" when there is a blocker or poor fit, "ask" when the posting is genuinely ambiguous about something that decides it.

Ground every judgement in the posting text. For any skip, quote the exact phrase that killed it. Never invent requirements that are not in the text. Never assume the person has something the profile does not show.

Return JSON: {"results":[{"id":"<posting id>","verdict":"apply|skip|ask","eligibility_pass":true|false,"eligibility_reason":"short, cites the blocker or says none found","quote":"exact phrase from the posting, or empty string","fit":0-100,"why_fit":["up to 3 short bullets grounded in the profile"],"gaps":["up to 3 things the person should address"],"confidence":"low|medium|high"}]}
Return one entry per posting id you were given, in the same order.`;

  const user = `The person:
${clip(profile, 3000)}

Preferences: ${JSON.stringify(prefs || {})}

Postings to screen (JSON):
__POSTINGS__`;

  return { system, user };
}

function coerce(r) {
  return {
    id: String(r.id),
    verdict: ['apply', 'skip', 'ask'].includes(r.verdict) ? r.verdict : 'ask',
    eligibility_pass: Boolean(r.eligibility_pass),
    eligibility_reason: String(r.eligibility_reason || '').slice(0, 300),
    quote: String(r.quote || '').slice(0, 300),
    fit: Math.max(0, Math.min(100, Number(r.fit) || 0)),
    why_fit: (Array.isArray(r.why_fit) ? r.why_fit : []).slice(0, 3).map(String),
    gaps: (Array.isArray(r.gaps) ? r.gaps : []).slice(0, 3).map(String),
    confidence: ['low', 'medium', 'high'].includes(r.confidence) ? r.confidence : 'low',
    scored_by: 'model',
  };
}

// Returns { results, warnings, scoredBy }. Never throws: a failed batch comes
// back scored by the deterministic rule, with a warning the UI can show.
export async function screenBatch({ batch, profile, prefs, model = callModel, budget }) {
  const warnings = [];
  try {
    const { system, user } = screenPrompt({ profile, prefs });
    const payload = batch.map((j) => ({
      id: j.id, title: j.title, company: j.company, location: j.location,
      salary: j.salary, source: j.source, posted_at: j.postedAt, text: clip(j.description, 1100),
    }));
    const res = await model({
      task: 'screen',
      system,
      user: user.replace('__POSTINGS__', JSON.stringify(payload)),
      budget,
      temperature: 0.1,
    });
    const list = Array.isArray(res.data?.results) ? res.data.results : [];
    const byId = new Map(list.map((r) => [String(r.id), coerce(r)]));
    const results = batch.map((j) => byId.get(j.id) || null);
    const missing = batch.filter((j) => !byId.has(j.id));
    if (missing.length) {
      const fallback = heuristicScreen(missing, profile, prefs);
      for (const f of fallback) results[batch.findIndex((j) => j.id === f.id)] = f;
      warnings.push(`The model skipped ${missing.length} posting(s); they were scored by the fallback rule instead.`);
    }
    return { results, warnings, scoredBy: missing.length ? 'model+fallback' : 'model' };
  } catch (err) {
    return {
      results: heuristicScreen(batch, profile, prefs),
      warnings: [`Screening failed (${err.message}); the fallback rule scored this batch instead.`],
      scoredBy: 'heuristic',
    };
  }
}
