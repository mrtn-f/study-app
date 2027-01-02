/*
 * Cloud sync on the iPad / iPhone: the same contract and rules as the Mac's engine (server/sync.ts), but running in
 * the app itself and talking to the Azure backend (azure/functions) directly with the connection code.
 *
 *   only here changed   → PUT to the cloud (baseRev = last cloud rev; 409 → merged next round), only the changes, compressed
 *                         (src/lib/cloudData.ts)
 *   only cloud changed  → download, replace the local copy (the store reloads within 2.5 s)
 *   both changed        → merged item by item (src/lib/merge.ts) and uploaded
 *                         (this device's own version is kept as study-data.before-merge.json)
 *   everything gone here at once without the Bin, or a damaged data file → never sent as a deletion: both sides are
 *                         combined again (`recover`)
 *   interface state     → never leaves the device (src/lib/deviceState.ts): what goes up is `cloudCopy`, what comes
 *                         down gets this device's design, theme and `settings.ui` back (`withDevice`)
 *   files (PDFs …)      → uploaded once when an item references them; downloaded when missing here (on demand for
 *                         one file via ensureFile, all of them in the background after a pull)
 *   storage             → src/lib/storageModes.ts: all files here too (default) / last 30 days / all in the cloud;
 *                         complete (all in the background) or dynamic (on first open) download; previews th_<id>
 *                         and pictures in notes are always here
 * Offline nothing breaks: the device copy is the working copy, and the next round catches up (at once when iOS
 * says the connection is back, `online`, or the app comes to the front).
 * A device is never the owner of the cloud: it only syncs while the Mac allows other devices (`syncShared`).
 */
import { writing as penWriting } from '../lib/penGuard';
import { emptied, merge3 } from '../lib/merge';
import { fileIdsOf } from '../lib/files';
import { crossDeviceOn, downloadMode, planFiles, storageCounts, storageMode, thumbFiles, thumbId, type DownloadMode, type StorageMode } from '../lib/storageModes';
import { getData, sendData, type Cloud } from '../lib/cloudData';
import { canPack, gzip, keepParts, pack, readDoc, sweepParts, writeDoc } from './dataFiles';
import { deviceStore } from './storage';
import { recordVersions } from './versions';
import type { VersionBy } from '../lib/versions';
import { copies, keepDaily, loadCopies } from './copies';
import { cloudCopy, sameContent, withDevice } from '../lib/deviceState';

export interface Conf {
  url: string;
  token: string;
  enabled?: boolean;
  storage?: StorageMode;
  download?: DownloadMode;
}
interface State {
  local?: number;
  remote?: number;
  lastSync?: number;
  lastError?: string;
  uploaded?: string[];
  /** rev of the local copy when it was only the first-start example pages (a fresh device takes the cloud copy) */
  seeded?: number;
  used?: Record<string, number>;
  noThumb?: Record<string, number>;
  /** joining: the next first round takes the cloud copy (this device's copy is kept as study-data.before-sync.json) */
  takeRemote?: boolean;
  paused?: boolean;
  /** the next round combines both sides without the last synced version (the local file was damaged or lost) */
  recover?: boolean;
}
export type Doc = Record<string, unknown> & { rev?: number; items?: { fileId?: string; sheets?: { bg?: { fileId?: string }; images?: { fileId?: string }[] }[] }[]; bin?: { items?: Doc['items'] }[] };

const LOCAL_EVERY = 2_000;
const REMOTE_EVERY = 5_000;
const OFFLINE_EVERY = 10_000;
const THUMB_RETRY = 10 * 60_000;
const PAUSED = 'cross-device sync is off on your Mac (MyStudy → Settings → Sync there)';

let conf: Conf | null = null;
let state: State = {};
let base: Doc | undefined;

/** the local data file: everything on this device goes through these two (api.ts) */
export let localDoc: Doc | null = null;
let writing: Promise<void> = Promise.resolve();
export function saveLocal(doc: Doc, by: VersionBy = 'you'): Promise<void> {
  const before = localDoc;
  localDoc = doc;
  // one after another: the app and a sync round may save at the same time, and the last one must be the one on disk
  const write = writing.catch(() => undefined).then(async () => {
    await keepDaily(before).catch(() => undefined); // e.g. no space left: saving itself goes on
    await writeDoc('study-data.json', doc);
    await sweepParts().catch(() => undefined);
  });
  writing = write;
  void write.then(() => recordVersions(before, doc, by)).catch(() => undefined);
  return write;
}

