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

const PIPE = [
  ['plan', 'Plan'], ['search', 'Search'], ['filter', 'Filter'], ['live', 'Live'],
  ['screen', 'Screen'], ['rank', 'Rank'], ['draft', 'Draft'], ['audit', 'Audit'], ['done', 'Pack'],
];

const state = {
  workspaceId: localStorage.getItem('shortlist.ws') || null,
  runId: null,
  poll: null,
  pack: null,
  selected: new Set(),
  seen: new Set(),
  steps: {},
  counters: { pulled: 0, screened: 0, short: 0 },
};

const show = (el) => el.classList.remove('hidden');
const hide = (el) => el.classList.add('hidden');
const esc = (s = '') => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// --- small motion helpers -------------------------------------------------
const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;

function tick(el, to, ms = 900) {
  if (!el) return;
  const from = Number(el.textContent) || 0;
  if (reduced || from === to) { el.textContent = String(to); return; }
  const t0 = performance.now();
  const step = (t) => {
    const p = Math.min(1, (t - t0) / ms);
    const eased = 1 - (1 - p) ** 3;
    el.textContent = String(Math.round(from + (to - from) * eased));
    if (p < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

// --- workspace ------------------------------------------------------------
async function ensureWorkspace() {
  if (state.workspaceId) return state.workspaceId;
  const res = await fetch(api('workspace'), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({}) });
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
  if (data.profile) { $('#profile').value = data.profile; }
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
      body: JSON.stringify({ id, profile: profileText(), prefs: readPrefs() }),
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

function profileText() {
  return ($('#profile').value || $('#profile2').value || '').trim();
}

// --- CV upload ------------------------------------------------------------
function setCvStatus(text, kind = '') {
  const el = $('#cvstatus');
  el.textContent = text;
  el.className = `cvstatus ${kind}`;
}

async function readFile(file) {
  if (!file) return;
  if (file.size > 6 * 1024 * 1024) { setCvStatus('That file is larger than 6 MB.', 'bad'); return; }
  setCvStatus(`Reading ${file.name}…`);
  const buf = await file.arrayBuffer();
  let binary = '';
  const bytes = new Uint8Array(buf);
  for (let i = 0; i < bytes.length; i += 1) binary += String.fromCharCode(bytes[i]);
  try {
    const res = await fetch(api('cv'), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: file.name, base64: btoa(binary) }),
    });
    const data = await res.json();
    if (!data.ok) { setCvStatus(data.error || 'That file could not be read.', 'bad'); return; }
    const box = $('#profile2');
    box.value = data.text;
    box.classList.remove('hidden');
    show(box);
    setCvStatus(`${file.name} read: ${data.chars.toLocaleString()} characters of text. Edit it below if anything is missing.`, 'ok');
    queueSave();
  } catch {
    setCvStatus('The upload failed. Try again, or paste the text.', 'bad');
  }
}

// --- pipeline -------------------------------------------------------------
function renderPipelineShell() {
  const wrap = $('#pipeline');
  wrap.innerHTML = '';
  PIPE.forEach(([key, label], i) => {
    const node = document.createElement('div');
    node.className = 'pnode';
    node.dataset.key = key;
    node.innerHTML = `<div class="pdot"></div><div class="plabel">${label}</div><div class="pcount"></div>`;
    wrap.appendChild(node);
    if (i < PIPE.length - 1) {
      const line = document.createElement('div');
      line.className = 'pline';
      wrap.appendChild(line);
    }
  });
}

function advancePipeline(stepKey, counts = {}) {
  const idx = PIPE.findIndex(([k]) => k === stepKey);
  if (idx < 0) return;
  const nodes = [...document.querySelectorAll('.pnode')];
  const lines = [...document.querySelectorAll('.pline')];
  nodes.forEach((n, i) => {
    n.classList.toggle('done', i < idx || stepKey === 'done');
    n.classList.toggle('on', i === idx && stepKey !== 'done');
  });
  lines.forEach((l, i) => l.classList.toggle('done', i < idx));
  if (counts.pulled) { state.counters.pulled = counts.pulled; tick($('#statpulled'), counts.pulled); }
  if (counts.screened) { state.counters.screened = counts.screened; tick($('#statscreened'), counts.screened); }
  if (counts.short) { state.counters.short = counts.short; tick($('#statshort'), counts.short); }
}

