// Candidate filtering, kept out of the agent loop so it can be tested alone.

import { lower } from './text.mjs';

export function dedupe(jobs) {
  const seen = new Set();
  const out = [];
  for (const job of jobs) {
    const key = `${lower(job.company).replace(/[^a-z0-9]/g, '')}|${lower(job.title).replace(/[^a-z0-9]/g, '')}`;
    if (seen.has(key) || !job.url) continue;
    seen.add(key);
    out.push(job);
  }
  return out;
}

export function matchesLocation(job, keywords = []) {
  if (!keywords.length) return true;
  const hay = lower(`${job.location} ${job.title}`);
  return keywords.some((k) => hay.includes(lower(k)));
}