/** the data file could not be read when the app started, or is gone although automatic copies exist: nothing is saved
 *  until the cloud or a copy brought the data back (api.ts, components/DataTrouble.tsx) */
export let trouble: 'damaged' | 'missing' | null = null;
/** a copy (or an empty library) was chosen: what the cloud has since then is combined with it, not overwritten */
export async function recoverWith(doc: Doc) {
  await saveLocal(doc, 'restore');
  if (trouble) state = { used: state.used, uploaded: state.uploaded, recover: true };
  trouble = null;
  saveState();
  void kick();
}

let savedState = '';
/** written only when it says something new (the time of the last check isn't) */
const saveState = () => {
  const text = JSON.stringify({ ...state, lastSync: undefined });
  if (text === savedState && Date.now() - stateAt < 600_000) return;
  savedState = text;
  stateAt = Date.now();
  void deviceStore().writeText('sync-state.json', JSON.stringify(state));
};
let stateAt = 0;
const saveBase = (doc: Doc) => {
  const d = cloudCopy(doc);
  base = d;
  writing = writing.catch(() => undefined).then(() => writeDoc('sync-base.json', d));
  void writing.catch(() => undefined);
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
  const raw = await s.readText('study-data.json');
  const doc = (file: string, t: string | null) => (t ? (readDoc(file, t) as Promise<Doc | null>).catch(() => null) : null);
  localDoc = await doc('study-data.json', raw);
  if (localDoc && !Array.isArray(localDoc.items) && typeof localDoc.rev !== 'number') localDoc = null;
  await loadCopies();
  trouble = localDoc ? null : raw !== null ? 'damaged' : copies().length ? 'missing' : null;
  if (raw !== null && trouble) await s.writeText('study-data.damaged.json', raw);
  keepParts((await s.readText('study-data.damaged.json')) ?? '');
  conf = parse<Conf>(await s.readText('sync.json'));
  state = parse<State>(await s.readText('sync-state.json')) ?? {};
  base = (await doc('sync-base.json', await s.readText('sync-base.json'))) ?? undefined;
  if (trouble) state = { used: state.used, uploaded: state.uploaded }; // connected: the first round takes the cloud copy
  window.setInterval(() => void round(), LOCAL_EVERY);
  document.addEventListener('visibilitychange', () => !document.hidden && void kick());
  window.addEventListener('online', () => void kick());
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
    storage: storageMode(conf?.storage),
    download: downloadMode(conf?.download),
    primary: false,
    crossDevice: crossDeviceOn(localDoc as { syncShared?: { crossDevice?: boolean } } | null),
    paused: !!state.paused,
    files: storageCounts(localDoc ?? {}, (id) => deviceStore().hasFile(id)),
    downloading: queue.length,
  };
}

/** the sync backend's address ('' = not connected): it also serves the page around YouTube's player (lib/videoPlayer.ts) */
export const cloudUrl = () => conf?.url ?? '';

export async function saveConf(patch: Partial<Conf> & { takeRemote?: boolean }) {
  const { takeRemote, ...rest } = patch;
  const cur = conf ?? { url: '', token: '', enabled: false };
  const next = { ...cur, ...Object.fromEntries(Object.entries(rest).filter(([, v]) => v !== undefined)) } as Conf;
  if (next.url) next.url = String(next.url).trim().replace(/\/$/, '');
  if (next.storage) next.storage = storageMode(next.storage);
  if (next.download) next.download = downloadMode(next.download);
  conf = next;
  await deviceStore().writeText('sync.json', JSON.stringify(next));
  if (patch.url !== undefined || patch.token !== undefined) {
    state = { seeded: state.seeded, used: state.used }; // another backend: start over (the first round merges both sides)
  }
  if (takeRemote !== undefined) state.takeRemote = takeRemote;
  saveState();
  void kick();
}

/* background downloads, one after another */
let queue: string[] = [];
let draining = false;
async function drain() {
  if (draining) return;
  draining = true;
  try {
    while (queue.length) {
      await ensureFile(queue[0]);
      queue = queue.slice(1);
    }
  } finally {
    draining = false;
  }
}
const enqueue = (ids: string[]) => {
  if (!ids.length) return;
  queue = [...new Set([...queue, ...ids])];
  void drain();
};

/** Settings → Sync → "Download everything now" */
export function downloadAll(): number {
  if (!syncStatus().enabled || !localDoc) return 0;
  const mode = storageMode(conf?.storage);
  const have = (id: string) => deviceStore().hasFile(id);
  const ids =
    mode === 'cloud'
      ? [...fileIdsOf(localDoc)].filter((id) => !have(id))
      : planFiles(localDoc, { mode, download: 'complete', have, uploaded: new Set(state.uploaded ?? []), used: state.used }).download;
  const now = Date.now();
  if (mode === 'cloud') for (const id of ids) (state.used ??= {})[id] = now;
  enqueue(ids);
  return ids.length;
}