// --- events ---------------------------------------------------------------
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

function renderEvents(events) {
  const ol = $('#events');
  let added = false;
  for (const e of events) {
    const key = `${e.seq}|${e.status}`;
    if (state.seen.has(key)) continue;
    state.seen.add(key);
    ol.appendChild(eventRow(e));
    added = true;
  }
  if (added) ol.lastElementChild?.scrollIntoView({ block: 'nearest', behavior: reduced ? 'auto' : 'smooth' });
  const last = events[events.length - 1];
  if (last) {
    const counts = {};
    if (last.step === 'filter' && last.data) counts.pulled = last.data.totalFound;
    if (last.step === 'filter' && last.data) counts.screened = last.data.kept;
    if (last.step === 'rank' && last.data?.shortlisted) counts.short = last.data.shortlisted.length;
    advancePipeline(last.step, counts);
  }
}

function renderPlan(plan) {
  if (!plan?.plan) return;
  $('#understood').textContent = plan.understood || '';
  const ol = $('#plan');
  ol.innerHTML = '';
  for (const step of plan.plan) {
    const li = document.createElement('li');
    const b = document.createElement('b');
    b.textContent = step.title;
    li.appendChild(b);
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

function setPill(status) {
  const pill = $('#statuspill');
  pill.textContent = status === 'running' ? 'running' : status;
  pill.className = `pill ${status === 'running' ? '' : status}`;
}

// --- pack -----------------------------------------------------------------
function renderPack(pack) {
  state.pack = pack;
  state.selected = new Set(pack.shortlist.map((s) => s.id));
  $('#packmeta').textContent = `${pack.shortlist.length} roles · ${pack.counts.found} postings pulled · ${pack.counts.screened} screened · ${pack.counts.claims_removed} claim(s) removed by the audit · ${(pack.elapsed_ms / 1000).toFixed(0)}s`;
  tick($('#statpulled'), pack.counts.found);
  tick($('#statscreened'), pack.counts.screened);
  tick($('#statshort'), pack.shortlist.length);
  const wrap = $('#roles');
  wrap.innerHTML = '';
  pack.shortlist.forEach((role, i) => {
    const card = document.createElement('article');
    card.className = 'role';
    card.style.setProperty('--i', String(i));
    card.style.setProperty('--fit', String(role.fit));
    card.innerHTML = `
      <header>
        <div>
          <h3>${i + 1}. ${esc(role.title)} <span class="co">at ${esc(role.company)}</span></h3>
          <p class="meta">${esc(role.location)} · ${esc(role.source)}${role.salary ? ` · ${esc(role.salary)}` : ''} · <a href="${esc(role.url)}" target="_blank" rel="noopener">apply link</a></p>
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
      } catch { btn.textContent = 'Copy failed'; }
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
    skipped.innerHTML = `<summary><strong>${pack.skipped.length} roles skipped, with reasons</strong></summary>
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

// --- run ------------------------------------------------------------------
async function startRun() {
  const request = $('#request').value.trim();
  const profile = profileText();
  if (request.length < 8) { $('#runhint').textContent = 'Write a sentence about what you want first.'; return; }
  if (profile.length < 80) { $('#runhint').textContent = 'Paste a profile or upload a CV, so the agent has something true to work from.'; return; }

  const id = await ensureWorkspace();
  $('#run').disabled = true;
  $('#runhint').textContent = 'Running. The pipeline fills in as it goes.';
  hide($('#packwrap'));
  hide($('#planwrap'));
  hide($('#empty'));
  hide($('#published'));
  show($('#runwrap'));
  $('#events').innerHTML = '';
  state.seen = new Set();
  renderPipelineShell();
  advancePipeline('plan');
  setPill('running');

  const bytes = new Uint8Array(9);
  crypto.getRandomValues(bytes);
  const runId = `run_${[...bytes].map((b) => b.toString(16).padStart(2, '0')).join('')}`;
  state.runId = runId;

  const res = await fetch(api('run-background'), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      runId, request, profile, prefs: readPrefs(), workspaceId: id,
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
  if (!res.ok) { state.poll = setTimeout(poll, 1200); return; }
  const data = await res.json();
  if (data.plan) renderPlan(data.plan);
  renderEvents(data.events || []);
  renderWarnings(data.warnings || []);
  setPill(data.status);
  if (data.status === 'running') { state.poll = setTimeout(poll, 1200); return; }
  $('#run').disabled = false;
  $('#runhint').textContent = data.status === 'done'
    ? 'Done. Read the notes, then publish if you are happy.'
    : 'The run stopped without a pack. The reason is in the progress list.';
  if (data.pack) {
    renderPack(data.pack);
    if (Array.isArray(data.pack.seenIds)) localStorage.setItem('shortlist.seen', JSON.stringify(data.pack.seenIds.slice(-500)));
  }
}

// --- publish --------------------------------------------------------------
function openModal() {
  const list = $('#modallist');
  list.innerHTML = '';
  for (const role of state.pack.shortlist.filter((s) => state.selected.has(s.id))) {
    const li = document.createElement('li');
    li.textContent = `${role.title} at ${role.company}`;
    list.appendChild(li);
  }
  show($('#modal'));
}

async function confirmPublish() {
  $('#confirm').disabled = true;
  const res = await fetch(api('publish'), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ runId: state.runId, workspaceId: state.workspaceId, selectedIds: [...state.selected] }),
  });
  $('#confirm').disabled = false;
  hide($('#modal'));
  if (!res.ok) {
    $('#published').innerHTML = '<p>Publishing failed. Nothing was published.</p>';
    show($('#published'));
    return;
  }
  const data = await res.json();
  const link = new URL(data.url, location.href).href;
  $('#published').innerHTML = `<p class="big">Published. ${data.count} role(s) marked applied.</p>
    <p><a href="${esc(link)}" target="_blank" rel="noopener">${esc(link)}</a></p>
    <p class="hint">That page is public and lists the roles you kept. Nothing was sent to any employer.</p>`;
  show($('#published'));
  $('#published').scrollIntoView({ block: 'center', behavior: reduced ? 'auto' : 'smooth' });
}

// --- wiring ---------------------------------------------------------------
$('#run').addEventListener('click', startRun);
$('#publish').addEventListener('click', openModal);
$('#cancel').addEventListener('click', () => hide($('#modal')));
$('#confirm').addEventListener('click', confirmPublish);
$('#profile').addEventListener('input', queueSave);
$('#profile2').addEventListener('input', queueSave);
$('#locations').addEventListener('input', queueSave);
$('#years').addEventListener('input', queueSave);
$('#remote').addEventListener('change', queueSave);

$('#tabpaste').addEventListener('click', () => {
  $('#tabpaste').classList.add('on'); $('#tabupload').classList.remove('on');
  $('#tabpaste').setAttribute('aria-selected', 'true'); $('#tabupload').setAttribute('aria-selected', 'false');
  show($('#panepaste')); hide($('#paneupload'));
});
$('#tabupload').addEventListener('click', () => {
  $('#tabupload').classList.add('on'); $('#tabpaste').classList.remove('on');
  $('#tabupload').setAttribute('aria-selected', 'true'); $('#tabpaste').setAttribute('aria-selected', 'false');
  show($('#paneupload')); hide($('#panepaste'));
  if ($('#profile2').value) $('#profile').value = $('#profile2').value;
});

$('#cvfile').addEventListener('change', (ev) => readFile(ev.target.files?.[0]));
const drop = $('#cvdrop');
['dragenter', 'dragover'].forEach((t) => drop.addEventListener(t, (ev) => { ev.preventDefault(); drop.classList.add('over'); }));
['dragleave', 'drop'].forEach((t) => drop.addEventListener(t, (ev) => { ev.preventDefault(); drop.classList.remove('over'); }));
drop.addEventListener('drop', (ev) => readFile(ev.dataTransfer?.files?.[0]));

$('#sample').addEventListener('click', () => {
  $('#profile').value = SAMPLE_CV;
  $('#profile2').value = SAMPLE_CV;
  $('#locations').value = 'bengaluru, india, remote';
  $('#years').value = '3';
  queueSave();
});
for (const btn of document.querySelectorAll('#examples button')) {
  btn.addEventListener('click', () => { $('#request').value = btn.dataset.fill; });
}

// First paint: numbers tick up, saved profile loads.
requestAnimationFrame(() => {
  for (const el of document.querySelectorAll('[data-count]')) {
    const to = Number(el.dataset.count);
    if (to) tick(el, to, 1100);
  }
});
loadWorkspace();
