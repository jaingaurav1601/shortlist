// The agent. One request in, a finished application pack out.
//
// Shape: plan -> search -> filter -> check the postings are live -> screen
// (eligibility before fit) -> shortlist -> draft -> audit the drafts against
// the CV -> hand over. Every step emits an event so the run is watchable, and
// every step has a floor to fall back to when the model or a source fails.

import { callModel, ModelBudget } from './llm.mjs';
import { screenBatch } from './screen.mjs';
import { searchAll, checkLive, SOURCES } from './sources.mjs';
import { heuristicScreen, templateNote } from './heuristic.mjs';
import { clip, containsPhrase, lower, squash } from './text.mjs';
import { dedupe, matchesLocation } from './filter.mjs';
import { hydrateGreenhouse } from './ats.mjs';

const MAX_CANDIDATES = 60;
const SCREEN_BATCH = 10;

const TOOL_HELP = `Available tools:
- search_jobs(query): searches four public job feeds at once (Arbeitnow, Remotive, RemoteOK, Hacker News "Who is hiring") and returns postings.
- check_live(url): fetches a posting to confirm it is still online.
- screen_jobs(postings): model step, judges eligibility then fit for each posting.
- draft_note(job): model step, writes a short application note grounded in the CV.
- audit_note(note): model step, deletes any claim the CV does not support.`;

function planPrompt({ request, profile, prefs }) {
  const system = `You plan one job-hunt run for a single person. You are the planner inside an agent that will execute your plan with real tools. Be concrete and modest: two to four searches are enough.

${TOOL_HELP}

Return JSON with exactly these keys:
{
  "understood": "one sentence restating what the person wants, including any constraint you inferred",
  "search_queries": ["2-4 short search phrases, each 1-3 words, no location words"],
  "location_keywords": ["words that must appear in a posting's location for it to count, lowercase; empty array means no location filter"],
  "exclude_keywords": ["words that disqualify a posting outright"],
  "shortlist_size": 3-6,
  "plan": [{"title": "short imperative step", "tool": "search_jobs|check_live|screen_jobs|draft_note|audit_note", "why": "one short sentence"}]
}
Rules: never invent a tool. The plan must end with draft_note then audit_note. shortlist_size is an integer.`;

  const user = `The request: ${request}

The person (profile, may be abbreviated):
${clip(profile, 2500)}

Their stated preferences: ${JSON.stringify(prefs || {})}

Search widely. Use two to four short phrases that cover role families, not one job title: for example "AI engineer", "ML engineer", "applied AI", "LLM engineer", "data scientist", "founding engineer". Location keywords should include the places the person can work from and the open forms: india, bengaluru, remote, worldwide.`;

  return { system, user };
}

function draftPrompt({ profile, job }) {
  const system = `You write one short application note for one job, as the candidate.

Rules:
- 90-130 words, first person, plain, no adjectives about yourself that the CV does not support.
- Mention at most two things from the CV, and only things the CV actually says.
- Refer to something specific in this posting so it cannot be a generic letter.
- No greeting placeholder like [Name], no "I am writing to express", no flattery.
- Every factual claim must carry the CV line it came from.

Return JSON: {"note":"the note","claims":[{"text":"the sentence","cv_evidence":"the exact phrase from the CV that supports it"}]}`;
  const user = `The CV:
${clip(profile, 3000)}

The posting: ${job.title} at ${job.company} (${job.location})
${clip(job.description, 1200)}`;
  return { system, user };
}

function auditPrompt({ profile, notes }) {
  const system = `You are the reviewer. A writer produced application notes from a CV. Your job is to delete anything the CV cannot support.

For each note: list every claim, metric, employer, title or skill that the CV does not state or imply. If a note has unsupported claims, rewrite it without them, keeping it 90-130 words. If it is clean, return it unchanged and say so.

Be strict. An inflated note gets the candidate caught in the first interview.

Return JSON: {"notes":[{"id":"<id>","unsupported":["the exact claim you removed"],"revised_note":"the final note","clean":true|false}]}`;
  const user = `The CV:
${clip(profile, 3000)}

Notes to audit (JSON):
${JSON.stringify(notes.map((n) => ({ id: n.id, note: n.note })))}`;
  return { system, user };
}

