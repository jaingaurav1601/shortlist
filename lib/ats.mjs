// Company job boards. Greenhouse, Lever and Ashby all expose public,
// unauthenticated endpoints for a company's own board, which is where most AI
// companies actually post. That makes them the best free source of roles a
// person outside the US can plausibly take, because the location field is
// structured rather than a paragraph.

import { getJson } from './http.mjs';
import { stripHtml, clip, hashId } from './text.mjs';

// Verified live on 12 December 2026: each of these answers with a public board.
// Adding a slug that 404s costs one failed request, nothing else.
export const BOARDS = {
  greenhouse: [
    'databricks', 'stripe', 'scaleai', 'figma', 'cloudflare', 'brex', 'gitlab', 'asana',
    'twilio', 'gleanwork', 'gusto', 'inmobi', 'mercury', 'vercel', 'groww', 'airtable',
    'slice', 'netlify', 'typeface', 'glance', 'observeai', 'porter',
    'mongodb', 'datadog', 'elastic', 'okta', 'canonical', 'samsara', 'rubrik',
    'fivetran', 'dropbox', 'fastly', 'druva', 'sigmoid', 'groww', 'turing', 'devrev',
  ],
  lever: ['meesho', 'zeta', 'cred', 'paytm', 'aleph', 'toptal'],
  ashby: [
    'openai', 'harvey', 'sierra', 'notion', 'cohere', 'langchain', 'elevenlabs', 'modal',
    'anyscale', 'pinecone', 'atlan', 'deepl', 'navi', 'perplexity', 'ramp', 'plaid',
    'decagon', 'supabase', 'writer', 'render', 'sentry', 'linear', 'oyster', 'character',
    'railway', 'poolside', 'sarvam', 'leap', 'scaler', 'smallest',
    'snowflake', 'baseten', 'fireworks', 'benchling', 'hex', 'redis',
  ],
};

const TITLE = (slug) => slug.replace(/[-_]/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());

function norm({ source, slug, id, title, location, url, description, postedAt }) {
  const clean = stripHtml(description || '');
  return {
    id: hashId(`boards:${slug}:${id}`),
    source,
    title: stripHtml(title || '').slice(0, 90),
    company: TITLE(slug),
    location: stripHtml(location || '').trim() || 'Not stated',
    url,
    salary: '',
    postedAt: postedAt || '',
    tags: [],
    description: clip(clean, 1600),
  };
}

async function greenhouse(slug) {
  const data = await getJson(`https://boards-api.greenhouse.io/v1/boards/${slug}/jobs`, { attempts: 1, timeoutMs: 9000 });
  return (data.jobs || []).map((j) => norm({
    source: 'greenhouse',
    slug,
    id: j.id,
    title: j.title,
    location: j.location?.name,
    url: j.absolute_url,
    description: '', // hydrated later, only for postings that survive the filters
    postedAt: j.updated_at,
  }));
}

async function lever(slug) {
  const data = await getJson(`https://api.lever.co/v0/postings/${slug}?mode=json`, { attempts: 1, timeoutMs: 9000 });
  return (Array.isArray(data) ? data : []).map((j) => norm({
    source: 'lever',
    slug,
    id: j.id,
    title: j.text,
    location: [j.categories?.location, j.country].filter(Boolean).join(', '),
    url: j.hostedUrl,
    description: j.descriptionPlain || j.descriptionBodyPlain || j.description,
    postedAt: j.createdAt ? new Date(Number(j.createdAt)).toISOString() : '',
  }));
}

async function ashby(slug) {
  const data = await getJson(`https://api.ashbyhq.com/posting-api/job-board/${slug}`, { attempts: 1, timeoutMs: 9000 });
  return (data.jobs || []).map((j) => norm({
    source: 'ashby',
    slug,
    id: j.id,
    title: j.title,
    location: [j.location, j.isRemote ? 'Remote' : '', j.workplaceType].filter(Boolean).join(' · '),
    url: j.jobUrl,
    description: j.descriptionPlain || j.descriptionHtml,
    postedAt: j.publishedAt,
  }));
}

// Board lists change daily, not by the second. Ten minutes of cache makes a
// second run in the same session much faster.
let cache = { at: 0, jobs: [] };
const CACHE_MS = 10 * 60 * 1000;

export async function fetchBoards({ limit = 8, concurrency = 20 } = {}) {
  if (Date.now() - cache.at < CACHE_MS && cache.jobs.length) return cache.jobs;
  const tasks = [
    ...BOARDS.greenhouse.map((slug) => ['greenhouse', slug]),
    ...BOARDS.lever.map((slug) => ['lever', slug]),
    ...BOARDS.ashby.map((slug) => ['ashby', slug]),
  ];
  const fetchers = { greenhouse, lever, ashby };
  const results = [];
  let index = 0;
  async function worker() {
    while (index < tasks.length) {
      const [kind, slug] = tasks[index++];
      try {
        const jobs = await fetchers[kind](slug);
        results.push(...jobs);
      } catch {
        // a dead slug or a slow board simply contributes nothing
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, tasks.length) }, worker));
  const out = results.slice(0, limit * 400);
  cache = { at: Date.now(), jobs: out };
  return out;
}

// Greenhouse lists carry no description. Fetch it for the handful that made it
// through the filters, so screening reads the real posting.
export async function hydrateGreenhouse(jobs, max = 12) {
  const targets = jobs.filter((j) => j.source === 'greenhouse' && !j.description).slice(0, max);
  await Promise.all(targets.map(async (job) => {
    const slug = job.url?.match(/boards\.greenhouse\.io\/([^/]+)/)?.[1];
    if (!slug) return;
    try {
      const data = await getJson(`https://boards-api.greenhouse.io/v1/boards/${slug}/jobs/${job.url.match(/gh_jid=(\d+)/)?.[1] || ''}`, { attempts: 1, timeoutMs: 9000 });
      job.description = clip(stripHtml(data.content || ''), 1600);
    } catch {
      // leave it without a description; the model sees the title and location
    }
  }));
  return jobs;
}
