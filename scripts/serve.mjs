// A tiny local server so the app can be exercised without the Netlify CLI.
//   node scripts/serve.mjs  ->  http://localhost:8888
// It serves public/ and routes /.netlify/functions/* to the same modules the
// real deployment uses, so the local run is the same code path.

import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');

// Minimal .env support, so `node scripts/serve.mjs` picks up keys.
try {
  const env = await readFile(join(root, '.env'), 'utf8');
  for (const line of env.split('\n')) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
} catch { /* no .env is fine */ }

const functions = {
  'run-background': (await import('../netlify/functions/run-background.mjs')).default,
  status: (await import('../netlify/functions/status.mjs')).default,
  publish: (await import('../netlify/functions/publish.mjs')).default,
  pack: (await import('../netlify/functions/pack.mjs')).default,
  workspace: (await import('../netlify/functions/workspace.mjs')).default,
  cv: (await import('../netlify/functions/cv.mjs')).default,
};

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.mp4': 'video/mp4',
};

async function toRequest(req, url) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const body = chunks.length ? Buffer.concat(chunks) : undefined;
  return new Request(url, { method: req.method, headers: req.headers, body });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost:8888');

  const fnMatch = url.pathname.match(/^\/\.netlify\/functions\/([a-z-]+)$/);
  const packMatch = url.pathname.match(/^\/p\/(.+)$/);
  const name = fnMatch ? fnMatch[1] : (packMatch ? 'pack' : null);

  if (name && functions[name]) {
    const target = packMatch ? new URL(`http://localhost:8888/.netlify/functions/pack?id=${packMatch[1]}`) : url;
    const request = await toRequest(req, target.toString());
    if (name === 'run-background') {
      // Same shape as Netlify: answer 202 now, keep working.
      res.writeHead(202, { 'content-type': 'text/plain' });
      res.end('ok');
      functions[name](request).catch((err) => console.error('run failed', err));
      return;
    }
    const response = await functions[name](request);
    const headers = Object.fromEntries(response.headers.entries());
    res.writeHead(response.status, headers);
    res.end(Buffer.from(await response.arrayBuffer()));
    return;
  }

  // The demo video lives at the repo root, uploaded by hand, and is served at a
  // clean path so a judge gets a link that plays instead of a download.
  if (url.pathname === '/demo.mp4') {
    try {
      const video = await readFile(join(root, '1-shortlist-demo.mp4'));
      res.writeHead(200, { 'content-type': 'video/mp4', 'content-length': video.length, 'accept-ranges': 'none' });
      res.end(video);
      return;
    } catch {
      res.writeHead(404, { 'content-type': 'text/plain' });
      res.end('no demo video');
      return;
    }
  }

  const path = url.pathname === '/' ? '/index.html' : url.pathname;
  try {
    const file = await readFile(join(root, 'public', path));
    res.writeHead(200, { 'content-type': TYPES[extname(path)] || 'application/octet-stream' });
    res.end(file);
  } catch {
    res.writeHead(404, { 'content-type': 'text/plain' });
    res.end('not found');
  }
});

const port = Number(process.env.PORT) || 8888;
server.listen(port, () => console.log(`shortlist on http://localhost:${port}`));
