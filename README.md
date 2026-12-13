---
title: Shortlist
emoji: ✅
colorFrom: teal
colorTo: gray
sdk: docker
app_port: 7860
pinned: false
---

# Shortlist

An agent that runs one person's weekly job hunt from start to finish: it searches live job feeds, judges whether you are actually eligible before it judges fit, drafts an application note per role, audits every note against your CV, and stops before anything is published.

Built for the Edvinci AI Hackathon 2026, problem statement PS-04.

- **Live app:** https://shortlist-n4ik.onrender.com (the free host sleeps when idle, so the first visit can take about 30 seconds to wake; after that it is instant)
- **Demo video:** https://drive.google.com/file/d/1Gb4tECP-qQ70UNXkkq13BSRCOPLBRTac/view?usp=sharing (91 seconds, a real run on the live app)
- **Demo script:** [DEMO.md](DEMO.md), timed to three minutes

---

## The user and the task

**The person:** Gaurav, a founder and engineer in Bengaluru, three years in, looking for a salaried AI engineering role. He has a CV, a shortlist of places he would move to, and about two hours on a Sunday.

**The task he actually has to do every week:** go through new postings across the boards, work out which ones he is eligible for (many are not: seniority, location, a stack he does not have, a visa he cannot get), then write something specific enough for each of the few that survive.

**Time by hand:** roughly four hours a week. Most of it is spent reading postings that turn out to be ineligible, and the writing part is the part he puts off, so applications go out late or not at all.

**With the agent:** one sentence, about ninety seconds of waiting, then a review. The measured run in `eval/` and on the live app is 60–120 seconds depending on how many postings come back, of which the person's own time is the minute it takes to read the pack and say yes or no.

What it saves is not the typing. It is the reading, and the decision about which postings are worth the effort at all.

## What it does, step by step

1. **Plan.** The model turns one sentence into a plan: search phrases, which location words count, how many roles to shortlist. The plan is shown before any tool runs.
2. **Search.** Six public sources and 72 company boards, queried in parallel, no API keys: Arbeitnow, Remotive, Remote OK, Jobicy, the Hacker News "Who is hiring?" thread, and the public job boards of 72 companies read straight from Greenhouse, Lever and Ashby. Each source reports its own success or failure in the UI, with its count and its latency.
3. **Filter.** Duplicates across boards are collapsed, roles seen in earlier runs are dropped, and postings outside the places asked for are removed.
4. **Liveness check.** Every surviving posting is fetched. A 404 means the listing is dead and it is dropped before anyone writes a note for it.
5. **Screen, eligibility first.** The model gets each posting and the CV. It decides eligibility (a hard blocker) before fit (a score), and has to quote the exact phrase that killed a posting. This is the part most job tools get backwards.
6. **Shortlist.** Eligible postings, ranked by fit, capped at the shortlist size from the plan.
7. **Draft.** One note per role, 90–130 words, grounded in the CV, referring to something specific in the posting, with every claim carrying the CV line it came from.
8. **Audit.** A second model pass, told to be strict, lists every claim the CV cannot support and rewrites the note without them. Then a deterministic check verifies each cited CV line actually appears in the CV. Both have to agree before a claim survives. Removed claims are shown per role, not hidden.
9. **Stop.** The pack is a draft until the person publishes it. Publishing is the one irreversible action, and it asks first.

## The interface

One page, no framework, no build step. The request box takes any sentence; the profile can be pasted or a CV can be uploaded as a PDF, TXT or MD and the text is read on the server and shown to the person before it is used. While a run is going, the pipeline strip fills in node by node (plan, search, filter, live check, screen, rank, draft, audit, pack), the counters in the header tick up to the numbers the run has actually reached, and each event lands in a live log. The shortlist arrives as cards that animate in, one per role, each with its fit ring, its why-fit lines, the note, and the audit result. Motion is CSS and the browser's own animation API, and it turns itself off under `prefers-reduced-motion`.

## How AI is used

The model is not a wrapper around a chat box; it does four different jobs with four different prompts, and each one has a defined failure path:

