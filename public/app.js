// Frontend. No framework: the interesting part is on the server, and a small
// file is easier to read in a review.

const $ = (sel) => document.querySelector(sel);
const api = (path) => `/.netlify/functions/${path}`;

const SAMPLE_CV = `Gaurav Jain — AI engineer, Bengaluru
3 years building data and ML systems in production.

Experience
- Co-founder & CTO, Rein (2026). Built a verification control plane for invoice-based lending: document extraction, rule checks and an audit trail, used by two design partners.
- CRO / engineer, Snapbooks (2026). Accounting assistant over WhatsApp: 1,000+ registered users, 100+ weekly active. Wrote the extraction and reconciliation pipeline in Python.
- Credit risk associate, Goldman Sachs (2023-2025). Owned tail-risk models on a ~$100B asset-backed securities portfolio; the numbers went into memos read by credit leadership.
- Built LLM tool-calling agents with retrieval over private documents; deployed on Azure Functions with Cosmos DB.

Education
- IIT Kharagpur, Integrated Masters in Mathematics and Computing, 2024.

Skills: Python, TypeScript, SQL, PyTorch, FastAPI, Postgres, Azure, LLM tool calling, RAG, evaluation harnesses.

Looking for: AI or ML engineering roles, Bengaluru or remote India, 2-4 years of experience level, product-focused teams.`;

const state = {
  workspaceId: localStorage.getItem('shortlist.ws') || null,
  runId: null,
  poll: null,
  pack: null,
  selected: new Set(),
};

function show(el) { el.classList.remove('hidden'); }
function hide(el) { el.classList.add('hidden'); }

async function ensureWorkspace() {
  if (state.workspaceId) return state.workspaceId;
  const res = await fetch(api('workspace'), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({}),
  });
  const data = await res.json();
  state.workspaceId = data.id;
  localStorage.setItem('shortlist.ws', data.id);
  return data.id;
}

async function loadWorkspace() {
  const id = await ensureWorkspace();
  const res = await fetch(`${api('workspace')}?id=${encodeURIComponent(id)}`);
  if (!res.ok) return;
  const data = await res.json();
  if (data.profile) $('#profile').value = data.profile;
  const p = data.prefs || {};
  $('#locations').value = (p.locations || []).join(', ');
  $('#years').value = p.yearsExperience || '';
  $('#remote').checked = Boolean(p.remoteOnly);
  if (data.seen) $('#saved').textContent = `Saved. ${data.seen} postings already seen, ${data.applied || 0} marked applied.`;
}

let saveTimer;
function queueSave() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(async () => {
    const id = await ensureWorkspace();
    await fetch(api('workspace'), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        id,
        profile: $('#profile').value,
        prefs: readPrefs(),
      }),
    });
    $('#saved').textContent = 'Saved.';
  }, 700);
}

function readPrefs() {
  return {
    locations: $('#locations').value.split(',').map((s) => s.trim()).filter(Boolean),
    yearsExperience: Number($('#years').value) || 0,
    remoteOnly: $('#remote').checked,
  };
}

function setPill(status) {
  const pill = $('#statuspill');
  pill.textContent = status === 'running' ? 'running' : status;
  pill.className = `pill ${status === 'running' ? '' : status}`;
}

function eventRow(e) {
  const li = document.createElement('li');
  const dot = document.createElement('span');
  dot.className = `dot ${e.status === 'running' ? 'running' : (e.status === 'failed' ? 'failed' : (e.status === 'empty' ? 'empty' : ''))}`;
  const body = document.createElement('div');
  const title = document.createElement('div');
  title.className = 't';
  title.textContent = e.title || e.step;
  if (e.tool) {
    const tag = document.createElement('span');
    tag.className = 'tool';
    tag.textContent = e.tool;
    title.appendChild(tag);
  }
  body.appendChild(title);
  if (e.detail) {
    const d = document.createElement('div');
    d.className = 'd';
    d.textContent = e.detail;
    body.appendChild(d);
  }
  li.append(dot, body);
  return li;
}

function renderPlan(plan) {
  if (!plan?.plan) return;
  $('#understood').textContent = plan.understood || '';
  const ol = $('#plan');
  ol.innerHTML = '';
  for (const step of plan.plan) {
    const li = document.createElement('li');
    li.textContent = step.title;
    if (step.tool) {
      const tag = document.createElement('span');
      tag.className = 'tool';
      tag.textContent = step.tool;
      li.appendChild(tag);
    }
    if (step.why) {
      const why = document.createElement('span');
      why.className = 'why';
      why.textContent = step.why;
      li.appendChild(why);
    }
    ol.appendChild(li);
  }
  show($('#planwrap'));
}

