// The agent's tools. Four public job feeds, no API keys, each normalised into
// the same shape. Every adapter reports its own failure instead of throwing
// into the run, so one dead source cannot take the whole hunt down.

import { getJson, fetchWithTimeout, ToolError } from './http.mjs';
import { stripHtml, clip, hashId, normKey } from './text.mjs';
import { fetchBoards, hydrateGreenhouse } from './ats.mjs';

export const SOURCES = ['arbeitnow', 'remotive', 'remoteok', 'hn', 'jobicy', 'boards'];

function job({ source, id, title, company, location, url, description, salary, postedAt, tags }) {
  const rawTitle = stripHtml(title || '').trim();
  const cleanTitle = rawTitle.length > 90 ? rawTitle.slice(0, 90).replace(/\s+\S*$/, '') + '…' : rawTitle;
  const cleanCompany = stripHtml(company || '').trim();
  return {
    id: hashId(`${source}:${id || url || cleanTitle + cleanCompany}`),
    source,
    title: cleanTitle || 'Untitled role',
    company: cleanCompany || 'Unknown company',
    location: stripHtml(location || '').trim() || 'Not stated',
    url: url || '',
    salary: stripHtml(salary || '').trim(),
    postedAt: postedAt || '',
    tags: Array.isArray(tags) ? tags.slice(0, 8) : [],
    description: clip(stripHtml(description || ''), 1400),
  };
}

async function arbeitnow(query) {
  const data = await getJson('https://www.arbeitnow.com/api/job-board-api');
  const q = normKey(query);
  const rows = (data.data || []).filter((r) => !q || normKey(`${r.title} ${r.tags?.join?.(' ') || ''}`).includes(q.split(' ')[0]));
  return rows.slice(0, 60).map((r) => job({
    source: 'arbeitnow',
    id: r.slug,
    title: r.title,
    company: r.company_name,
    location: r.remote ? `Remote (${r.location || 'EU'})` : r.location,
    url: r.url,
    description: r.description,
    postedAt: r.created_at ? new Date(r.created_at * 1000).toISOString() : '',
    tags: r.tags,
  }));
}

async function remotive(query) {
  const url = `https://remotive.com/api/remote-jobs?limit=80&search=${encodeURIComponent(query)}`;
  const data = await getJson(url);
  return (data.jobs || []).slice(0, 80).map((r) => job({
    source: 'remotive',
    id: r.id,
    title: r.title,
    company: r.company_name,
    location: r.candidate_required_location ? `Remote (${r.candidate_required_location})` : 'Remote',
    url: r.url,
    description: r.description,
    salary: r.salary,
    postedAt: r.publication_date,
    tags: Array.isArray(r.tags) ? r.tags : [],
  }));
}

async function remoteok(query) {
  const data = await getJson('https://remoteok.com/api');
  const rows = Array.isArray(data) ? data.filter((r) => r && r.position) : [];
  const terms = normKey(query).split(' ').filter((t) => t.length > 2);
  const matched = terms.length
    ? rows.filter((r) => {
      const hay = normKey(`${r.position} ${(r.tags || []).join(' ')}`);
      return terms.some((t) => hay.includes(t));
    })
    : rows;
  return matched.slice(0, 40).map((r) => job({
    source: 'remoteok',
    id: r.id,
    title: r.position,
    company: r.company,
    location: r.location || 'Remote',
    url: r.url || r.apply_url,
    description: r.description,
    salary: r.salary_min ? `$${Number(r.salary_min).toLocaleString()} - $${Number(r.salary_max || r.salary_min).toLocaleString()}` : '',
    postedAt: r.date,
    tags: Array.isArray(r.tags) ? r.tags : [],
  }));
}

