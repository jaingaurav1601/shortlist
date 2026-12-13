// POST /.netlify/functions/cv  { name, base64 } -> { text, chars }
// Reads an uploaded CV in the browser's place, so a PDF becomes the same text
// the agent already knows how to use.

import { cvToText } from '../../lib/cv.mjs';

const json = (body, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { 'content-type': 'application/json' },
});

export default async (req) => {
  if (req.method !== 'POST') return json({ ok: false, error: 'POST only' }, 405);
  let body;
  try { body = await req.json(); } catch { return json({ ok: false, error: 'bad json' }, 400); }
  const name = String(body.name || '').slice(0, 200);
  const base64 = String(body.base64 || '');
  if (!base64) return json({ ok: false, error: 'no file data' }, 400);
  if (base64.length > 9 * 1024 * 1024) return json({ ok: false, error: 'that file is too large' }, 413);
  const res = await cvToText({ name, base64 });
  if (!res.ok) return json({ ok: false, error: res.reason }, 422);
  return json({ ok: true, name, chars: res.text.length, text: res.text, kind: res.kind });
};