function renderWarnings(list) {
  if (!list?.length) { hide($('#warnings')); return; }
  $('#warnings').innerHTML = '';
  for (const w of list) {
    const p = document.createElement('p');
    p.textContent = w;
    $('#warnings').appendChild(p);
  }
  show($('#warnings'));
}

function renderEvents(events) {
  const ol = $('#events');
  ol.innerHTML = '';
  for (const e of events) ol.appendChild(eventRow(e));
  const last = events[events.length - 1];
  if (last) ol.lastElementChild?.scrollIntoView({ block: 'nearest' });
}

function renderPack(pack) {
  state.pack = pack;
  state.selected = new Set(pack.shortlist.map((s) => s.id));
  $('#packmeta').textContent = `${pack.shortlist.length} role(s) · ${pack.counts.claims_removed} claim(s) removed by the audit · ${(pack.elapsed_ms / 1000).toFixed(0)}s`;
  const wrap = $('#roles');
  wrap.innerHTML = '';
  pack.shortlist.forEach((role, i) => {
    const card = document.createElement('article');
    card.className = 'role';
    card.innerHTML = `
      <header>
        <div>
          <h3>${i + 1}. ${esc(role.title)} <span class="co">at ${esc(role.company)}</span></h3>
          <p class="meta">${esc(role.location)} · ${esc(role.source)}${role.salary ? ` · ${esc(role.salary)}` : ''} · <a href="${esc(role.url)}" target="_blank" rel="noopener">posting</a></p>
        </div>
        <div class="fit"><b>${role.fit}</b><span>fit</span></div>
      </header>
      <h4>Why this one</h4>
      <ul>${(role.why_fit || []).map((w) => `<li>${esc(w)}</li>`).join('')}</ul>
      ${(role.gaps || []).length ? `<h4>Gaps to address</h4><ul>${role.gaps.map((g) => `<li>${esc(g)}</li>`).join('')}</ul>` : ''}
      <h4>Application note</h4>
      <p class="note">${esc(role.note)}</p>
      ${role.audit?.unsupported?.length
    ? `<p class="audit">Audit removed ${role.audit.unsupported.length} unsupported claim(s): ${role.audit.unsupported.map(esc).join('; ')}</p>`
    : '<p class="audit clean">Audit passed: every claim traces back to your CV.</p>'}
      <div class="rolefoot">
        <button type="button" class="ghost small" data-copy="${esc(role.id)}">Copy note</button>
        <label class="pick"><input type="checkbox" checked data-id="${esc(role.id)}"> Include in the published pack</label>
      </div>
    `;
    card.querySelector('[data-copy]').addEventListener('click', async (ev) => {
      const btn = ev.currentTarget;
      try {
        await navigator.clipboard.writeText(role.note);
        btn.textContent = 'Copied';
        setTimeout(() => { btn.textContent = 'Copy note'; }, 1500);
      } catch {
        btn.textContent = 'Copy failed';
      }
    });
    card.querySelector('input[type="checkbox"]').addEventListener('change', (ev) => {
      if (ev.target.checked) state.selected.add(role.id);
      else state.selected.delete(role.id);
      updatePublishButton();
    });
    wrap.appendChild(card);
  });

  if (pack.skipped?.length) {
    const skipped = document.createElement('details');
    skipped.className = 'card';
    skipped.innerHTML = `<summary><strong>${pack.skipped.length} role(s) skipped, with reasons</strong></summary>
      <ul>${pack.skipped.map((s) => `<li>${esc(s.title)} at ${esc(s.company)} — ${esc(s.reason)}${s.quote ? ` <em>("${esc(s.quote)}")</em>` : ''}</li>`).join('')}</ul>`;
    wrap.appendChild(skipped);
  }

  show($('#packwrap'));
  updatePublishButton();
}

function updatePublishButton() {
  const btn = $('#publish');
  btn.disabled = state.selected.size === 0;
  btn.textContent = state.selected.size ? `Review and publish ${state.selected.size}` : 'Nothing selected';
}

