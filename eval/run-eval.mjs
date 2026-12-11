// Small evaluation of the screening step: ten hand-labelled postings, one
// profile. Run with a model key set:
//   GEMINI_API_KEY=... node eval/run-eval.mjs
// It also scores the deterministic fallback on the same set, so the number is
// comparable and the README can state both honestly.

import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

import { screenBatch } from '../lib/screen.mjs';
import { ModelBudget, providerName } from '../lib/llm.mjs';
import { heuristicScreen } from '../lib/heuristic.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const fixtures = JSON.parse(await readFile(join(here, 'fixtures.json'), 'utf8'));

function toJob(f) {
  return {
    id: f.id,
    title: f.job.title,
    company: f.job.company,
    location: f.job.location,
    description: f.job.text,
    tags: [],
    salary: '',
    source: 'fixture',
    postedAt: '',
    url: 'https://example.com/',
  };
}

function score(expected, got) {
  if (got === expected) return 'right';
  if (got === 'ask') return 'escalated';
  return 'wrong';
}

const budget = new ModelBudget(40);
const rows = [];

for (const f of fixtures) {
  const job = toJob(f);
  const { results, scoredBy } = await screenBatch({
    batch: [job],
    profile: f.profile,
    prefs: f.prefs,
    budget,
  });
  const got = results[0];
  const heuristic = heuristicScreen([job], f.profile, f.prefs)[0];
  rows.push({
    id: f.id,
    title: `${f.job.title} @ ${f.job.company}`,
    expected: f.expected,
    got: got.verdict,
    result: score(f.expected, got.verdict),
    reason: got.eligibility_reason,
    heuristic: heuristic.verdict,
    heuristic_result: score(f.expected, heuristic.verdict),
    scored_by: scoredBy,
  });
}

const tally = (key) => rows.reduce((acc, r) => {
  acc[r[key]] = (acc[r[key]] || 0) + 1;
  return acc;
}, {});

const modelRight = rows.filter((r) => r.result === 'right').length;
const heuristicRight = rows.filter((r) => r.heuristic_result === 'right').length;

console.log(`provider: ${providerName()} · ${rows.length} cases\n`);
for (const r of rows) {
  console.log(`${r.id.padEnd(4)} ${r.result.padEnd(10)} expected=${r.expected.padEnd(6)} got=${r.got.padEnd(6)} fallback=${r.heuristic.padEnd(6)}  ${r.title}`);
  console.log(`     ${r.reason}`);
}
console.log(`\nmodel:     ${modelRight}/${rows.length} correct (${tally('result') && JSON.stringify(tally('result'))})`);
console.log(`fallback:  ${heuristicRight}/${rows.length} correct (${JSON.stringify(tally('heuristic_result'))})`);

await writeFile(join(here, 'results.json'), JSON.stringify({
  ran_at: new Date().toISOString(),
  provider: providerName(),
  cases: rows.length,
  model_correct: modelRight,
  fallback_correct: heuristicRight,
  detail: rows,
}, null, 2));
console.log('\nwrote eval/results.json');
