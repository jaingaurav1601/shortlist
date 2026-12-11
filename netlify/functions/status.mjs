// GET /.netlify/functions/status?id=run_xxx
// The browser polls this while the run is going. It is deliberately tiny.

import { getJsonValue, runKey } from '../../lib/store.mjs';

const json = (body, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
});

export default async (req) => {
  const id = new URL(req.url).searchParams.get('id');
  if (!id) return json({ error: 'missing id' }, 400);
  const record = await getJsonValue(runKey(id));
  if (!record) return json({ error: 'unknown run' }, 404);
  return json({
    id: record.id,
    status: record.status,
    events: record.events || [],
    plan: record.plan || null,
    pack: record.pack || null,
    warnings: record.warnings || [],
    error: record.error || null,
    updated_at: record.updated_at,
  });
};
