/*
 * Sync between this device's data folder and the cloud backend (azure/functions, deployed with
 * `npm run azure:deploy`). Off until switched on in Settings → Sync. The cloud copy is the shared truth for all
 * devices; the local file stays the working copy (app, connector, offline).
 *
 * Config: ~/Library/Application Support/MyStudy/sync.json  {url, token, enabled}  (chmod 600, never in git, the
 *         token never goes to the browser)
 * State:  …/sync-state.json {local, remote, lastSync, lastError, uploaded}   base: …/sync-base.json
 *
 *   only local changed  → PUT to the cloud (baseRev = remote; 409 → handled next round). Only the changes since the last
 *                         synced version travel, compressed (src/lib/cloudData.ts); everything with an older backend
 *   only cloud changed  → download and write the local file (local rev + 1, so open apps reload within 2.5 s)
 *   both changed        → merged item by item (src/lib/merge.ts), written locally and uploaded; the pre-merge local
 *                         file is kept in data/conflicts/
 *   everything gone here at once without the Bin, or restored after the data file was damaged → never sent as a
 *                         deletion: both sides are combined again (`recover`)
 *   interface state     → stays on this Mac (src/lib/deviceState.ts): uploads are `cloudCopy`, downloads get this
 *                         device's design, theme and `settings.ui` back (`withDevice`)
 *   files (PDFs …)      → uploaded once when an item references them; whether they are also kept here follows the
 *                         storage mode (src/lib/storageModes.ts: all local / last 30 days / all in the cloud) and
 *                         the download mode (complete = all in the background, dynamic = the first time one is
 *                         opened: GET /api/files/<id> fetches it, `ensureLocal`)
 *   previews            → thumbs/<fileId>, always local, uploaded as files/th_<fileId> and fetched by every device
 * Local changes are checked every 2 s, the cloud every 5 s (one small request) — "live" across devices. Offline,
 * rounds back off to every 10 s, and while no window is visible the cloud is asked every 30 s (at once when one is again); the page also asks for a round as soon as the browser is back online.
 *
 * Cross-device sync: the Mac that owns the backend (every Mac unless sync.json says `primary: false`) decides
 * whether other devices may sync (`syncShared.crossDevice` in the dataset, Settings → Sync). A device that is not
 * the owner pauses while it is off and never writes the cloud. A device joining can combine its data with the cloud
 * (item-wise merge) or take the cloud copy (`takeRemote`; its own copy is kept in data/conflicts/).
 */
import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { hostname } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { gzip, gzipSync } from 'node:zlib';
import { APP_SUPPORT_DIR, BASE_FILE, DATA_DIR } from './paths';
import { dataTrouble, filePath, keepDaily, parseText, putData, rawData, toText, saveFile, saveThumb, thumbPath, update, withLock } from './store';
import { recordVersions } from './versions';
import { getData, sendData, type Cloud } from '../src/lib/cloudData';
import { emptied, merge3 } from '../src/lib/merge';
import { fileIdsOf } from '../src/lib/files';
import { crossDeviceOn, downloadMode, planFiles, storageCounts, storageMode, thumbFiles, thumbId, type DownloadMode, type StorageMode } from '../src/lib/storageModes';
import { cloudCopy, sameContent, withDevice } from '../src/lib/deviceState';

const CONF_FILE = process.env.MYSTUDY_SYNC_FILE ?? join(APP_SUPPORT_DIR, 'sync.json');
const STATE_FILE = join(APP_SUPPORT_DIR, 'sync-state.json');
const LOCAL_EVERY = 2_000;
const REMOTE_EVERY = 5_000;
const OFFLINE_EVERY = 10_000;
/** no window is looking (hidden, closed): showing it again asks the cloud at once (windowSeen) */
const UNSEEN_EVERY = 30_000;
const THUMB_RETRY = 10 * 60_000;

