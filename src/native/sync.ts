/*
 * Cloud sync on the iPad / iPhone: the same contract and rules as the Mac's engine (server/sync.ts), but running in
 * the app itself and talking to the Azure backend (azure/functions) directly with the connection code.
 *
 *   only here changed   → PUT to the cloud (baseRev = last cloud rev; 409 → merged next round)
 *   only cloud changed  → download, replace the local copy (the store reloads within 2.5 s)
 *   both changed        → merged item by item (src/lib/merge.ts) and uploaded
 *   interface state     → never leaves the device (src/lib/deviceState.ts): what goes up is `cloudCopy`, what comes
 *                         down gets this device's design, theme and `settings.ui` back (`withDevice`)
 *   files (PDFs …)      → uploaded once when an item references them; downloaded when missing here (on demand for
 *                         one file via ensureFile, all of them in the background after a pull)
 * Offline nothing breaks: the device copy is the working copy, and the next round catches up.
 */
import { merge3 } from '../lib/merge';
import { fileIdsOf } from '../lib/files';
import { deviceStore } from './storage';
import { cloudCopy, sameContent, withDevice } from '../lib/deviceState';

export interface Conf {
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
  /** rev of the local copy when it was only the first-start example pages (a fresh device takes the cloud copy) */
  seeded?: number;
}
export type Doc = Record<string, unknown> & { rev?: number; items?: { fileId?: string; sheets?: { bg?: { fileId?: string }; images?: { fileId?: string }[] }[] }[]; bin?: { items?: Doc['items'] }[] };

const LOCAL_EVERY = 2_000;
const REMOTE_EVERY = 5_000;

let conf: Conf | null = null;
let state: State = {};
let base: Doc | undefined;

/** the local data file: everything on this device goes through these two (api.ts) */
export let localDoc: Doc | null = null;
export async function saveLocal(doc: Doc) {
  localDoc = doc;
  await deviceStore().writeText('study-data.json', JSON.stringify(doc));
}

const saveState = () => void deviceStore().writeText('sync-state.json', JSON.stringify(state));
const saveBase = (doc: Doc) => {
  const d = cloudCopy(doc);
  base = d;
  void deviceStore().writeText('sync-base.json', JSON.stringify(d));
};

export async function loadSync() {
  const s = deviceStore();
  const parse = <T,>(t: string | null): T | null => {
    try {
      return t ? (JSON.parse(t) as T) : null;
    } catch {
      return null;
    }
  };
  localDoc = parse<Doc>(await s.readText('study-data.json'));
  conf = parse<Conf>(await s.readText('sync.json'));
  state = parse<State>(await s.readText('sync-state.json')) ?? {};
  base = parse<Doc>(await s.readText('sync-base.json')) ?? undefined;
  window.setInterval(() => void round(), LOCAL_EVERY);
  document.addEventListener('visibilitychange', () => !document.hidden && void kick());
}

/** the store just saved the first-start example pages */
export function markSeeded(rev: number) {
  state.seeded = rev;
  saveState();
}

export function syncStatus() {
  let host: string | null = null;
  try {
    host = conf?.url ? new URL(conf.url).host : null;
  } catch {
    host = null;
  }
  return {
    configured: !!(conf?.url && conf.token),
    enabled: !!(conf?.url && conf.token && conf.enabled),
    url: conf?.url ?? '',
    host,
    hasToken: !!conf?.token,
    lastSync: state.lastSync ?? null,
    lastError: state.lastError ?? null,
  };
}

export async function saveConf(patch: Partial<Conf>) {
  const cur = conf ?? { url: '', token: '', enabled: false };
  const next = { ...cur, ...Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined)) } as Conf;
  if (next.url) next.url = String(next.url).trim().replace(/\/$/, '');
  conf = next;
  await deviceStore().writeText('sync.json', JSON.stringify(next));
  if (patch.url !== undefined || patch.token !== undefined) {
    state = { seeded: state.seeded }; // another backend: start over (the first round merges both sides)
    saveState();
  }
  void kick();
}

/** connection code from the Mac (Settings → Sync → Copy connection code): "mystudy1:" + base64 {url, token} */
export function decodeCode(code: string): { url: string; token: string } | null {
  const m = /mystudy1:([A-Za-z0-9+/=_-]+)/.exec(code.trim());
  if (!m) return null;
  try {
    const j = JSON.parse(atob(m[1].replace(/-/g, '+').replace(/_/g, '/'))) as { url?: string; token?: string };
    return j.url && j.token ? { url: j.url, token: j.token } : null;
  } catch {
    return null;
  }
}

const call = async (path: string, init: RequestInit = {}) => {
  if (!conf) throw new Error('not connected');
  const res = await fetch(conf.url + path, {
    ...init,
    headers: { Authorization: `Bearer ${conf.token}`, ...(typeof init.body === 'string' ? { 'Content-Type': 'application/json' } : {}), ...(init.headers ?? {}) },
    signal: AbortSignal.timeout(30_000),
  });
  if (res.status === 401) throw new Error('the cloud rejected the access key');
  if (res.status >= 500) throw new Error(`cloud error ${res.status}`);
  return res;
};

export const fileIds = (d: Doc): Set<string> => fileIdsOf(d);