// Hacker News "Who is hiring?" is the messiest and most useful source: one
// comment per job, written by a human, no structure at all.
async function hackerNews(query) {
  const search = await getJson('https://hn.algolia.com/api/v1/search?query=%22who%20is%20hiring%22&tags=story&hitsPerPage=5');
  const story = (search.hits || []).find((h) => /who is hiring/i.test(h.title || ''));
  if (!story) throw new ToolError('no recent "Who is hiring" thread found', { fatal: true });
  const comments = await getJson(
    `https://hn.algolia.com/api/v1/search?tags=comment,story_${story.objectID}&hitsPerPage=80&query=${encodeURIComponent(query)}`,
  );
  return (comments.hits || []).slice(0, 40).map((h) => {
    const text = stripHtml(h.comment_text || '');
    const lines = text.split('\n').map((l) => l.trim()).filter(Boolean).slice(0, 3);
    // Most "Who is hiring" comments start "Company | Role | Location | ...".
    // The ones that do not are still worth keeping, but need a gentler parse.
    const structured = lines.find((l) => (l.match(/\|/g) || []).length >= 2);
    const parts = structured ? structured.split('|').map((p) => p.trim()).filter(Boolean) : [];
    const fallbackLine = lines[0] || '';
    const looksLikeUrl = /^https?:|^www\./i.test(fallbackLine);
    return job({
      source: 'hn',
      id: h.objectID,
      title: parts[1] || (looksLikeUrl ? fallbackLine.replace(/^https?:\/\//, '').slice(0, 60) : fallbackLine.slice(0, 70)),
      company: parts[0] || h.author,
      location: parts[2] || 'Not stated',
      url: `https://news.ycombinator.com/item?id=${h.objectID}`,
      description: text,
      postedAt: h.created_at,
    });
  });
}

// Jobicy is remote-first too, but it takes a geography filter, which the
// other three do not, so it is the one source that can be asked for India.
async function jobicy(query) {
  const data = await getJson(`https://jobicy.com/api/v2/remote-jobs?count=50&tag=${encodeURIComponent(query)}`);
  const jobs = Array.isArray(data.jobs) ? data.jobs : [];
  return jobs.slice(0, 50).map((r) => job({
    source: 'jobicy',
    id: r.id || r.url,
    title: r.jobTitle,
    company: r.companyName,
    location: r.jobGeo ? `Remote (${r.jobGeo})` : 'Remote',
    url: r.url,
    description: `${r.jobExcerpt || ''}\n${r.jobDescription || ''}`,
    salary: r.annualSalaryMin ? `${r.annualSalaryCurrency || ''} ${r.annualSalaryMin}-${r.annualSalaryMax || ''}` : '',
    postedAt: r.pubDate,
    tags: Array.isArray(r.jobIndustry) ? r.jobIndustry : String(r.jobIndustry || '').replace(/[\[\]']/g, '').split(','),
  }));
}

// Every company board at once. This is the source that carries real AI roles
// rather than generic remote listings.
async function boards(query) {
  const jobs = await fetchBoards();
  const terms = normKey(query).split(' ').filter((t) => t.length > 2);
  const matched = terms.length
    ? jobs.filter((j) => terms.some((t) => normKey(j.title).includes(t) || normKey(j.location).includes(t)))
    : jobs;
  // Boards list every office, so a plain slice fills up with US postings.
  // Sort the ones that mention India or a remote/anywhere rule to the front.
  const nearby = (j) => (/india|bengaluru|bangalore|hyderabad|pune|mumbai|gurgaon|gurugram|noida|chennai|delhi/i.test(j.location) ? 2
    : /remote|worldwide|anywhere|apac|asia|global/i.test(j.location) ? 1 : 0);
  return matched.sort((a, b) => nearby(b) - nearby(a)).slice(0, 400);
}

const ADAPTERS = { arbeitnow, remotive, remoteok, hn: hackerNews, jobicy, boards };

// One query across every source, in parallel. Returns jobs plus a per-source
// status the UI can show, so a judge can see exactly which tool failed.
// The company board fetch reads 72 boards, which a free host does not finish
// in the same 25 s the small feeds need. Each source gets its own budget.
const SOURCE_TIMEOUT_MS = { boards: 90000, jobicy: 40000, hn: 20000, remoteok: 30000, arbeitnow: 30000 };

export async function searchAll(query, { sources = SOURCES, timeoutMs = 25000 } = {}) {
  const started = Date.now();
  const results = await Promise.all(sources.map(async (name) => {
    const t0 = Date.now();
    try {
      const jobs = await Promise.race([
        ADAPTERS[name](query),
        new Promise((_, reject) => setTimeout(() => reject(new ToolError(`${name} timed out`)), SOURCE_TIMEOUT_MS[name] || timeoutMs)),
      ]);
      return { source: name, ok: true, count: jobs.length, ms: Date.now() - t0, jobs };
    } catch (err) {
      return { source: name, ok: false, count: 0, ms: Date.now() - t0, error: err.message || String(err), jobs: [] };
    }
  }));
  return {
    results,
    jobs: results.flatMap((r) => r.jobs),
    ms: Date.now() - started,
    okCount: results.filter((r) => r.ok).length,
  };
}

// Is the posting still there? Catches the dead listings that make people
// waste an evening on an application.
export async function checkLive(url) {
  if (!url) return { live: false, reason: 'no link on the posting' };
  try {
    const res = await fetchWithTimeout(url, { method: 'GET' }, 9000);
    if (res.status === 404 || res.status === 410) return { live: false, reason: `posting returns ${res.status}` };
    if (res.status === 403 || res.status === 429) return { live: null, reason: `could not confirm (${res.status})` };
    return { live: res.ok, reason: res.ok ? 'posting is live' : `posting returns ${res.status}` };
  } catch (err) {
    return { live: null, reason: `could not confirm (${err.message})` };
  }
}