interface Conf {
  url: string;
  token: string;
  enabled?: boolean;
  /** files on this Mac: all (default) / last 30 days / only in the cloud */
  storage?: StorageMode;
  /** local modes: all files at once (default) or each the first time it is opened */
  download?: DownloadMode;
  /** false: a second Mac that only joins (pauses while cross-device sync is off); default: this Mac owns the cloud */
  primary?: boolean;
  azure?: unknown;
}
interface State {
  local?: number;
  remote?: number;
  lastSync?: number;
  lastError?: string;
  uploaded?: string[];
  /** fileId → last time it was opened on this Mac */
  used?: Record<string, number>;
  /** fileId → when the cloud had no preview for it (asked again after a while) */
  noThumb?: Record<string, number>;
  /** the next first round takes the cloud copy instead of merging */
  takeRemote?: boolean;
  /** the next round combines both sides without the last synced version (the local file was damaged or lost) */
  recover?: boolean;
  /** not the owner and cross-device sync is off */
  paused?: boolean;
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
/** a Mac owns the cloud unless its sync.json says `primary: false` (a second Mac that only joins) */
const isPrimary = (c: Conf | null) => !!c && c.primary !== false;

/** Settings → Sync: change url / token / on-off / storage. The token is only ever written here. */
export function saveSyncConf(patch: Partial<Conf> & { takeRemote?: boolean }) {
  const { takeRemote, ...rest } = patch;
  const cur = readSyncConf() ?? { url: '', token: '', enabled: false };
  const next = { ...cur, ...Object.fromEntries(Object.entries(rest).filter(([, v]) => v !== undefined)) } as Conf;
  if (next.url) next.url = String(next.url).trim().replace(/\/$/, '');
  if (next.storage) next.storage = storageMode(next.storage);
  if (next.download) next.download = downloadMode(next.download);
  writeAtomic(CONF_FILE, JSON.stringify(next, null, 2) + '\n', 0o600);
  if (patch.url !== undefined || patch.token !== undefined) {
    state = { used: state.used }; // another backend: start over (first sync merges both sides)
    saveState();
  }
  if (takeRemote !== undefined) {
    state.takeRemote = takeRemote;
    saveState();
  }
  void kick();
}

/** Settings → Sync → "Allow other devices" (only on the Mac that owns the backend): written into the dataset, so
 *  every device learns it through the normal sync */
export function setCrossDevice(on: boolean) {
  update((d) => ({ ...d, syncShared: { crossDevice: on, changedAt: Date.now(), by: hostname().replace(/\.local$/, '') } }));
  void kick();
}

/** the data file was damaged and a copy was restored: what the cloud has since then comes back instead of being
 *  overwritten by the older copy */
export function syncAfterRecovery() {
  state = { used: state.used, uploaded: state.uploaded, recover: true };
  saveState();
  void kick();
}

/** a file was just opened here (GET /api/files/<id>): counts for "last 30 days" and the cloud mode's day */
export function noteUse(id: string) {
  (state.used ??= {})[id] = Date.now();
  usedDirty = true;
}
let usedDirty = false;

let state: State = readJSON<State>(STATE_FILE) ?? {};
let savedState = '';
let stateAt = 0;
/** written only when it says something new (the time of the last check isn't) */
const saveState = () => {
  const text = JSON.stringify({ ...state, lastSync: undefined });
  if (text === savedState && Date.now() - stateAt < 600_000) return;
  savedState = text;
  stateAt = Date.now();
  writeAtomic(STATE_FILE, JSON.stringify(state));
};

/** the version both sides had last; kept in memory, so its unchanged things are the same objects as in the data */
let base: Doc | null | undefined;
function readBase(): Doc | null {
  if (base === undefined)
    try {
      base = parseText(readFileSync(BASE_FILE, 'utf8')) as Doc | null;
    } catch {
      base = null;
    }
  return base;
}
function saveBase(doc: Doc) {
  base = cloudCopy(doc);
  withLock(() => writeAtomic(BASE_FILE, toText(base!)));
}

let seen = Date.now();
/** a window asked for news: after a while without one, look at the cloud right away */
export function windowSeen() {
  const away = Date.now() - seen > 15_000;
  seen = Date.now();
  if (!away || !timer) return;
  lastRemote = 0;
  void round((m) => console.log(m));
}

export function syncStatus() {
  const c = readSyncConf();
  let host: string | null = null;
  try {
    host = c?.url ? new URL(c.url).host : null;
  } catch {
    host = null;
  }
  let counts = { total: 0, local: 0, cloudOnly: 0 };
  let crossDevice = false;
  try {
    const d = (rawData() ?? {}) as Doc;
    counts = storageCounts(d, (id) => !!filePath(id) && existsSync(filePath(id)!));
    crossDevice = crossDeviceOn(d as { syncShared?: { crossDevice?: boolean } });
  } catch {
    /* keep zeros */
  }
  return {
    configured: !!(c?.url && c.token),
    enabled: !!(c?.url && c.token && c.enabled),
    url: c?.url ?? '',
    host,
    hasToken: !!c?.token,
    lastSync: state.lastSync ?? null,
    lastError: state.lastError ?? null,
    storage: storageMode(c?.storage),
    download: downloadMode(c?.download),
    primary: isPrimary(c),
    crossDevice,
    paused: !!state.paused,
    files: counts,
    downloading: fileQueue.length,
  };
}

/* ------------------------------------------------------------------ files on demand */
async function cloudCall(conf: Conf, path: string, init: RequestInit = {}) {
  const res = await fetch(conf.url + path, {
    ...init,
    headers: { Authorization: `Bearer ${conf.token}`, ...(init.body && typeof init.body === 'string' ? { 'Content-Type': 'application/json' } : {}), ...(init.headers ?? {}) },
    signal: AbortSignal.timeout(init.method === 'PUT' || path.startsWith('/api/files/') ? 120_000 : 20_000),
  });
  if (res.status === 401) throw new Error('the cloud rejected the access token');
  if (res.status >= 500) throw new Error(`cloud error ${res.status}`);
  return res;
}

/** fetch one file from the cloud into files/ (no state written: the connector uses this too). true when it is here */
export async function fetchCloudFile(id: string): Promise<boolean> {
  const p = filePath(id);
  if (!p) return false;
  if (existsSync(p)) return true;
  const conf = readSyncConf();
  if (!conf?.url || !conf.token || !conf.enabled) return false;
  try {
    const res = await cloudCall(conf, `/api/files/${id}`);
    if (!res.ok) return false;
    saveFile(id, Buffer.from(await res.arrayBuffer()));
    return true;
  } catch {
    return false;
  }
}

const inflight = new Map<string, Promise<boolean>>();
/** make sure a file is on this Mac (dynamic download, or a file that lives in the cloud); true when it is */
export function ensureLocal(id: string): Promise<boolean> {
  const p = filePath(id);
  if (!p) return Promise.resolve(false);
  if (existsSync(p)) return Promise.resolve(true);
  let job = inflight.get(id);
  if (!job) {
    job = fetchCloudFile(id).then((ok) => {
      if (ok) state.uploaded = [...new Set([...(state.uploaded ?? []), id])];
      return ok;
    });
    job.finally(() => inflight.delete(id));
    inflight.set(id, job);
  }
  return job;
}

/* background downloads ("complete"), one after another, so the data is usable before every PDF has arrived */
let fileQueue: string[] = [];
let draining = false;
async function drain() {
  if (draining) return;
  draining = true;
  try {
    while (fileQueue.length) {
      const id = fileQueue[0];
      await ensureLocal(id);
      fileQueue = fileQueue.slice(1);
    }
  } finally {
    draining = false;
  }
}

/** Settings → Sync → "Download everything now": every file this Mac's mode keeps, fetched in the background */
export function downloadAll() {
  const conf = readSyncConf();
  if (!conf?.enabled) return 0;
  const d = (rawData() ?? {}) as Doc;
  const plan = planFiles(d, { mode: storageMode(conf.storage), download: 'complete', have: (id) => existsSync(filePath(id) ?? ''), uploaded: new Set(state.uploaded ?? []), used: state.used });
  // "all in the cloud" + Download everything = keep them all for now (they leave again after a day unused)
  const ids = storageMode(conf.storage) === 'cloud' ? [...fileIdsOf(d as Parameters<typeof fileIdsOf>[0])].filter((id) => !existsSync(filePath(id) ?? '')) : plan.download;
  const now = Date.now();
  if (storageMode(conf.storage) === 'cloud') for (const id of ids) (state.used ??= {})[id] = now;
  fileQueue = [...new Set([...fileQueue, ...ids])];
  void drain();
  return ids.length;
}

let busy = false;
let lastRemote = 0;
let timer: ReturnType<typeof setInterval> | undefined;

export function startSync(log: (m: string) => void = (m) => console.log(m)) {
  if (state.paused === undefined) state.paused = false;
  if (timer) return;
  timer = setInterval(() => void round(log), LOCAL_EVERY);
  timer.unref?.();
}
/** "Sync now" */
export async function kick(log: (m: string) => void = (m) => console.log(m)) {
  // a round already running (timer, another "Sync now"): wait for it, then run a full one
  while (running) await running;
  lastRemote = 0;
  return round(log, true);
}
let running: Promise<void> | null = null;

function round(log: (m: string) => void, force = false): Promise<void> {
  if (busy) return running ?? Promise.resolve();
  running = roundNow(log, force).finally(() => (running = null));
  return running;
}

async function roundNow(log: (m: string) => void, force = false) {
  const conf = readSyncConf();
  if (!conf?.url || !conf.token || !conf.enabled || busy) return;
  busy = true;
  const call = (path: string, init: RequestInit = {}) => cloudCall(conf, path, init);
  const primary = isPrimary(conf);
  const mode = storageMode(conf.storage);
  const dl = downloadMode(conf.download);
  /** not the owner: only sync while the owner allows other devices */
  const allowed = (remote: Doc) => {
    if (primary || crossDeviceOn(remote as { syncShared?: { crossDevice?: boolean } })) {
      state.paused = false;
      return true;
    }
    state.paused = true;
    throw new Error('cross-device sync is off on the Mac that owns this cloud (Settings → Sync there)');
  };

  const readLocal = (): { rev: number; doc: Doc } | null => {
    try {
      const doc = rawData() as Doc | null;
      return doc && { rev: Number(doc.rev ?? 0), doc };
    } catch {
      return null;
    }
  };
  /** what the backend understands: asked every round (/api/data/rev) */
  const cloud: Cloud = { call, delta: false, gzip: (t) => promisify(gzip)(t) };
  /** `expect`: the local rev this was worked out from; saved in between → not written, the next round merges */
  const writeLocal = (doc: Doc, expect: number | null) =>
    withLock(() => {
      const cur = readLocal();
      if ((cur?.rev ?? null) !== expect) return false;
      const rev = (cur?.rev ?? 0) + 1;
      keepDaily((cur?.doc ?? null) as Parameters<typeof keepDaily>[0]);
      // the cloud's content with this Mac's own interface state (sidebars, theme, …) kept
      putData({ ...withDevice(doc, cur?.doc), rev } as Parameters<typeof putData>[0]);
      recordVersions(cur?.doc as Parameters<typeof recordVersions>[0], doc as Parameters<typeof recordVersions>[1], 'sync');
      state.local = rev;
      state.remote = Number(doc.rev ?? 0);
      saveBase(doc);
      return true;
    });
  const fileIds = (d: Doc) => fileIdsOf(d as Parameters<typeof fileIdsOf>[0]); // notebook pages' files too

  const pushFiles = async (doc: Doc) => {
    const done = new Set(state.uploaded ?? []);
    for (const id of fileIds(doc)) {
      const p = filePath(id);
      if (done.has(id) || !p || !existsSync(p)) continue;
      const res = await call(`/api/files/${id}`, { method: 'PUT', body: readFileSync(p) });
      if (!res.ok) throw new Error(`file upload failed (${res.status})`);
      done.add(id);
      state.uploaded = [...done];
    }
    // previews: uploaded like files, under th_<fileId>
    for (const id of thumbFiles(doc)) {
      const p = thumbPath(id);
      if (done.has(thumbId(id)) || !p || !existsSync(p)) continue;
      const res = await call(`/api/files/${thumbId(id)}`, { method: 'PUT', body: readFileSync(p) });
      if (!res.ok) continue;
      done.add(thumbId(id));
    }
    state.uploaded = [...done];
  };
  /** what this Mac keeps follows the storage mode: queue downloads, fetch missing previews, remove what lives in the cloud */
  const pullFiles = async (doc: Doc) => {
    const uploaded = new Set(state.uploaded ?? []);
    const plan = planFiles(doc, { mode, download: dl, have: (id) => existsSync(filePath(id) ?? ''), uploaded, used: state.used });
    if (plan.download.length) {
      fileQueue = [...new Set([...fileQueue, ...plan.download])];
      void drain();
    }
    const now = Date.now();
    for (const id of thumbFiles(doc)) {
      const p = thumbPath(id);
      if (!p || existsSync(p) || now - (state.noThumb?.[id] ?? 0) < THUMB_RETRY) continue;
      const res = await call(`/api/files/${thumbId(id)}`);
      if (res.ok) {
        saveThumb(id, Buffer.from(await res.arrayBuffer()));
        uploaded.add(thumbId(id));
        if (state.noThumb) delete state.noThumb[id];
      } else (state.noThumb ??= {})[id] = now;
    }
    for (const id of plan.evict) {
      try {
        unlinkSync(filePath(id)!);
      } catch {
        /* already gone */
      }
    }
    state.uploaded = [...uploaded];
  };
  const push = async (L: { rev: number; doc: Doc }) => {
    // only the interface changed here (a sidebar folded, another theme): nothing to upload
    const B = readBase();
    if (B && state.remote !== undefined && same(L.doc, B)) {
      state.local = L.rev;
      return;
    }
    await pushFiles(L.doc);
    const rev = await sendData(cloud, B, state.remote ?? 0, cloudCopy(L.doc));
    if (rev === null || rev === 'same') return;
    state.local = L.rev;
    state.remote = rev;
    saveBase({ ...L.doc, rev });
  };
  const fetchRemote = () => getData(cloud, readBase(), state.remote) as Promise<Doc | null>;
  const keepCopy = (doc: Doc) => {
    const dir = join(DATA_DIR, 'conflicts');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, `study-data-${new Date().toISOString().replace(/[:.]/g, '-')}.json.gz`), gzipSync(JSON.stringify(doc)));
  };
  const conflict = async (L: { rev: number; doc: Doc }, remote: Doc) => {
    keepCopy(L.doc);
    const B = state.recover ? null : readBase();
    const merged = merge3(B ? cloudCopy(B) : undefined, cloudCopy(L.doc), cloudCopy(remote), { tieRemote: state.recover }) as Doc;
    if (!writeLocal({ ...merged, rev: remote.rev }, L.rev)) return;
    // the cloud still has `remote`: that is what the next comparison starts from
    saveBase(remote);
    state.local = -1; // not uploaded yet; stays "changed here" when the upload fails or someone else was faster
    state.recover = undefined;
    log('[sync] changed here and in the cloud — merged both');
    const now = readLocal();
    if (now) await push(now);
  };

  try {
    if (dataTrouble()) return; // damaged or gone: wait until it is restored (components/DataTrouble.tsx)
    const L = readLocal();
    if (L && state.local !== undefined && L.rev !== state.local && emptied(L.doc, readBase())) {
      log('[sync] the library here is suddenly empty: taking everything from the cloud again');
      state = { used: state.used, uploaded: state.uploaded, recover: true };
    }
    const first = state.local === undefined || state.remote === undefined;
    const localChanged = !!L && (first || L.rev !== state.local);
    const since = Date.now() - lastRemote;
    if (!force && ((!localChanged && since < (Date.now() - seen > 60_000 ? UNSEEN_EVERY : REMOTE_EVERY)) || (state.lastError && since < OFFLINE_EVERY))) return; // offline: back off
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
          // joining: this device takes the cloud copy (its own is kept in data/conflicts/)
          keepCopy(L.doc);
          if (!writeLocal(remote, L.rev)) return;
          log('[sync] took the data from the cloud');
        } else if (remote && !L) writeLocal(remote, null);
        else if (remote && L && same(L.doc, remote)) {
          state.local = L.rev;
          state.remote = remoteRev;
          saveBase(remote);
        } else if (remote && L) await conflict(L, remote);
        state.takeRemote = undefined;
      }
    } else if (localChanged && !remoteChanged) {
      if (state.paused) throw new Error('cross-device sync is off on the Mac that owns this cloud (Settings → Sync there)');
      await push(L!);
    } else if (!localChanged && remoteChanged) {
      const remote = await fetchRemote();
      if (remote && allowed(remote)) writeLocal(remote, L?.rev ?? null);
    } else if (localChanged && remoteChanged) {
      const remote = await fetchRemote();
      if (remote) allowed(remote);
      if (!remote) await push(L!);
      else if (same(L!.doc, remote)) {
        state.local = L!.rev;
        state.remote = remoteRev;
        saveBase(remote);
      } else await conflict(L!, remote);
    }
    // files follow the storage mode (downloads in the background, previews, files that now live in the cloud)
    const now = readLocal();
    if (now && (remoteChanged || force || filesDue())) await pullFiles(now.doc);
    if (now && localChanged) await pushFiles(now.doc); // previews made since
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

/* the file plan also runs once a minute without changes (a file's 30 days / 1 day may have run out) */
let lastFiles = 0;
function filesDue() {
  if (Date.now() - lastFiles < 60_000 && !usedDirty) return false;
  lastFiles = Date.now();
  usedDirty = false;
  return true;
}
