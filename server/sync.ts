/*
 * Sync between this device's data folder and the cloud backend (azure/functions, deployed with
 * `npm run azure:deploy`). Off until switched on in Settings → Sync. The cloud copy is the shared truth for all
 * devices; the local file stays the working copy (app, connector, offline).
 *
 * Config: ~/Library/Application Support/MyStudy/sync.json  {url, token, enabled}  (chmod 600, never in git, the
 *         token never goes to the browser)
 * State:  …/sync-state.json {local, remote, lastSync, lastError, uploaded}   base: …/sync-base.json
 *
 *   only local changed  → PUT to the cloud (baseRev = remote; 409 → handled next round)
 *   only cloud changed  → download and write the local file (local rev + 1, so open apps reload within 2.5 s)
 *   both changed        → merged item by item (src/lib/merge.ts), written locally and uploaded; the pre-merge local
 *                         file is kept in data/conflicts/
 *   interface state     → stays on this Mac (src/lib/deviceState.ts): uploads are `cloudCopy`, downloads get this
 *                         device's design, theme and `settings.ui` back (`withDevice`)
 *   files (PDFs …)      → uploaded once when an item references them, downloaded when missing here
 * Local changes are checked every 2 s, the cloud every 5 s (one small request) — "live" across devices.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { APP_SUPPORT_DIR, DATA_DIR, DATA_FILE } from './paths';
import { filePath, saveFile } from './store';
import { merge3 } from '../src/lib/merge';
import { fileIdsOf } from '../src/lib/files';
import { cloudCopy, sameContent, withDevice } from '../src/lib/deviceState';

const CONF_FILE = process.env.MYSTUDY_SYNC_FILE ?? join(APP_SUPPORT_DIR, 'sync.json');
const STATE_FILE = join(APP_SUPPORT_DIR, 'sync-state.json');
const BASE_FILE = join(APP_SUPPORT_DIR, 'sync-base.json');
const LOCAL_EVERY = 2_000;
const REMOTE_EVERY = 5_000;

interface Conf {
  url: string;
  token: string;
  enabled?: boolean;
}
interface State {
  local?: number;
  remote?: number;
  lastSync?: number;
  lastError?: string;
  uploaded?: string[];
}
type Doc = Record<string, unknown> & { rev?: number; items?: { fileId?: string }[]; bin?: { items?: { fileId?: string }[] }[] };

function readJSON<T>(file: string): T | null {
  try {
    return JSON.parse(readFileSync(file, 'utf8')) as T;
  } catch {
    return null;
  }
}
function writeAtomic(file: string, text: string, mode?: number) {
  mkdirSync(join(file, '..'), { recursive: true });
  writeFileSync(file + '.sync.tmp', text, mode ? { mode } : undefined);
  renameSync(file + '.sync.tmp', file);
}
const same = (a: Doc, b: Doc) => sameContent(a, b);

export function readSyncConf(): Conf | null {
  return readJSON<Conf>(CONF_FILE);
}

/** Settings → Sync: change url / token / on-off. The token is only ever written here. */
export function saveSyncConf(patch: Partial<Conf>) {
  const cur = readSyncConf() ?? { url: '', token: '', enabled: false };
  const next = { ...cur, ...Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined)) };
  if (next.url) next.url = String(next.url).trim().replace(/\/$/, '');
  writeAtomic(CONF_FILE, JSON.stringify(next, null, 2) + '\n', 0o600);
  if (patch.url !== undefined || patch.token !== undefined) {
    state = {}; // another backend: start over (first sync merges both sides)
    saveState();
  }
  kick();
}

let state: State = readJSON<State>(STATE_FILE) ?? {};
const saveState = () => writeAtomic(STATE_FILE, JSON.stringify(state, null, 1));

export function syncStatus() {
  const c = readSyncConf();
  let host: string | null = null;
  try {
    host = c?.url ? new URL(c.url).host : null;
  } catch {
    host = null;
  }
  return {
    configured: !!(c?.url && c.token),
    enabled: !!(c?.url && c.token && c.enabled),
    url: c?.url ?? '',
    host,
    hasToken: !!c?.token,
    lastSync: state.lastSync ?? null,
    lastError: state.lastError ?? null,
  };
}

let busy = false;
let lastRemote = 0;
let timer: ReturnType<typeof setInterval> | undefined;

export function startSync(log: (m: string) => void = (m) => console.log(m)) {
  if (timer) return;
  timer = setInterval(() => void round(log), LOCAL_EVERY);
  timer.unref?.();
}
/** "Sync now" */
export function kick(log: (m: string) => void = (m) => console.log(m)) {
  lastRemote = 0;
  return round(log, true);
}

