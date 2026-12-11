// POST /.netlify/functions/publish
// The one irreversible step. Called only after the person confirms in the UI:
// it freezes the pack into a public page and records those roles as applied.

import { getJsonValue, putJson, newId, packKey, runKey, loadWorkspace, saveWorkspace } from '../../lib/store.mjs';

const json = (body, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
});

export default async (req) => {
  if (req.method !== 'POST') return json({ error: 'POST only' }, 405);
  let body;
  try { body = await req.json(); } catch { return json({ error: 'bad json' }, 400); }

  const runId = String(body.runId || '');
  const workspaceId = String(body.workspaceId || '').slice(0, 64);
  const selected = Array.isArray(body.selectedIds) ? body.selectedIds.map(String) : null;
  if (!runId) return json({ error: 'missing runId' }, 400);

  const record = await getJsonValue(runKey(runId));
  if (!record?.pack) return json({ error: 'nothing to publish for that run' }, 404);

  const shortlist = selected
    ? record.pack.shortlist.filter((s) => selected.includes(s.id))
    : record.pack.shortlist;
  if (!shortlist.length) return json({ error: 'nothing selected' }, 400);

  const packId = newId('pack');
  const published = {
    ...record.pack,
    shortlist,
    published_at: new Date().toISOString(),
    published_by: body.name || 'the candidate',
  };
  await putJson(packKey(packId), published);

  const ws = await loadWorkspace(workspaceId);
  const applied = new Set(ws.appliedIds || []);
  for (const s of shortlist) applied.add(s.id);
  ws.appliedIds = [...applied].slice(-500);
  ws.packs = [...(ws.packs || []), { id: packId, at: Date.now(), count: shortlist.length }].slice(-20);
  await saveWorkspace(ws);

  return json({ packId, url: `/p/${packId}`, count: shortlist.length });
};
