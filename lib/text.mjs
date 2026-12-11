// Text plumbing shared by the sources, the scorer and the audit step.

const ENTITIES = {
  '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'", '&#x27;': "'",
  '&nbsp;': ' ', '&mdash;': '-', '&ndash;': '-', '&hellip;': '...', '&rsquo;': "'", '&lsquo;': "'",
  '&ldquo;': '"', '&rdquo;': '"',
};

export function stripHtml(html = '') {
  return String(html)
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<\/(p|div|li|br|h[1-6])>/gi, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&[a-z#0-9]+;/gi, (m) => ENTITIES[m.toLowerCase()] ?? ' ')
    .replace(/[ \t\u00a0]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function squash(text = '') {
  return String(text).replace(/\s+/g, ' ').trim();
}

export function clip(text = '', max = 700) {
  const s = squash(text);
  return s.length <= max ? s : s.slice(0, max).replace(/\s+\S*$/, '') + '…';
}

export function lower(text = '') {
  return squash(text).toLowerCase();
}

export function normKey(text = '') {
  return lower(text).replace(/[^a-z0-9]+/g, ' ').trim();
}

// Cheap stable id: no crypto import needed, and collisions are handled by dedupe().
export function hashId(input) {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  const s = String(input);
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 = (h1 ^ c) * 0x01000193 >>> 0;
    h2 = (h2 + c * 31 + (h2 << 5)) >>> 0;
  }
  return (h1.toString(36) + h2.toString(36)).slice(0, 12);
}

const STOP = new Set(('a an the and or of to in for with on at by from is are be as we you your our ' +
  'this that will can have has had not but if then than so more most all any into over under about ' +
  'role team work working experience years year job position candidate candidates apply').split(' '));

export function keywords(text = '', limit = 40) {
  const counts = new Map();
  for (const raw of String(text).toLowerCase().split(/[^a-z0-9+#.]+/)) {
    const w = raw.replace(/^\.+|\.+$/g, '');
    if (w.length < 3 || STOP.has(w) || /^\d+$/.test(w)) continue;
    counts.set(w, (counts.get(w) || 0) + 1);
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, limit).map(([w]) => w);
}

// Loose containment used by the audit step: does the CV actually say this?
export function containsPhrase(haystack = '', needle = '') {
  const h = normKey(haystack);
  const n = normKey(needle);
  if (!n) return false;
  if (h.includes(n)) return true;
  // Fall back to token overlap for paraphrased evidence quotes.
  const hTokens = new Set(h.split(' '));
  const nTokens = n.split(' ').filter((t) => t.length > 3);
  if (!nTokens.length) return false;
  const hits = nTokens.filter((t) => hTokens.has(t)).length;
  return hits / nTokens.length >= 0.6;
}