| Step | What the model does | If it fails |
| --- | --- | --- |
| Plan | Reads the request, picks search phrases and filters | Falls back to a default plan derived from the request; the run continues and says so |
| Screen | Eligibility before fit, with a quoted blocker for every skip | That batch is scored by a deterministic keyword rule, and the UI marks those cards as fallback-scored |
| Draft | Writes the note, and lists the CV line behind each claim | A plain template note built only from CV text, labelled as a template |
| Audit | Strict reviewer that deletes unsupported claims and rewrites | Every claim is still checked against the CV text directly |

Other model-adjacent decisions:

- **Validation, not trust.** Every model response is parsed as JSON with one repair round trip, then shape-checked field by field. Ids that were not in the batch are dropped. Values outside the allowed set (`verdict`, `confidence`) are clamped, not passed through.
- **Budget.** A run gets at most 30 model calls. Hitting the cap ends the run cleanly rather than spending without limit.
- **Pacing.** Gemini's free tier allows 15 requests a minute and one run makes about 23, so calls are spaced at least 4.3 seconds apart and a rate-limit answer backs off and retries instead of dropping that batch to the rule scorer. This is why a run takes about two and a half minutes; the alternative was a run that quietly degrades halfway through.
- **Grounded prompts.** The screening prompt is told, explicitly, that a silent posting is not a blocker and that it must not assume anything the profile does not show. The drafting prompt requires a CV quote per claim.
- **Checks its own output.** The audit step is the product feature that exists because the model's first draft is not trustworthy.

## Safety

- Nothing is sent to a recruiter, ever. The agent prepares; the person applies. The only action it can take is publishing a read-only pack page, and that is behind a confirmation dialog that lists every note going out.
- API keys stay server-side in Netlify environment variables. The browser never sees one.
- Sample data only. The app works from a CV the user pastes; the sample profile is fictional.
- Runs are rate-limited per workspace (6 an hour) so a shared link cannot be used to burn the free model tier.
- Sources that fail are named in the UI rather than quietly returning an empty shortlist.

## Architecture

```
public/                 vanilla HTML/CSS/JS, no build step
  index.html            the whole front end in one file: markup, styles, and the
                        polling, pipeline animation and publish dialog in one module
netlify/functions/      plain Request -> Response handlers, host-agnostic
  run-background.mjs    starts a run, returns 202, keeps working for up to 15 min
  status.mjs            polling endpoint for the run's events and pack
  publish.mjs           the gated irreversible step
  pack.mjs              serves a published pack as a plain page (/p/:id)
  workspace.mjs         profile, preferences, seen and applied roles
lib/
  agent.mjs             the loop: plan → search → filter → live → screen → draft → audit → pack
  screen.mjs            the screening prompt and its validation, shared with the eval
  sources.mjs           the six feed adapters and the liveness check
  ats.mjs               72 company boards read from Greenhouse, Lever and Ashby
  cv.mjs                turns an uploaded CV (PDF included) into the profile text
  heuristic.mjs         the deterministic fallback scorer
  filter.mjs            dedupe and location filtering
  llm.mjs               provider wrapper (Gemini, Groq, OpenRouter, mock) with retries and budget
  store.mjs             Netlify Blobs, with an in-memory fallback for local runs
  text.mjs              HTML stripping, keyword extraction, quote matching
eval/                   10 labelled postings and the harness that scores them
test/                   unit tests for the pure parts
```

Why a background function: the run takes 60–120 seconds and needs to show progress as it happens. The start endpoint answers `202` immediately and writes each step as it completes; the page polls `status` and renders steps as they land. The handlers are plain `Request -> Response` functions, so the same code runs on a Netlify-style host or inside the container in `scripts/serve.mjs`, which is what the deployed app uses.

## Memory between runs

The workspace stores the profile, the preferences, the ids of every posting the person has already been shown, and the roles they published. A second run is cheaper: it does not re-show the same roles, and it does not re-draft them. That is what makes it a weekly tool rather than a one-off demo.

## Run it locally

```bash
npm install
node scripts/serve.mjs     # http://localhost:8888
# or: docker build -t shortlist . && docker run -p 7860:7860 shortlist
```

