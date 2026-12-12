// Deterministic scoring. This is not the smart path, it is the floor: when the
// model is unavailable, rate limited, or returns nonsense, the run still
// produces an honest, explainable shortlist instead of dying.

import { keywords, lower, normKey, squash } from './text.mjs';

const SENIOR_MARKERS = ['staff', 'principal', 'director', 'head of', 'vp ', 'lead engineer', 'engineering manager'];

export function profileKeywords(profile = '') {
  return new Set(keywords(profile, 60));
}

export function heuristicEligibility(job, prefs = {}, profile = '') {
  const loc = lower(job.location);
  const wants = (prefs.locations || []).map(lower).filter(Boolean);
  if (wants.length) {
    const remoteWanted = wants.some((w) => w.includes('remote'));
    const hit = wants.some((w) => loc.includes(w) || lower(job.title).includes(w));
    if (!hit && !(remoteWanted && loc.includes('remote'))) {
      return { pass: false, reason: `location "${job.location}" is outside the places asked for`, quote: job.location };
    }
  }
  if (prefs.remoteOnly && !loc.includes('remote')) {
    return { pass: false, reason: 'not a remote role', quote: job.location };
  }
  const title = lower(job.title);
  const years = Number(prefs.yearsExperience || 0);
  if (years && years < 7 && SENIOR_MARKERS.some((m) => title.includes(m))) {
    return { pass: false, reason: `title reads more senior than ${years} years of experience`, quote: job.title };
  }
  return { pass: true, reason: 'no hard blocker found in the posting', quote: '' };
}

export function heuristicFit(job, profile = '', prefs = {}) {
  const cv = profileKeywords(profile);
  const titleTokens = new Set(normKey(job.title).split(' '));
  const bodyTokens = new Set(normKey(`${job.tags.join(' ')} ${job.description}`).split(' '));
  const titleHits = [...cv].filter((k) => titleTokens.has(k));
  const bodyHits = [...cv].filter((k) => bodyTokens.has(k));
  const tagHits = job.tags.filter((t) => cv.has(normKey(t))).length;
  const score = Math.max(0, Math.min(100, Math.round(titleHits.length * 14 + bodyHits.length * 3 + tagHits * 6)));
  const matched = [...new Set([...titleHits, ...bodyHits])].slice(0, 6);
  const gaps = [];
  if (!titleHits.length) gaps.push('The title is not an obvious match for your profile');
  return {
    fit: score,
    why_fit: matched.length ? [`Overlaps your profile on: ${matched.join(', ')}`] : ['No obvious overlap with your profile'],
    gaps,
    confidence: 'low',
  };
}

export function heuristicScreen(jobs, profile, prefs) {
  return jobs.map((job) => {
    const eligibility = heuristicEligibility(job, prefs, profile);
    const fit = heuristicFit(job, profile, prefs);
    const verdict = eligibility.pass && fit.fit >= 30 ? 'apply' : 'skip';
    return {
      id: job.id,
      verdict,
      eligibility_pass: eligibility.pass,
      eligibility_reason: eligibility.reason,
      quote: eligibility.quote,
      fit: fit.fit,
      why_fit: fit.why_fit,
      gaps: fit.gaps,
      confidence: 'low',
      scored_by: 'heuristic',
    };
  });
}

// Used when drafting fails: a plain note built only from the profile's own
// lines, never from anything the model invented.
export function templateNote(job, profile) {
  const firstLine = squash(String(profile).split('\n').find((l) => l.trim().length > 40) || '').slice(0, 180);
  return {
    id: job.id,
    note: `Hello, I am applying for ${job.title} at ${job.company}. ${firstLine} I would like to talk about where that fits your team.`,
    claims: [],
    drafted_by: 'template',
  };
}
