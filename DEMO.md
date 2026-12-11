# Demo script (3 minutes)

Recorded as a screen capture of the live app, no cuts inside the run so the timing is real.

## 0:00 – 0:20 · The person and the task

> "This is Gaurav. He is three years into an engineering career in Bengaluru and he is looking for a salaried AI role. Every week he does the same thing: opens four job boards, reads maybe sixty postings, works out which ones he is even eligible for, then writes a note for the few that survive. That is about four hours, most of it wasted on postings that were never going to work."

## 0:20 – 0:35 · What the agent does instead

> "Shortlist takes one sentence from him and finishes the task: it searches, it decides eligibility before fit, it drafts the applications, and it audits its own writing against his CV. It stops before anything leaves the building."

## 0:35 – 2:15 · The live run

1. Click **Load a sample** to fill the profile. Say: "This is the only thing it will ever claim about him, and the audit at the end enforces that."
2. Press **Run the agent**.
3. Narrate the steps as they appear, in this order:
   - **Plan** — "it wrote a plan before touching a tool, and here it is: the search phrases, the places that count, how many roles to shortlist."
   - **Search** — "four public feeds in parallel. Watch the per-source lines: each one reports how many postings it returned and how long it took. When one is slow or down, the run says so and continues."
   - **Filter** — "sixty-something postings collapse to the ones that are new, in the right place, and not already seen."
   - **Liveness** — "it fetches every posting. Dead listings get dropped before anyone wastes a note on them."
   - **Screen** — "this is the part other tools get backwards. Eligibility first: a hard blocker or not. Only then fit. Every skip carries the exact phrase from the posting that killed it."
   - **Draft and audit** — "one note per role. Then a second model pass, told to be strict, deletes anything the CV cannot support. If it removes a claim, the card says which claim and why. Nothing inflated reaches a recruiter."
4. Point at one role card: the fit score, the reasons, the gaps, the note, and the audit line.

## 2:15 – 2:40 · The confirmation step

> "Publishing is the only thing here that cannot be undone, so it asks first."

Click **Review and publish** → the dialog lists exactly which notes will go out → **Yes, publish** → open the published link and show the read-only page a recruiter or a friend could read on a phone.

## 2:40 – 3:00 · Failure and the honest number

Show the run that stops: a source that failed, or "no role passed the gate, widen the search". Say:

> "When it cannot do the job properly it says so instead of inventing a shortlist. By hand this is four hours a week. Here it is ninety seconds and a minute of reading. The agent does the reading; he still makes the call."

## Recording notes

- Screen size 1440×900, browser at 100%, no notifications.
- Do not speed up the run; the waiting is the point, and the progress list is what judges are scoring.
- Keep the pointer still during the audit step so the removed claim is readable.