function esc(s = '') {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

async function startRun() {
  const request = $('#request').value.trim();
  const profile = $('#profile').value.trim();
  if (request.length < 8) { $('#runhint').textContent = 'Write a sentence about what you want first.'; return; }
  if (profile.length < 80) { $('#runhint').textContent = 'Paste a profile or load the sample, so the agent has something true to work from.'; return; }

  const id = await ensureWorkspace();
  $('#run').disabled = true;
  $('#runhint').textContent = 'Running. This takes 40-90 seconds.';
  hide($('#packwrap'));
  hide($('#planwrap'));
  hide($('#empty'));
  show($('#runwrap'));
  $('#events').innerHTML = '';
  setPill('running');

  // The browser owns the run id so polling can start before the background
  // function has finished its first step.
  const bytes = new Uint8Array(9);
  crypto.getRandomValues(bytes);
  const runId = `run_${[...bytes].map((b) => b.toString(16).padStart(2, '0')).join('')}`;
  state.runId = runId;

  const res = await fetch(api('run-background'), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      runId,
      request,
      profile,
      prefs: readPrefs(),
      workspaceId: id,
      // The browser keeps the memory of what has already been shown, so it
      // survives the host restarting the container.
      seenIds: JSON.parse(localStorage.getItem('shortlist.seen') || '[]'),
    }),
  });
  if (!res.ok) {
    $('#run').disabled = false;
    state.runId = null;
    $('#runhint').textContent = res.status === 429
      ? 'Too many runs in the last hour. Try again a little later.'
      : 'The run could not start. Check the profile and try again.';
    setPill('failed');
    return;
  }
  poll();
}

async function poll() {
  if (!state.runId) return;
  const res = await fetch(`${api('status')}?id=${encodeURIComponent(state.runId)}`);
  if (!res.ok) {
    // The record may not be written yet; try again shortly.
    state.poll = setTimeout(poll, 1200);
    return;
  }
  const data = await res.json();
  if (data.plan) renderPlan(data.plan);
  renderEvents(data.events || []);
  renderWarnings(data.warnings || []);
  setPill(data.status);
  if (data.status === 'running') {
    state.poll = setTimeout(poll, 1200);
    return;
  }
  $('#run').disabled = false;
  $('#runhint').textContent = data.status === 'done'
    ? 'Done. Review the notes below, then publish if you are happy.'
    : 'The run stopped without a pack. The reason is in the progress list above.';
  if (data.pack) {
    renderPack(data.pack);
    if (Array.isArray(data.pack.seenIds)) {
      localStorage.setItem('shortlist.seen', JSON.stringify(data.pack.seenIds.slice(-500)));
    }
  }
}

function openModal() {
  const list = $('#modallist');
  list.innerHTML = '';
  for (const role of state.pack.shortlist.filter((s) => state.selected.has(s.id))) {
    const li = document.createElement('li');
    li.textContent = `${role.title} at ${role.company} — ${role.note.slice(0, 110)}…`;
    list.appendChild(li);
  }
  show($('#modal'));
}

async function confirmPublish() {
  $('#confirm').disabled = true;
  const res = await fetch(api('publish'), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      runId: state.runId,
      workspaceId: state.workspaceId,
      selectedIds: [...state.selected],
    }),
  });
  $('#confirm').disabled = false;
  hide($('#modal'));
  if (!res.ok) {
    $('#published').textContent = 'Publishing failed. Nothing was published.';
    show($('#published'));
    return;
  }
  const data = await res.json();
  const link = new URL(data.url, location.href).href;
  $('#published').innerHTML = `Published: <a href="${esc(link)}" target="_blank" rel="noopener">${esc(link)}</a> · ${data.count} role(s) marked applied.`;
  show($('#published'));
}

$('#run').addEventListener('click', startRun);
$('#publish').addEventListener('click', openModal);
$('#cancel').addEventListener('click', () => hide($('#modal')));
$('#confirm').addEventListener('click', confirmPublish);
$('#profile').addEventListener('input', queueSave);
$('#locations').addEventListener('input', queueSave);
$('#years').addEventListener('input', queueSave);
$('#remote').addEventListener('change', queueSave);
$('#sample').addEventListener('click', () => {
  $('#profile').value = SAMPLE_CV;
  $('#locations').value = 'bengaluru, india, remote';
  $('#years').value = '3';
  queueSave();
});
for (const btn of document.querySelectorAll('#examples button')) {
  btn.addEventListener('click', () => { $('#request').value = btn.dataset.fill; });
}

loadWorkspace().catch(() => {});