/** a preview picture of a document (always on the device, synced) */
export async function thumbBlob(fileId: string): Promise<Blob | null> {
  return deviceStore().fileBlob(thumbId(fileId));
}
export async function saveThumb(fileId: string, blob: Blob) {
  await deviceStore().saveFile(thumbId(fileId), blob);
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

/** one request to the cloud backend, with this device's access; `errors`: the caller reads its error replies itself */
export const call = async (path: string, init: RequestInit = {}, ms = 30_000, errors = false) => {
  if (!conf) throw new Error('not connected');
  const res = await fetch(conf.url + path, {
    ...init,
    headers: { Authorization: `Bearer ${conf.token}`, ...(typeof init.body === 'string' ? { 'Content-Type': 'application/json' } : {}), ...(init.headers ?? {}) },
    signal: AbortSignal.timeout(ms),
  });
  if (res.status === 401) throw new Error('the cloud rejected the access key');
  if (res.status >= 500 && !errors) throw new Error(`cloud error ${res.status}`);
  return res;
};

export const fileIds = (d: Doc): Set<string> => fileIdsOf(d);

/** one file the app wants to show right now: fetch it from the cloud if it isn't here yet */
const pending = new Map<string, Promise<boolean>>();
export function ensureFile(id: string): Promise<boolean> {
  const s = deviceStore();
  (state.used ??= {})[id] = Date.now();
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
let lastFiles = 0;
const same = (a: Doc, b: Doc) => sameContent(a, b);

export async function kick() {
  // a round already running: wait for it, then run a full one
  while (running) await running;
  lastRemote = 0;
  return round(true);
}
let running: Promise<void> | null = null;

function round(force = false): Promise<void> {
  if (busy) return running ?? Promise.resolve();
  running = roundNow(force).finally(() => (running = null));
  return running;
}

/** a round merges and writes the whole library: not between two pen strokes (but at least every 30 s) */
let penSince = 0;
function waitForPen() {
  if (!penWriting(1500)) return (penSince = 0), false;
  penSince ||= Date.now();
  if (Date.now() - penSince < 30_000) return true;
  penSince = 0;
  return false;
}

async function roundNow(force = false) {
  if (!conf?.url || !conf.token || !conf.enabled || busy) return;
  if (!force && (document.hidden || waitForPen())) return;
  busy = true;
  /** what the backend understands: asked every round (/api/data/rev) */
  const cloud: Cloud = { call, delta: false, gzip: canPack() ? gzip : undefined };
  const writeLocal = async (doc: Doc) => {
    const rev = Number(localDoc?.rev ?? 0) + 1;
    // the cloud's content with this device's own interface state (sidebars, theme, …) kept
    await saveLocal({ ...withDevice(doc, localDoc), rev }, 'sync');
    trouble = null;
    state.local = rev;
    state.remote = Number(doc.rev ?? 0);
    saveBase(doc);
  };
  const mode = storageMode(conf.storage);
  const dl = downloadMode(conf.download);
  const allowed = (remote: Doc) => {
    if (crossDeviceOn(remote as { syncShared?: { crossDevice?: boolean } })) {
      state.paused = false;
      return true;
    }
    state.paused = true;
    throw new Error(PAUSED);
  };
  const pushFiles = async (doc: Doc) => {
    const done = new Set(state.uploaded ?? []);
    for (const id of [...fileIds(doc), ...thumbFiles(doc).map(thumbId)]) {
      if (done.has(id)) continue;
      const blob = await deviceStore().fileBlob(id);
      if (!blob) continue;
      const res = await call(`/api/files/${id}`, { method: 'PUT', body: blob });
      if (!res.ok) throw new Error(`file upload failed (${res.status})`);
      done.add(id);
      state.uploaded = [...done];
    }
  };
  /** files follow the storage mode: downloads in the background, previews always, files that now live in the cloud go */
  const pullFiles = async (doc: Doc) => {
    const s = deviceStore();
    const uploaded = new Set(state.uploaded ?? []);
    const plan = planFiles(doc, { mode, download: dl, have: (id) => s.hasFile(id), uploaded, used: state.used });
    enqueue(plan.download);
    const now = Date.now();
    for (const id of thumbFiles(doc)) {
      if (s.hasFile(thumbId(id)) || now - (state.noThumb?.[id] ?? 0) < THUMB_RETRY) continue;
      const res = await call(`/api/files/${thumbId(id)}`);
      if (res.ok) {
        await s.saveFile(thumbId(id), await res.blob());
        uploaded.add(thumbId(id));
      } else (state.noThumb ??= {})[id] = now;
    }
    for (const id of plan.evict) await s.removeFile(id);
    state.uploaded = [...uploaded];
  };
  const push = async (L: Doc) => {
    // only the interface changed here (a sidebar folded, another theme): nothing to upload
    if (base && state.remote !== undefined && same(L, base)) {
      state.local = Number(L.rev ?? 0);
      return;
    }
    await pushFiles(L);
    const rev = await sendData(cloud, base, state.remote ?? 0, cloudCopy(L));
    if (rev === null || rev === 'same') return;
    state.local = Number(L.rev ?? 0);
    state.remote = rev;
    saveBase({ ...L, rev });
  };
  const fetchRemote = () => getData(cloud, base, state.remote) as Promise<Doc | null>;
  const conflict = async (L: Doc, remote: Doc) => {
    await deviceStore().writeText('study-data.before-merge.json', await pack(JSON.stringify(L)));
    const mine = localDoc ?? L; // the app may have saved while the cloud copy was coming
    const merged = merge3(base && !state.recover ? cloudCopy(base) : undefined, cloudCopy(mine), cloudCopy(remote), { tieRemote: state.recover }) as Doc;
    await writeLocal({ ...merged, rev: remote.rev });
    // the cloud still has `remote`: the next comparison starts from that, and this stays "changed here" until uploaded
    saveBase(remote);
    state.local = -1;
    state.recover = undefined;
    if (localDoc) await push(localDoc);
  };

  try {
    const L = localDoc;
    if (L && state.local !== undefined && Number(L.rev ?? 0) !== state.local && emptied(L, base)) state = { seeded: state.seeded, used: state.used, uploaded: state.uploaded, recover: true };
    const first = state.local === undefined || state.remote === undefined;
    const localChanged = !!L && (first || Number(L.rev ?? 0) !== state.local);
    const since = Date.now() - lastRemote;
    if (!force && ((!localChanged && since < REMOTE_EVERY) || (state.lastError && since < OFFLINE_EVERY))) return;
    lastRemote = Date.now();
    const revRes = await call('/api/data/rev');
    if (!revRes.ok) throw new Error(`check failed (${revRes.status})`);
    const told = (await revRes.json()) as { rev: number; delta?: boolean };
    cloud.delta = !!told.delta;
    const remoteRev = Number(told.rev ?? 0);
    const remoteChanged = remoteRev !== (state.remote ?? 0);
    if (first) {
      if (remoteRev === 0) {
        if (L) await push(L);
      } else {
        const remote = await fetchRemote();
        if (remote) allowed(remote);
        if (remote && L && state.takeRemote) {
          // joining with "Use the data from the cloud": this device's own copy is kept beside it
          await deviceStore().writeText('study-data.before-sync.json', await pack(JSON.stringify(L)));
          await writeLocal(remote);
        }
        // a fresh device (nothing but the welcome pages) simply takes the cloud copy
        else if (remote && (!L || Number(L.rev ?? 0) === state.seeded)) await writeLocal(remote);
        else if (remote && L && same(L, remote)) {
          state.local = Number(L.rev ?? 0);
          state.remote = remoteRev;
          saveBase(remote);
        } else if (remote && L) await conflict(L, remote);
        state.takeRemote = undefined;
      }
    } else if (localChanged && !remoteChanged) {
      if (state.paused) throw new Error(PAUSED);
      await push(L!);
    } else if (!localChanged && remoteChanged) {
      const remote = await fetchRemote();
      if (remote && allowed(remote)) {
        // saved here while it was downloading: combine both
        if (localDoc !== L) await conflict(localDoc!, remote);
        else await writeLocal(remote);
      }
    } else if (localChanged && remoteChanged) {
      const remote = await fetchRemote();
      if (remote) allowed(remote);
      if (!remote) await push(L!);
      else if (same(L!, remote)) {
        state.local = Number(L!.rev ?? 0);
        state.remote = remoteRev;
        saveBase(remote);
      } else await conflict(L!, remote);
    }
    if (localDoc && (remoteChanged || force || Date.now() - lastFiles > 60_000)) {
      lastFiles = Date.now();
      await pullFiles(localDoc);
    }
    if (localDoc && localChanged) await pushFiles(localDoc); // previews made since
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
