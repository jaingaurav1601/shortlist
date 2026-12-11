// Run and workspace state. On Netlify this is Blobs; locally (netlify dev, or
// plain node) it falls back to a process-local map so the app runs anywhere.

import { getStore } from '@netlify/blobs';

const memory = new Map();

function blobStore() {
  try {
    return getStore({ name: 'shortlist', consistency: 'strong' });
  } catch {
    return null;
  }
}

const store = blobStore();

export async function putJson(key, value) {
  if (store) {
    await store.setJSON(key, value);
    return;
  }
  memory.set(key, value);
}

export async function getJsonValue(key) {
  if (store) {
    try {
      return await store.get(key, { type: 'json' });
    } catch {
      return null;
    }
  }
  return memory.get(key) ?? null;
}

export async function listKeys(prefix) {
  if (store) {
    const out = [];
    const { blobs } = await store.list({ prefix });
    for (const b of blobs) out.push(b.key);
    return out;
  }
  return [...memory.keys()].filter((k) => k.startsWith(prefix));
}

export const runKey = (id) => `runs/${id}.json`;
export const packKey = (id) => `packs/${id}.json`;
export const workspaceKey = (id) => `workspaces/${id}.json`;

export function newId(prefix = 'run') {
  const bytes = new Uint8Array(9);
  if (globalThis.crypto?.getRandomValues) globalThis.crypto.getRandomValues(bytes);
  else for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  const b64 = Buffer.from(bytes).toString('base64url');
  return `${prefix}_${b64}`;
}

export async function loadWorkspace(id) {
  const ws = id ? await getJsonValue(workspaceKey(id)) : null;
  return ws || { id: id || null, profile: null, prefs: {}, seenIds: [], appliedIds: [], runs: [] };
}

export async function saveWorkspace(ws) {
  if (!ws?.id) return;
  await putJson(workspaceKey(ws.id), { ...ws, updated_at: new Date().toISOString() });
}
