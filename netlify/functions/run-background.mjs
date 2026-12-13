// POST /.netlify/functions/run-background
// Starts one agent run. Netlify answers the caller with 202 immediately and
// this function keeps going for up to 15 minutes, writing progress as it goes.

import { runAgent } from '../../lib/agent.mjs';
import { ModelBudget, providerName } from '../../lib/llm.mjs';
import { newId, putJson, getJsonValue, runKey, loadWorkspace, saveWorkspace } from '../../lib/store.mjs';

const MAX_PROFILE = 20000;
const MAX_REQUEST = 2000;

export default async (req) => {
  let body;
  try {
    body = await req.json();
  } catch {
    return new Response('bad json', { status: 400 });
  }

  const request = String(body.request || '').trim().slice(0, MAX_REQUEST);
  if (request.length < 8) return new Response('request too short', { status: 400 });

  const workspaceId = String(body.workspaceId || '').slice(0, 64) || null;
  const ws = await loadWorkspace(workspaceId);
  const profile = String(body.profile || ws.profile || '').slice(0, MAX_PROFILE);
  // Seen ids can come from the browser as well as from the store, so the
  // memory survives the container being restarted.
  const clientSeen = Array.isArray(body.seenIds) ? body.seenIds.map(String).slice(-500) : [];
  const prefs = { ...(ws.prefs || {}), ...(body.prefs || {}) };

  if (profile.trim().length < 80) {
    return new Response('profile too short', { status: 400 });
  }

  // Simple abuse guard: a handful of runs per workspace per hour.
  const hourAgo = Date.now() - 3600_000;
  const recent = (ws.runs || []).filter((r) => r.at > hourAgo);
  if (recent.length >= 6) {
    return new Response('rate limited', { status: 429 });
  }

  // The browser picks the id so it can start polling immediately: a background
  // function answers 202 before it has a chance to return one.
  const proposed = String(body.runId || '');
  const runId = /^run_[A-Za-z0-9_-]{6,40}$/.test(proposed) ? proposed : newId('run');
  const startedAt = Date.now();
  const record = {
    id: runId,
    status: 'running',
    request,
    provider: providerName(),
    events: [],
    pack: null,
    warnings: [],
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  };
  const existing = await getJsonValue(runKey(runId));
  if (existing) return new Response('run id already used', { status: 409 });
  await putJson(runKey(runId), record);

  ws.id = workspaceId || ws.id;
  ws.profile = profile;
  ws.prefs = prefs;
  ws.runs = [...recent, { id: runId, at: startedAt, request }].slice(-20);
  await saveWorkspace(ws);

  let lastWrite = 0;
  const flush = async (force = false) => {
    const now = Date.now();
    if (!force && now - lastWrite < 350) return;
    lastWrite = now;
    record.updated_at = new Date().toISOString();
    await putJson(runKey(runId), record);
  };

  try {
    const result = await runAgent({
      request,
      profile,
      prefs,
      seenIds: [...new Set([...(ws.seenIds || []), ...clientSeen])],
      budget: new ModelBudget(16),
      emit: (event) => {
        record.events.push(event);
        void flush();
      },
    });
    record.status = result.status;
    record.pack = result.pack;
    if (record.pack) record.pack.seenIds = [...new Set([...(ws.seenIds || []), ...clientSeen, ...record.pack.shortlist.map((s) => s.id)])].slice(-500);
    record.warnings = result.warnings || [];
    record.plan = result.plan;
    record.sourceStatus = result.sourceStatus || {};
    if (result.pack) {
      // Remember what this person has already been shown so next week's run
      // does not repeat the same roles.
      const seen = new Set(ws.seenIds || []);
      for (const s of result.pack.shortlist) seen.add(s.id);
      for (const s of result.pack.skipped) seen.add(s.id || '');
      ws.seenIds = [...seen].filter(Boolean).slice(-800);
      await saveWorkspace(ws);
    }
  } catch (err) {
    record.status = 'failed';
    record.error = err.message || String(err);
    record.events.push({
      seq: record.events.length + 1,
      at: new Date().toISOString(),
      step: 'stop',
      tool: 'agent',
      title: 'The run stopped',
      status: 'failed',
      detail: record.error,
    });
  }
  await flush(true);
  return new Response('ok', { status: 202 });
};
