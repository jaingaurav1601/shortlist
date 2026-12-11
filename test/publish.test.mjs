import test from 'node:test';
import assert from 'node:assert/strict';

import { putJson, packKey, runKey } from '../lib/store.mjs';
import packHandler from '../netlify/functions/pack.mjs';
import statusHandler from '../netlify/functions/status.mjs';
import publishHandler from '../netlify/functions/publish.mjs';

const pack = {
  request: 'Find me ML roles in Bengaluru',
  understood: 'ML roles in Bengaluru, 2-4 years',
  generated_at: new Date().toISOString(),
  elapsed_ms: 61000,
  shortlist: [{
    id: 'job1',
    title: 'ML Engineer',
    company: 'Sarva AI',
    location: 'Bengaluru, India',
    url: 'https://example.com/job1',
    source: 'remotive',
    salary: '',
    fit: 78,
    why_fit: ['Document extraction matches your Snapbooks work'],
    gaps: ['No large-scale training experience listed'],
    eligibility_reason: 'no hard blocker found in the posting',
    note: 'You are building extraction for invoices; I built the same at Snapbooks.',
    audit: { unsupported: ['Led a team of 12'], clean: false },
  }],
  skipped: [],
  unclear: [],
  sources: { remotive: { ok: true, count: 10 } },
  warnings: [],
  counts: { found: 120, screened: 18, shortlisted: 1, skipped: 17, claims_removed: 1 },
};

test('status returns 404 for an unknown run', async () => {
  const res = await statusHandler(new Request('http://x/.netlify/functions/status?id=run_nope'));
  assert.equal(res.status, 404);
});

test('publish refuses a run that has no pack', async () => {
  await putJson(runKey('run_empty1'), { id: 'run_empty1', status: 'empty', events: [], pack: null });
  const res = await publishHandler(new Request('http://x/.netlify/functions/publish', {
    method: 'POST',
    body: JSON.stringify({ runId: 'run_empty1' }),
  }));
  assert.equal(res.status, 404);
});

test('publish stores only the selected roles and returns a link', async () => {
  await putJson(runKey('run_with1'), { id: 'run_with1', status: 'done', events: [], pack });
  const res = await publishHandler(new Request('http://x/.netlify/functions/publish', {
    method: 'POST',
    body: JSON.stringify({ runId: 'run_with1', workspaceId: 'ws_test', selectedIds: ['job1'] }),
  }));
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.count, 1);
  assert.match(body.url, /^\/p\/pack_/);

  const page = await packHandler(new Request(`http://x/.netlify/functions/pack?id=${body.packId}`));
  assert.equal(page.status, 200);
  const html = await page.text();
  assert.match(html, /ML Engineer/);
  assert.match(html, /Sarva AI/);
  assert.match(html, /Removed by the audit/);
  assert.match(html, /example.com\/job1/);
});

test('an unknown pack id is a 404, not an empty page', async () => {
  const res = await packHandler(new Request('http://x/.netlify/functions/pack?id=pack_missing'));
  assert.equal(res.status, 404);
});

test('the pack page escapes anything the model wrote', async () => {
  await putJson(packKey('pack_xss'), {
    ...pack,
    shortlist: [{ ...pack.shortlist[0], title: '<script>alert(1)</script>', note: 'a & b' }],
  });
  const res = await packHandler(new Request('http://x/.netlify/functions/pack?id=pack_xss'));
  const html = await res.text();
  assert.ok(!html.includes('<script>alert(1)</script>'));
  assert.match(html, /&lt;script&gt;/);
});