The deployed app runs the same server in a container on Render's free tier. It sleeps after 15 minutes of no traffic, so the first visit can take about a minute to wake.

Environment variables (server side only):

```
LLM_PROVIDER=gemini          # or groq, openrouter, pollinations
GEMINI_API_KEY=...           # free tier from aistudio.google.com
# GROQ_API_KEY=...           # alternative free tier
```

`LLM_PROVIDER=pollinations` needs no key at all and is useful for a local run, but its free tier allows one reply every 45 seconds, which a ten-call run cannot live inside. It is a fallback for a laptop, not the deployed model.

With no key at all, `LLM_PROVIDER=mock` runs the whole pipeline on the deterministic fallback, which is useful for looking at the UI but is not the real thing.

Tests and eval:

```bash
npm test                     # 12 unit tests, no network, no key
node eval/run-eval.mjs       # 10 labelled postings, needs a model key
node scripts/dry-run.mjs     # full run in the terminal
```

## The evaluation

Ten hand-labelled postings against one profile: four that a good screener should accept, five it should reject, one that is genuinely ambiguous and should be escalated rather than guessed. `eval/run-eval.mjs` scores the model and the deterministic fallback on the same set so the two numbers are comparable. Results are written to `eval/results.json`.

Run on 12 December 2026 with Gemini 3.1 Flash Lite:

| | Correct | Escalated | Wrong |
| --- | --- | --- | --- |
| Model screening | **9 / 10** | 0 | 1 |
| Deterministic fallback | 5 / 10 | 0 | 5 |

The one model miss is the deliberately ambiguous posting, where it said "apply" instead of escalating. The fallback scores five of ten, which is the honest measure of what the app does when no model is configured: it rejects the obvious mismatches and has no judgement about the rest. Full table in `eval/results.json`.

## What runs where

| Piece | What it is |
| --- | --- |
| Host | Render free web service, Docker, Oregon. Sleeps after 15 minutes idle; first visit takes about a minute to wake. |
| State | In-process memory on the server, plus the browser carrying the seen-roles list, so a restart does not repeat roles. |
| Model | Google Gemini (3.1 Flash Lite) on the free tier, key held in the host's environment. With no key the app runs the deterministic fallback and says so in the UI. |
| Jobs | Arbeitnow, Remotive, Remote OK, Jobicy, Hacker News, and 72 company boards via Greenhouse, Lever and Ashby. All public, none require a key. |

## Limits, honestly

- The generic feeds skew remote and Western, which is why the company boards matter: they carry the India-based roles (Bengaluru, Hyderabad, Pune) that the feeds do not. Even so, a default run screens 60 postings and shortlists whatever clears eligibility, which in testing has been anywhere from four to ten. It never pads the list to hit a number, and it reports how many postings it actually pulled and screened, so the gap is never hidden. LinkedIn, Naukri and Wellfound have no free API, so this is the ceiling of what the app can see.
- A deterministic location guard overrides the model: if a posting names a place outside the person's list and does not say worldwide, it is dropped even when the model said apply. In testing the model was too generous about "Remote (Poland)" and the guard caught it.
- The audit catches claims that contradict or are absent from the CV. It cannot catch a true claim that is simply a bad fit for the role.
- Eligibility is judged from the posting text. If a posting hides a requirement in an application form, the agent cannot see it; that is what the "ask" verdict is for.
- Published packs are public to anyone with the link, by design, and are not indexed.
- The model's own judgement is the weak point in the loop, which is why eligibility is separated from fit, every skip carries a quote, and a second pass audits the output.

## What was used

Libraries and services: Node 22, Netlify Functions and Blobs, Google Gemini free tier (or Groq free tier), Arbeitnow, Remotive, Remote OK and Hacker News Algolia APIs. No paid tier, no card, no paid API. No framework on the frontend, no build step.

Commit history shows the build inside the 48-hour window. The code was written with an AI coding assistant (Instinct, an agent that runs in the author's own workspace) with Gaurav directing scope, product decisions and review; every step above was run and checked against the live sources as it was built. That is disclosed here because the rules ask for it.