/** one file the app wants to show right now: fetch it from the cloud if it isn't here yet */
const pending = new Map<string, Promise<boolean>>();
export function ensureFile(id: string): Promise<boolean> {
  const s = deviceStore();
  if (s.hasFile(id)) return Promise.resolve(true);
  if (!syncStatus().enabled) return Promise.resolve(false);
  let p = pending.get(id);
  if (!p) {
    p = (async () => {
      try {
        const res = await call(`/api/files/${id}`);
        if (!res.ok) return false;
        await s.saveFile(id, await res.blob());
        state.uploaded = [...new Set([...(state.uploaded ?? []), id])];
        return true;
      } catch {
        return false;
      } finally {
        pending.delete(id);
      }
    })();
    pending.set(id, p);
  }
  return p;
}

let busy = false;
let lastRemote = 0;
const same = (a: Doc, b: Doc) => sameContent(a, b);

export function kick() {
  lastRemote = 0;
  return round(true);
}

async function round(force = false) {
  if (!conf?.url || !conf.token || !conf.enabled || busy) return;
  if (!force && document.hidden) return;
  busy = true;
  const writeLocal = async (doc: Doc) => {
    const rev = Number(localDoc?.rev ?? 0) + 1;
    // the cloud's content with this device's own interface state (sidebars, theme, …) kept
    await saveLocal({ ...withDevice(doc, localDoc), rev });
    state.local = rev;
    state.remote = Number(doc.rev ?? 0);
    saveBase(doc);
  };
  const pushFiles = async (doc: Doc) => {
    const done = new Set(state.uploaded ?? []);
    for (const id of fileIds(doc)) {
      if (done.has(id)) continue;
      const blob = await deviceStore().fileBlob(id);
      if (!blob) continue;
      const res = await call(`/api/files/${id}`, { method: 'PUT', body: blob });
      if (!res.ok) throw new Error(`file upload failed (${res.status})`);
      done.add(id);
      state.uploaded = [...done];
    }
  };
  const pullFiles = (doc: Doc) => {
    // in the background, one after another: the data is usable before every PDF has arrived
    void (async () => {
      for (const id of fileIds(doc)) if (!deviceStore().hasFile(id)) await ensureFile(id);
    })();
  };
  const push = async (L: Doc) => {
    // only the interface changed here (a sidebar folded, another theme): nothing to upload
    if (base && state.remote !== undefined && same(L, base)) {
      state.local = Number(L.rev ?? 0);
      return;
    }
    await pushFiles(L);
    const res = await call('/api/data', { method: 'PUT', body: JSON.stringify({ baseRev: state.remote ?? 0, data: cloudCopy(L) }) });
    if (res.status === 409) return;
    if (!res.ok) throw new Error(`upload failed (${res.status})`);
    const { rev } = (await res.json()) as { rev: number };
    state.local = Number(L.rev ?? 0);
    state.remote = rev;
    saveBase({ ...L, rev });
  };
  const fetchRemote = async (): Promise<Doc | null> => {
    const res = await call('/api/data');
    if (res.status === 204) return null;
    if (!res.ok) throw new Error(`download failed (${res.status})`);
    return (await res.json()) as Doc;
  };
  const conflict = async (L: Doc, remote: Doc) => {
    const merged = merge3(base && cloudCopy(base), cloudCopy(L), cloudCopy(remote)) as Doc;
    await writeLocal({ ...merged, rev: remote.rev });
    pullFiles(merged);
    if (localDoc) await push(localDoc);
  };

  try {
    const L = localDoc;
    const first = state.local === undefined || state.remote === undefined;
    const localChanged = !!L && (first || Number(L.rev ?? 0) !== state.local);
    const since = Date.now() - lastRemote;
    if (!force && ((!localChanged && since < REMOTE_EVERY) || (state.lastError && since < 30_000))) return;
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
        // a fresh device (nothing but the welcome pages) simply takes the cloud copy
        if (remote && (!L || Number(L.rev ?? 0) === state.seeded)) await writeLocal(remote);
        else if (remote && L && same(L, remote)) {
          state.local = Number(L.rev ?? 0);
          state.remote = remoteRev;
          saveBase(remote);
        } else if (remote && L) await conflict(L, remote);
        if (remote) pullFiles(remote);
      }
    } else if (localChanged && !remoteChanged) await push(L!);
    else if (!localChanged && remoteChanged) {
      const remote = await fetchRemote();
      if (remote) {
        await writeLocal(remote);
        pullFiles(remote);
      }
    } else if (localChanged && remoteChanged) {
      const remote = await fetchRemote();
      if (!remote) await push(L!);
      else if (same(L!, remote)) {
        state.local = Number(L!.rev ?? 0);
        state.remote = remoteRev;
        saveBase(remote);
      } else await conflict(L!, remote);
    }
    state.lastSync = Date.now();
    state.lastError = undefined;
  } catch (e) {
    const err = e as Error;
    state.lastError = err.name === 'TimeoutError' ? 'cloud not reachable (timeout)' : err.message === 'Load failed' || err.message === 'Failed to fetch' ? 'no connection' : err.message;
  } finally {
    saveState();
    busy = false;
  }
}