async function round(log: (m: string) => void, force = false) {
  const conf = readSyncConf();
  if (!conf?.url || !conf.token || !conf.enabled || busy) return;
  busy = true;
  const base = conf.url;
  const call = async (path: string, init: RequestInit = {}) => {
    const res = await fetch(base + path, {
      ...init,
      headers: { Authorization: `Bearer ${conf.token}`, ...(init.body && typeof init.body === 'string' ? { 'Content-Type': 'application/json' } : {}), ...(init.headers ?? {}) },
      signal: AbortSignal.timeout(20_000),
    });
    if (res.status === 401) throw new Error('the cloud rejected the access token');
    if (res.status >= 500) throw new Error(`cloud error ${res.status}`);
    return res;
  };

  const readLocal = (): { rev: number; doc: Doc; raw: string } | null => {
    if (!existsSync(DATA_FILE)) return null;
    try {
      const raw = readFileSync(DATA_FILE, 'utf8');
      const doc = JSON.parse(raw) as Doc;
      return { rev: Number(doc.rev ?? 0), doc, raw };
    } catch {
      return null;
    }
  };
  const saveBase = (doc: Doc) => writeAtomic(BASE_FILE, JSON.stringify(cloudCopy(doc)));
  const writeLocal = (doc: Doc, expect: number | null) => {
    const cur = readLocal();
    if (expect !== null && cur && cur.rev !== expect) return false;
    const rev = (cur?.rev ?? 0) + 1;
    // the cloud's content with this Mac's own interface state (sidebars, theme, …) kept
    writeAtomic(DATA_FILE, JSON.stringify({ ...withDevice(doc, cur?.doc), rev }, null, 1));
    state.local = rev;
    state.remote = Number(doc.rev ?? 0);
    saveBase(doc);
    return true;
  };
  const fileIds = (d: Doc) => fileIdsOf(d as Parameters<typeof fileIdsOf>[0]); // notebook pages' files too

  const pushFiles = async (doc: Doc) => {
    const done = new Set(state.uploaded ?? []);
    for (const id of fileIds(doc)) {
      const p = filePath(id);
      if (done.has(id) || !p || !existsSync(p)) continue;
      const res = await call(`/api/files/${id}`, { method: 'PUT', body: readFileSync(p) });
      if (!res.ok) throw new Error(`file upload failed (${res.status})`);
      done.add(id);
    }
    state.uploaded = [...done];
  };
  const pullFiles = async (doc: Doc) => {
    for (const id of fileIds(doc)) {
      const p = filePath(id);
      if (!p || existsSync(p)) continue;
      const res = await call(`/api/files/${id}`);
      if (res.status === 404) continue; // the other device hasn't uploaded it yet
      if (!res.ok) throw new Error(`file download failed (${res.status})`);
      saveFile(id, Buffer.from(await res.arrayBuffer()));
      state.uploaded = [...new Set([...(state.uploaded ?? []), id])];
    }
  };
  const push = async (L: { rev: number; doc: Doc }) => {
    // only the interface changed here (a sidebar folded, another theme): nothing to upload
    const B = readJSON<Doc>(BASE_FILE);
    if (B && state.remote !== undefined && same(L.doc, B)) {
      state.local = L.rev;
      return;
    }
    await pushFiles(L.doc);
    const res = await call('/api/data', { method: 'PUT', body: JSON.stringify({ baseRev: state.remote ?? 0, data: cloudCopy(L.doc) }) });
    if (res.status === 409) return;
    if (!res.ok) throw new Error(`upload failed (${res.status})`);
    const { rev } = (await res.json()) as { rev: number };
    state.local = L.rev;
    state.remote = rev;
    saveBase({ ...L.doc, rev });
  };
  const fetchRemote = async (): Promise<Doc | null> => {
    const res = await call('/api/data');
    if (res.status === 204) return null;
    if (!res.ok) throw new Error(`download failed (${res.status})`);
    return (await res.json()) as Doc;
  };
  const conflict = async (L: { raw: string; doc: Doc }, remote: Doc) => {
    const dir = join(DATA_DIR, 'conflicts');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, `study-data-${new Date().toISOString().replace(/[:.]/g, '-')}.json`), L.raw);
    const B = readJSON<Doc>(BASE_FILE);
    const merged = merge3(B ? cloudCopy(B) : undefined, cloudCopy(L.doc), cloudCopy(remote)) as Doc;
    writeLocal({ ...merged, rev: remote.rev }, null);
    await pullFiles(merged);
    log('[sync] changed here and in the cloud — merged both');
    const now = readLocal();
    if (now) await push(now);
  };

  try {
    const L = readLocal();
    const first = state.local === undefined || state.remote === undefined;
    const localChanged = !!L && (first || L.rev !== state.local);
    const since = Date.now() - lastRemote;
    if (!force && ((!localChanged && since < REMOTE_EVERY) || (state.lastError && since < 30_000))) return; // offline: back off
    lastRemote = Date.now();
    const revRes = await call('/api/data/rev');
    if (!revRes.ok) throw new Error(`check failed (${revRes.status})`);
    const remoteRev = Number(((await revRes.json()) as { rev: number }).rev ?? 0);
    const remoteChanged = remoteRev !== (state.remote ?? 0);
    if (first) {
      if (remoteRev === 0) {
        if (L) await push(L);
      } else {
        const remote = await fetchRemote();
        if (remote && !L) writeLocal(remote, null);
        else if (remote && L && same(L.doc, remote)) {
          state.local = L.rev;
          state.remote = remoteRev;
          saveBase(remote);
        } else if (remote && L) await conflict(L, remote);
        if (remote) await pullFiles(remote);
      }
    } else if (localChanged && !remoteChanged) await push(L!);
    else if (!localChanged && remoteChanged) {
      const remote = await fetchRemote();
      if (remote) {
        await pullFiles(remote);
        writeLocal(remote, L?.rev ?? null);
      }
    } else if (localChanged && remoteChanged) {
      const remote = await fetchRemote();
      if (!remote) await push(L!);
      else if (same(L!.doc, remote)) {
        state.local = L!.rev;
        state.remote = remoteRev;
        saveBase(remote);
      } else await conflict(L!, remote);
    }
    state.lastSync = Date.now();
    if (state.lastError) log('[sync] back online');
    state.lastError = undefined;
  } catch (e) {
    const msg = (e as Error).name === 'TimeoutError' ? 'cloud not reachable (timeout)' : (e as Error).message;
    if (state.lastError !== msg) log(`[sync] ${msg} — will retry`);
    state.lastError = msg;
  } finally {
    saveState();
    busy = false;
  }
}