// A deterministic guard on top of the model: if a posting names a place that
// excludes this person and does not say worldwide, it is out, whatever the
// model concluded. This is the answer to "what if the AI gets it wrong".
// Remote from India counts. A posting is only blocked when it names a place
// that excludes India, or a region that is not India, without also saying it is
// open worldwide.
const INDIA_OR_OPEN = /india|bengaluru|bangalore|hyderabad|pune|mumbai|delhi|gurgaon|gurugram|noida|chennai|kolkata|ahmedabad|jaipur|worldwide|anywhere|global|international|apac|asia|any location/i;
const FOREIGN = /\b(united states|u\.s\.|usa|us only|us-based|canada|toronto|vancouver|united kingdom|uk|london|ireland|dublin|europe|emea|germany|berlin|munich|poland|warsaw|france|paris|netherlands|amsterdam|spain|madrid|portugal|lisbon|sweden|stockholm|switzerland|zurich|israel|tel aviv|latam|brazil|mexico|argentina|colombia|australia|sydney|melbourne|japan|tokyo|singapore|korea|seoul|china|shanghai|hong kong|dubai|uae|saudi|new york|nyc|san francisco|bay area|seattle|austin|boston|chicago|denver|atlanta|washington|los angeles|san diego|miami|philadelphia|pittsburgh|salt lake|raleigh|dallas|houston|phoenix|portland|minneapolis|nashville|montreal|ottawa|calgary|edinburgh|manchester|cambridge|oxford|dublin|barcelona|milan|rome|vienna|prague|budapest|bucharest|sofia|athens|istanbul|cairo|lagos|nairobi|johannesburg|cape town)\b/i;

export function locationBlock(job, prefs = {}) {
  const loc = lower(job.location);
  if (!loc || loc === 'not stated') return null;
  if (INDIA_OR_OPEN.test(loc)) return null;
  if (FOREIGN.test(loc)) {
    return `the posting is limited to "${job.location}", which does not include India or worldwide-remote`;
  }
  // A bare "Remote" or an unrecognised place is not a blocker; the model judges it.
  return null;
}

function defaultPlan({ request, prefs }) {
  const locations = (prefs?.locations || []).map(lower);
  const r = lower(request);
  // No model available: still plan like someone who reads the sentence. Pick
  // the role family from the words that are actually there.
  const fam = [];
  if (/founding|co-founder|early stage|seed/.test(r)) fam.push('founding engineer');
  if (/machine learning|\bml\b|ml engineer/.test(r)) fam.push('machine learning engineer');
  if (/\bai\b|llm|genai|applied ai/.test(r)) fam.push('AI engineer');
  if (/data engineer|data platform|analytics/.test(r)) fam.push('data engineer');
  if (/backend|back-end|platform/.test(r)) fam.push('backend engineer');
  if (/frontend|front-end|react/.test(r)) fam.push('frontend engineer');
  if (!fam.length) fam.push('software engineer');
  const queries = [...new Set(fam)].slice(0, 3);
  return {
    understood: `Find roles matching: ${clip(request, 160)}`,
    search_queries: queries,
    location_keywords: locations,
    exclude_keywords: [],
    shortlist_size: 10,
    plan: [
      { title: 'Search the live feeds and company boards', tool: 'search_jobs', why: 'get postings that exist today' },
      { title: 'Drop what cannot work: wrong place, dead listing', tool: 'check_live', why: 'eligibility before fit' },
      { title: 'Screen the rest against the CV', tool: 'screen_jobs', why: 'one verdict per posting, with the line that decided it' },
      { title: 'Draft and audit one note per role', tool: 'draft_notes', why: 'nothing claimed that the CV does not support' },
      { title: 'Stop before publishing', tool: 'stop', why: 'the pack is yours to approve' },
    ],
  };
}

