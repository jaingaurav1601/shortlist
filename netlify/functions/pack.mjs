// GET /p/:id  (rewritten to /.netlify/functions/pack?id=:id)
// Serves a published pack as a plain readable page, so the link works on a
// phone without the app.

import { getJsonValue, packKey } from '../../lib/store.mjs';

const esc = (s = '') => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export default async (req) => {
  const id = new URL(req.url).searchParams.get('id');
  const pack = id ? await getJsonValue(packKey(id)) : null;
  if (!pack) {
    return new Response('<h1>Pack not found</h1>', { status: 404, headers: { 'content-type': 'text/html; charset=utf-8' } });
  }
  const rows = pack.shortlist.map((s, i) => `
    <article>
      <h2>${i + 1}. ${esc(s.title)} <span class="co">at ${esc(s.company)}</span></h2>
      <p class="meta">${esc(s.location)} · fit ${esc(s.fit)}/100 · ${esc(s.source)}${s.salary ? ` · ${esc(s.salary)}` : ''}</p>
      <p><a href="${esc(s.url)}" rel="noopener">Open the posting</a></p>
      <h3>Why this one</h3>
      <ul>${(s.why_fit || []).map((w) => `<li>${esc(w)}</li>`).join('')}</ul>
      ${(s.gaps || []).length ? `<h3>Gaps to address</h3><ul>${s.gaps.map((g) => `<li>${esc(g)}</li>`).join('')}</ul>` : ''}
      <h3>Application note</h3>
      <p class="note">${esc(s.note)}</p>
      ${s.audit?.unsupported?.length ? `<p class="audit">Removed by the audit: ${s.audit.unsupported.map(esc).join('; ')}</p>` : ''}
    </article>`).join('');

  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Application pack</title>
<style>
:root{color-scheme:light}
body{font:16px/1.6 ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif;color:#17181a;background:#fbfbf9;margin:0;padding:40px 20px}
main{max-width:720px;margin:0 auto}
h1{font-size:26px;letter-spacing:-.02em;margin:0 0 6px}
.sub{color:#6b6f76;margin:0 0 28px}
article{border:1px solid #e6e5e0;border-radius:12px;padding:20px;margin:0 0 16px;background:#fff}
h2{font-size:18px;margin:0 0 4px}
h3{font-size:13px;text-transform:uppercase;letter-spacing:.06em;color:#6b6f76;margin:16px 0 4px}
.co{font-weight:400;color:#6b6f76}
.meta{color:#6b6f76;font-size:14px;margin:0}
.note{background:#f4f6f4;border-left:3px solid #0f766e;padding:12px 14px;border-radius:6px}
.audit{font-size:13px;color:#9a3412}
a{color:#0f766e}
ul{margin:4px 0;padding-left:20px}
footer{color:#9a9ea6;font-size:13px;margin-top:24px}
</style></head><body><main>
<h1>Application pack</h1>
<p class="sub">${esc(pack.understood || pack.request)} · published ${esc(new Date(pack.published_at).toUTCString())}</p>
${rows}
<footer>Prepared by Shortlist. Every note was checked against the CV before publishing; removed claims are shown per role.</footer>
</main></body></html>`;
  return new Response(html, { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'public, max-age=300' } });
};
