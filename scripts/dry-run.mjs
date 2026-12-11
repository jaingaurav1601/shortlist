// Local end-to-end run without the UI, and without needing a model key:
//   node scripts/dry-run.mjs "find me ML roles in bengaluru"
// With LLM_PROVIDER set and a key in the environment it exercises the real model.

import { runAgent } from '../lib/agent.mjs';
import { providerName } from '../lib/llm.mjs';

const request = process.argv[2] || 'Find me AI engineer roles in Bengaluru or remote India I can actually get, and prep the applications.';

const profile = `Gaurav Jain — AI engineer, Bengaluru. 3 years.
- Co-founder & CTO, Rein (2026): verification control plane for invoice lending, document extraction and audit trail.
- Engineer, Snapbooks (2026): accounting assistant over WhatsApp, extraction and reconciliation in Python, 1000+ users.
- Credit risk associate, Goldman Sachs (2023-2025): tail-risk models on a ~$100B asset-backed securities portfolio.
- IIT Kharagpur, Integrated Masters in Mathematics and Computing, 2024.
Skills: Python, TypeScript, SQL, PyTorch, FastAPI, Postgres, Azure, LLM tool calling, RAG.`;

const prefs = { locations: ['bengaluru', 'india', 'remote'], yearsExperience: 3, remoteOnly: false };

console.log(`provider: ${providerName()}`);
const started = Date.now();
const result = await runAgent({
  request,
  profile,
  prefs,
  emit: (e) => console.log(`[${String(e.seq).padStart(2)}] ${e.status || ''} ${e.step}/${e.tool || ''} :: ${e.title}${e.detail ? ' — ' + e.detail : ''}`),
});

console.log('\n--- result ---');
console.log('status:', result.status, 'in', Date.now() - started, 'ms');
console.log('warnings:', result.warnings);
if (result.pack) {
  console.log('counts:', result.pack.counts);
  for (const s of result.pack.shortlist) {
    console.log(`\n* ${s.title} @ ${s.company} (${s.location}) fit=${s.fit}`);
    console.log('  why:', s.why_fit.join(' | '));
    console.log('  note:', s.note.slice(0, 160));
    console.log('  audit:', s.audit.clean ? 'clean' : s.audit.unsupported);
  }
}
