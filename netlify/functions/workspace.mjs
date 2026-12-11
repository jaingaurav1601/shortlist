// GET  /.netlify/functions/workspace?id=ws_x   -> profile, prefs, counts
// POST /.netlify/functions/workspace            -> save profile and prefs
// This is the memory: it is what makes the second visit cheaper than the first.

import { loadWorkspace, saveWorkspace, newId } from '../../lib/store.mjs';

const json = (body, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
});

export default async (req) => {
  if (req.method === 'GET') {
    const id = new URL(req.url).searchParams.get('id');
    const ws = await loadWorkspace(id);
    return json({
      id: ws.id,
      profile: ws.profile || '',
      prefs: ws.prefs || {},
      seen: (ws.seenIds || []).length,
      applied: (ws.appliedIds || []).length,
      packs: ws.packs || [],
    });
  }

  if (req.method === 'POST') {
    let body;
    try { body = await req.json(); } catch { return json({ error: 'bad json' }, 400); }
    const id = String(body.id || '').slice(0, 64) || newId('ws');
    const ws = await loadWorkspace(id);
    ws.id = id;
    if (typeof body.profile === 'string') ws.profile = body.profile.slice(0, 12000);
    if (body.prefs && typeof body.prefs === 'object') ws.prefs = body.prefs;
    await saveWorkspace(ws);
    return json({ id, saved: true });
  }

  return json({ error: 'method not allowed' }, 405);
};