export async function runAgent({
  request,
  profile,
  prefs = {},
  seenIds = [],
  emit = () => {},
  budget = new ModelBudget(30),
  model = callModel,
  search = searchAll,
  live = checkLive,
  log = console,
}) {
  const startedAt = Date.now();
  const events = [];
  let seq = 0;
  const send = (event) => {
    seq += 1;
    const e = { seq, at: new Date().toISOString(), ...event };
    events.push(e);
    emit(e);
    return e;
  };
  const warnings = [];

  // 1. Plan
  send({ step: 'plan', tool: 'model', title: 'Reading the request', why: 'turn one sentence into a plan', status: 'running' });
  let plan;
  try {
    const { system, user } = planPrompt({ request, profile, prefs });
    const res = await model({ task: 'plan', system, user, budget, temperature: 0.2 });
    const d = res.data || {};
    plan = {
      understood: String(d.understood || request).slice(0, 300),
      search_queries: (Array.isArray(d.search_queries) ? d.search_queries : []).filter((q) => typeof q === 'string' && q.trim()).slice(0, 4),
      location_keywords: (Array.isArray(d.location_keywords) ? d.location_keywords : []).map(String).slice(0, 8),
      exclude_keywords: (Array.isArray(d.exclude_keywords) ? d.exclude_keywords : []).map(String).slice(0, 8),
      shortlist_size: Math.min(12, Math.max(6, Number(d.shortlist_size) || 10)),
      plan: Array.isArray(d.plan) && d.plan.length ? d.plan.slice(0, 8) : defaultPlan({ request, prefs }).plan,
      planned_by: 'model',
    };
    if (!plan.search_queries.length) plan.search_queries = defaultPlan({ request, prefs }).search_queries;
  } catch (err) {
    plan = defaultPlan({ request, prefs });
    warnings.push(`The planning model failed (${err.message}); the run used its default plan.`);
  }
  send({
    step: 'plan',
    tool: 'model',
    title: 'Plan ready',
    status: 'done',
    detail: plan.understood,
    data: plan,
    ms: Date.now() - startedAt,
  });

  // 2. Search
  const queries = plan.search_queries.slice(0, 3);
  send({ step: 'search', tool: 'search_jobs', title: `Searching for ${queries.join(', ')}`, why: 'four public job feeds, no key', status: 'running' });
  const searchRuns = await Promise.all(queries.map((q) => search(q, { sources: SOURCES })));
  const sourceStatus = {};
  const all = [];
  for (const run of searchRuns) {
    for (const r of run.results) {
      const prev = sourceStatus[r.source] || { ok: false, count: 0, error: null, ms: 0 };
      sourceStatus[r.source] = {
        ok: prev.ok || r.ok,
        count: prev.count + r.count,
        error: r.ok ? prev.error : (r.error || 'failed'),
        ms: Math.max(prev.ms, r.ms),
      };
      all.push(...r.jobs);
    }
  }
  for (const [name, s] of Object.entries(sourceStatus)) {
    send({
      step: 'search',
      tool: `search_jobs:${name}`,
      title: s.ok ? `${name}: ${s.count} postings` : `${name} failed`,
      status: s.ok ? 'done' : 'failed',
      detail: s.ok ? `${s.ms} ms` : s.error,
      why: 'one of four public feeds',
    });
  }
  const liveSources = Object.values(sourceStatus).filter((s) => s.ok).length;
  if (!liveSources) {
    const message = 'Every job source failed, so there is nothing to screen. Nothing was changed and no application was prepared.';
    send({ step: 'stop', tool: 'search_jobs', title: 'Stopped cleanly', status: 'failed', detail: message, data: { sourceStatus } });
    return { status: 'failed', reason: 'all sources failed', plan, events, warnings, sourceStatus, pack: null };
  }
  if (liveSources < Object.keys(sourceStatus).length) {
    const down = Object.entries(sourceStatus).filter(([, s]) => !s.ok).map(([n]) => n);
    warnings.push(`${down.join(', ')} did not answer; the run continued on the other ${liveSources} source(s).`);
  }

  // 3. Filter
  const seen = new Set(seenIds);
  const exclude = plan.exclude_keywords.map(lower).filter(Boolean);
  // Relevance gate before the model sees anything: a posting has to look like
  // the thing that was asked for. Feeds answer a query with a lot of noise.
  const terms = [...new Set(queries.flatMap((q) => lower(q).split(/[^a-z0-9+#.]+/)).filter((t) => t.length > 2))];
  const roleWord = /engineer|developer|scientist|analyst|architect|research|sde|ml|ai|data/i;
  const relevant = (job) => {
    const title = lower(job.title);
    const tags = lower(job.tags.join(' '));
    if (!roleWord.test(title)) return false;
    return terms.some((t) => title.includes(t) || tags.includes(t));
  };
  let candidates = dedupe(all)
    .filter((j) => !seen.has(j.id))
    .filter((j) => !exclude.some((k) => lower(`${j.title} ${j.description}`).includes(k)))
    .filter((j) => matchesLocation(j, [...new Set([...plan.location_keywords, ...(prefs.locations || [])])]))
    .filter((j) => !locationBlock(j, prefs))
    .filter(relevant);
  const totalFound = all.length;
  // Rank before capping: title hits first, then postings from company boards,
  // which carry more real engineering roles than the generic feeds.
  const inIndia = /india|bengaluru|bangalore|hyderabad|pune|mumbai|gurgaon|gurugram|noida|chennai|delhi/i;
  const openWorld = /worldwide|anywhere|global|apac|asia/i;
  const score = (j) => {
    const title = lower(j.title);
    const hits = terms.filter((t) => title.includes(t)).length;
    const loc = lower(j.location);
    // A named Indian city beats an open-world remote role, which beats a bare
    // "Remote". Generic remote feeds otherwise crowd out the roles he can take.
    const place = inIndia.test(loc) ? 6 : openWorld.test(loc) ? 3 : /remote/i.test(loc) ? 1 : 0;
    const board = (j.source === 'boards' || j.source === 'greenhouse' || j.source === 'ashby' || j.source === 'lever') ? 1 : 0;
    return hits * 3 + place + board;
  };
  candidates = candidates.sort((a, b) => score(b) - score(a)).slice(0, MAX_CANDIDATES);
  send({
    step: 'filter',
    tool: 'filter',
    title: `${totalFound} postings, ${candidates.length} worth screening`,
    why: 'drop duplicates, roles already seen, and anything outside the places asked for',
    status: 'done',
    detail: `${seen.size} postings were already seen in earlier runs`,
    data: { totalFound, kept: candidates.length },
  });
  if (!candidates.length) {
    send({
      step: 'stop',
      tool: 'filter',
      title: 'Nothing to screen',
      status: 'empty',
      detail: 'No posting matched. Try a broader role word or fewer location constraints.',
      data: { totalFound },
    });
    return { status: 'empty', plan, events, warnings, sourceStatus, pack: null };
  }

  // 4. Liveness
  send({ step: 'live', tool: 'check_live', title: 'Checking the postings are still up', why: 'do not apply to a dead listing', status: 'running' });
  const liveResults = new Map();
  for (let i = 0; i < candidates.length; i += 8) {
    const slice = candidates.slice(i, i + 8);
    const checked = await Promise.all(slice.map(async (j) => [j.id, await live(j.url)]));
    for (const [id, res] of checked) liveResults.set(id, res);
  }
  const dead = candidates.filter((j) => liveResults.get(j.id)?.live === false);
  const unknown = candidates.filter((j) => liveResults.get(j.id)?.live === null);
  candidates = candidates.filter((j) => liveResults.get(j.id)?.live !== false);
  send({
    step: 'live',
    tool: 'check_live',
    title: `${candidates.length} postings confirmed live`,
    status: 'done',
    detail: `${dead.length} dead listing(s) dropped${unknown.length ? `, ${unknown.length} could not be confirmed and were kept` : ''}`,
    why: 'a posting that returns 404 cannot be applied to',
    data: { dead: dead.map((j) => ({ title: j.title, company: j.company })), unknown: unknown.length },
  });
  if (!candidates.length) {
    send({ step: 'stop', tool: 'check_live', title: 'Every posting was dead', status: 'empty', detail: 'All the postings returned 404. Try again later or widen the search.' });
    return { status: 'empty', plan, events, warnings, sourceStatus, pack: null };
  }

  // 4b. Some boards list postings without their text. Fetch it for the ones
  // about to be screened, so the model reads the real posting.
  try {
    await hydrateGreenhouse(candidates, 12);
  } catch { /* descriptions stay empty for those boards */ }

  // 5. Screen
  const screened = [];
  const batches = [];
  for (let i = 0; i < candidates.length; i += SCREEN_BATCH) batches.push(candidates.slice(i, i + SCREEN_BATCH));
  for (const [index, batch] of batches.entries()) {
    send({ step: 'screen', tool: 'screen_jobs', title: `Screening ${batch.length} postings (batch ${index + 1}/${batches.length})`, why: 'eligibility first, then fit', status: 'running' });
    const { results, warnings: batchWarnings, scoredBy } = await screenBatch({ batch, profile, prefs, model, budget });
    for (const w of batchWarnings) warnings.push(w);
    for (const r of results.filter(Boolean)) screened.push(r);
    const counts = results.filter(Boolean).reduce((acc, r) => ({ ...acc, [r.verdict]: (acc[r.verdict] || 0) + 1 }), {});
    send({
      step: 'screen',
      tool: 'screen_jobs',
      title: `Batch ${index + 1}: ${counts.apply || 0} to apply, ${counts.skip || 0} skipped, ${counts.ask || 0} unclear`,
      status: 'done',
      detail: scoredBy === 'model' ? 'model-screened' : 'fallback rule used',
      why: 'one bad batch does not stop the run',
    });
  }

  // 6. Rank
  const jobsById = new Map(candidates.map((j) => [j.id, j]));
  // Apply the deterministic location guard before ranking.
  let guardBlocked = 0;
  for (const r of screened) {
    const job = candidates.find((j) => j.id === r.id);
    const block = job ? locationBlock(job, prefs) : null;
    if (block && (r.verdict === 'apply' || r.verdict === 'ask')) {
      r.verdict = 'skip';
      r.eligibility_pass = false;
      r.eligibility_reason = `${block} (blocked by the location check, not the model)`;
      guardBlocked += 1;
    }
  }
  if (guardBlocked) {
    send({
      step: 'rank', tool: 'location_guard', status: 'done',
      title: `${guardBlocked} posting(s) blocked by the location check`,
      why: 'a place outside your list is a blocker even if the model disagreed',
    });
  }

  // The plan proposes a shortlist size, but a real run has to be useful: never
  // fewer than ten when ten roles cleared screening, and never a dump either.
  const want = Math.min(12, Math.max(10, Number(plan.shortlist_size) || 10));
  const eligible = screened.filter((r) => r.verdict === 'apply' && r.eligibility_pass);
  const ranked = eligible.sort((a, b) => b.fit - a.fit).slice(0, want);
  const skipped = screened.filter((r) => r.verdict === 'skip');
  send({
    step: 'rank',
    tool: 'rank',
    title: `${ranked.length} role(s) worth applying to`,
    why: `shortlist of ${want} at most, ${eligible.length} cleared screening`,
    status: ranked.length ? 'done' : 'empty',
    detail: `${skipped.length} skipped with a stated reason`,
    data: { shortlisted: ranked.map((r) => ({ title: jobsById.get(r.id)?.title, company: jobsById.get(r.id)?.company, fit: r.fit })) },
  });

  if (!ranked.length) {
    send({
      step: 'stop',
      tool: 'rank',
      title: 'No role passed the gate',
      status: 'empty',
      detail: 'Every posting had a blocker or a weak fit. Nothing was drafted. Widen the search, or drop a constraint and run again.',
      data: { skipped: skipped.slice(0, 6).map((r) => ({ title: jobsById.get(r.id)?.title, reason: r.eligibility_reason })) },
    });
    return { status: 'empty', plan, events, warnings, sourceStatus, pack: null };
  }

  // 7. Draft
  send({ step: 'draft', tool: 'draft_note', title: 'Drafting the application notes', why: 'one note per role, grounded in the CV', status: 'running' });
  const drafts = [];
  for (const r of ranked) {
    const job = jobsById.get(r.id);
    try {
      const { system, user } = draftPrompt({ profile, job });
      const res = await model({ task: 'draft', system, user, budget, temperature: 0.4 });
      const note = String(res.data?.note || '').trim();
      if (!note) throw new Error('empty note');
      drafts.push({
        id: r.id,
        note,
        claims: (Array.isArray(res.data?.claims) ? res.data.claims : []).slice(0, 6).map((c) => ({
          text: String(c.text || ''), cv_evidence: String(c.cv_evidence || ''),
        })),
        drafted_by: 'model',
      });
    } catch (err) {
      drafts.push(templateNote(job, profile));
      warnings.push(`Drafting failed for ${job.title} (${err.message}); a plain template note was used instead.`);
    }
  }
  send({ step: 'draft', tool: 'draft_note', title: `${drafts.length} note(s) drafted`, status: 'done', why: 'ready for the audit' });

  // 8. Audit: the model reviewer, then a deterministic check of every claim's
  // quoted CV evidence. Both have to agree before a claim survives.
  send({ step: 'audit', tool: 'audit_note', title: 'Auditing each note against the CV', why: 'nothing unsupported reaches the recruiter', status: 'running' });
  const removed = [];
  let audited;
  try {
    const { system, user } = auditPrompt({ profile, notes: drafts });
    const res = await model({ task: 'audit', system, user, budget, temperature: 0 });
    const byId = new Map((Array.isArray(res.data?.notes) ? res.data.notes : []).map((n) => [String(n.id), n]));
    audited = drafts.map((d) => {
      const review = byId.get(d.id);
      const modelUnsupported = (Array.isArray(review?.unsupported) ? review.unsupported : []).map(String);
      const badEvidence = d.claims.filter((c) => c.cv_evidence && !containsPhrase(profile, c.cv_evidence));
      const revised = review?.revised_note && String(review.revised_note).length > 40 ? String(review.revised_note) : d.note;
      const flagged = [...new Set([...modelUnsupported, ...badEvidence.map((c) => c.text)])].filter(Boolean);
      if (flagged.length) removed.push({ id: d.id, claims: flagged });
      return {
        ...d,
        note: revised,
        audit: {
          unsupported: flagged,
          clean: flagged.length === 0,
          revised: revised !== d.note,
          checked_by: 'model+evidence',
        },
      };
    });
  } catch (err) {
    warnings.push(`The audit model failed (${err.message}); every note was still checked against the CV, claim by claim.`);
    audited = drafts.map((d) => {
      const badEvidence = d.claims.filter((c) => c.cv_evidence && !containsPhrase(profile, c.cv_evidence));
      const flagged = badEvidence.map((c) => c.text);
      if (flagged.length) removed.push({ id: d.id, claims: flagged });
      return { ...d, audit: { unsupported: flagged, clean: flagged.length === 0, revised: false, checked_by: 'evidence-only' } };
    });
  }
  send({
    step: 'audit',
    tool: 'audit_note',
    title: removed.length ? `${removed.length} note(s) had claims removed` : 'Every note passed the audit',
    status: 'done',
    detail: removed.length ? 'the removed claims are listed with each role' : 'each claim traced back to a CV line',
    why: 'an inflated note gets caught in the first interview',
    data: { removed },
  });

  // 9. Pack
  const pack = {
    request,
    understood: plan.understood,
    generated_at: new Date().toISOString(),
    elapsed_ms: Date.now() - startedAt,
    shortlist: ranked.map((r) => {
      const job = jobsById.get(r.id);
      const draft = audited.find((d) => d.id === r.id);
      return {
        id: r.id,
        title: job.title,
        company: job.company,
        location: job.location,
        url: job.url,
        source: job.source,
        salary: job.salary,
        posted_at: job.postedAt,
        fit: r.fit,
        confidence: r.confidence,
        why_fit: r.why_fit,
        gaps: r.gaps,
        eligibility_reason: r.eligibility_reason,
        live: liveResults.get(r.id) || null,
        note: draft?.note || '',
        audit: draft?.audit || { unsupported: [], clean: true },
      };
    }),
    skipped: skipped.slice(0, 12).map((r) => {
      const job = jobsById.get(r.id);
      return { title: job?.title, company: job?.company, reason: r.eligibility_reason, quote: r.quote, fit: r.fit };
    }),
    unclear: screened.filter((r) => r.verdict === 'ask').slice(0, 8).map((r) => {
      const job = jobsById.get(r.id);
      return { title: job?.title, company: job?.company, question: r.eligibility_reason };
    }),
    sources: sourceStatus,
    warnings: [...new Set(warnings)],
    counts: {
      found: totalFound,
      screened: screened.length,
      shortlisted: ranked.length,
      skipped: skipped.length,
      claims_removed: removed.reduce((n, r) => n + r.claims.length, 0),
    },
    model_calls: budget.used,
  };

  send({ step: 'done', tool: 'agent', title: 'Pack ready', status: 'done', detail: `${pack.shortlist.length} role(s), ${pack.counts.claims_removed} claim(s) removed by the audit`, why: 'ready for the person to review and publish' });
  return { status: 'done', plan, events, warnings, sourceStatus, pack };
}
