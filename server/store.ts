/*
 * Reading and writing study-data.json (atomic rename, `rev` bumped on every save) and the files/ folder.
 * Used by the local API (server/api.ts) and the Claude connector (mcp/server.ts), two processes that share the folder:
 *   lock      every read → change → write runs under study-data.json.lock, so neither overwrites the other's save
 *   damaged   a data file that can't be read (or vanished while automatic copies exist) is never taken for an empty
 *             library: reading and writing throw DataTrouble, the damaged file is kept in data/damaged/, and nothing is
 *             written until the user restores a copy (components/DataTrouble.tsx) or an open window still has the data
 *   daily     the first save of a day first keeps the file as it was: data/daily/<YYYY-MM-DD>/ (14 newest), listed and
 *             restored like any backup (server/backup.ts), compressed. Files they use are not cleaned up.
 *   parts     big drawings have their own files in data/parts/ (src/lib/parts.ts); everything here takes and gives the
 *             whole dataset
 *   in memory the last version read or written stays in memory and is used as long as the file on the disk is the same one,
 *             so asking for `rev` only looks at the file's date. It must never be changed in place: readData gives a copy
 *             of one's own, peekData the shared one.
 */
import { gunzipSync, gzipSync } from 'node:zlib';
import { closeSync, copyFileSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, readdirSync, renameSync, rmSync, statSync, unlinkSync, utimesSync, writeFileSync, writeSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { emptyDataset, type Dataset } from '../src/types';
import { fileIdsOf } from '../src/lib/files';
import type { VersionBy } from '../src/lib/versions';
import { recordVersions, versionFileIds } from './versions';
import { applyPatch, diff, PatchMismatch, type Patch } from '../src/lib/patch';
import { drawings, join as joinParts, partNames, split } from '../src/lib/parts';
import { BASE_FILE, DAILY_DIR, DATA_DIR, DATA_FILE, FILES_DIR, PARTS_DIR, THUMBS_DIR } from './paths';

const KEEP_DAILY = 14;
/** a day's copy: the whole dataset in one compressed file (copies from before Dec 29 2026 aren't compressed) */
export const COPY = 'study-data.json.gz';

export class DataTrouble extends Error {
  constructor(public kind: 'damaged' | 'missing') {
    super(kind === 'damaged' ? 'MyStudy’s data file is damaged and can’t be read. Nothing was changed. Open MyStudy to restore a copy.' : 'MyStudy’s data file is gone, but automatic copies of it exist. Nothing was changed. Open MyStudy to restore one.');
  }
}

const dailyDirs = () => (existsSync(DAILY_DIR) ? readdirSync(DAILY_DIR).filter((n) => /^\d{4}-\d\d-\d\d$/.test(n) && (existsSync(join(DAILY_DIR, n, COPY)) || existsSync(join(DAILY_DIR, n, 'study-data.json')))).sort() : []);

let keptDamaged = '';
/** the damaged file is set aside once (it may still be repairable) */
function keepDamaged() {
  const s = statSync(DATA_FILE);
  const id = `${s.mtimeMs}-${s.size}`;
  if (keptDamaged === id) return;
  const dir = join(DATA_DIR, 'damaged');
  const to = join(dir, `study-data-${new Date(s.mtimeMs).toISOString().replace(/[:.]/g, '-')}.json`);
  if (!existsSync(to)) {
    mkdirSync(dir, { recursive: true });
    copyFileSync(DATA_FILE, to);
  }
  keptDamaged = id;
}

type Raw = Partial<Dataset> & { rev?: number };
const partFile = (name: string, dir = PARTS_DIR) => join(dir, `${name}.json`);

/** a data file's text as the whole dataset; null when it isn't one, throws when it can't be read */
export function parseText(text: string, partsDir = PARTS_DIR): Raw | null {
  const d = JSON.parse(text) as Raw;
  if (!d || typeof d !== 'object' || !(Array.isArray(d.items) || typeof d.rev === 'number')) return null;
  return text.includes('"$part"') ? (joinParts(d as Record<string, unknown>, (n) => JSON.parse(readFileSync(partFile(n, partsDir), 'utf8'))) as Raw) : d;
}

/** which file is there now: every save puts a new one in place */
function stamp(): string | null {
  const s = statSync(DATA_FILE, { bigint: true, throwIfNoEntry: false });
  return s ? `${s.ino}-${s.mtimeNs}-${s.size}` : null;
}
let memory: { stamp: string; raw: Raw; whole?: Dataset } | null = null;

/** the file's content; null on a first start; throws DataTrouble */
function parseFile(): Raw | null {
  for (let again = 0; ; again++) {
    const now = stamp();
    if (now === null) {
      memory = null;
      if (dailyDirs().length) throw new DataTrouble('missing');
      return null;
    }
    if (memory?.stamp === now) return memory.raw;
    try {
      const raw = parseText(readFileSync(DATA_FILE, 'utf8'));
      if (raw && stamp() === now) return (memory = { stamp: now, raw }).raw;
      if (raw && again < 5) continue; // saved while it was read
      if (raw) return raw;
    } catch (e) {
      // replaced while it was read, and the parts of the old one already swept away
      if (stamp() !== now && again < 5) continue;
      if ((e as NodeJS.ErrnoException).code && (e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
    }
    keepDamaged();
    throw new DataTrouble('damaged');
  }
}

/** null = fine (or a first start) */
export function dataTrouble(): DataTrouble['kind'] | null {
  try {
    parseFile();
    return null;
  } catch (e) {
    if (e instanceof DataTrouble) return e.kind;
    throw e;
  }
}

/** exactly what the file says, shared: never change it in place */
export const rawData = (): Raw | null => parseFile();

const whole = (d: Raw): Dataset => {
  const base = emptyDataset();
  return { ...base, ...d, settings: { ...base.settings, ...(d.settings ?? {}) } } as Dataset;
};

/** the dataset, shared: only for looking at */
export function peekData(): Dataset {
  const raw = parseFile();
  if (!raw) return whole({});
  if (memory?.raw !== raw) return whole(raw);
  return (memory.whole ??= whole(raw));
}

/** the dataset as a copy of one's own */
export function readData(): Dataset {
  // big drawings are shared: nothing changes a stroke in place
  const d = peekData() as unknown as Record<string, unknown>;
  const { main } = split(d);
  const ink = drawings(d);
  return joinParts(structuredClone(main), (n) => ink.get(n)) as unknown as Dataset;
}

export function currentRev(): number {
  return Number(parseFile()?.rev ?? 0);
}

/* ------------------------------------------------------------------ one writer at a time */
const LOCK = DATA_FILE + '.lock';
const nap = new Int32Array(new SharedArrayBuffer(4));
let depth = 0;
/** runs `fn` while no other process (app, connector) writes the data file */
export function withLock<T>(fn: () => T): T {
  if (depth) return fn();
  mkdirSync(dirname(DATA_FILE), { recursive: true });
  const until = Date.now() + 20_000;
  for (;;) {
    try {
      closeSync(openSync(LOCK, 'wx'));
      break;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
      try {
        // left behind by a process that was killed while writing
        if (Date.now() - statSync(LOCK).mtimeMs > 15_000) unlinkSync(LOCK);
      } catch {
        /* just released */
      }
      if (Date.now() > until) throw new Error('The data file is busy. Try again.');
      Atomics.wait(nap, 0, 0, 10);
    }
  }
  depth++;
  try {
    return fn();
  } finally {
    depth--;
    rmSync(LOCK, { force: true });
  }
}

const dayName = (t = Date.now()) => {
  const d = new Date(t);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/** before the first change of a day: keep the data file as it is (called by every writer, with its parsed content) */
export function keepDaily(cur: Partial<Dataset> | null, now = Date.now()) {
  if (!cur || !(cur.items?.length || cur.decks?.length || cur.cards?.length)) return;
  const dir = join(DAILY_DIR, dayName(now));
  if (existsSync(join(dir, COPY)) || existsSync(join(dir, 'study-data.json'))) return;
  try {
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'file-ids.json'), JSON.stringify([...fileIdsOf(cur)]));
    writeFileSync(join(dir, `${COPY}.tmp`), gzipSync(JSON.stringify(cur), { level: 5 }));
    renameSync(join(dir, `${COPY}.tmp`), join(dir, COPY));
    for (const old of dailyDirs().slice(0, -KEEP_DAILY)) rmSync(join(DAILY_DIR, old), { recursive: true, force: true });
    for (const day of dailyDirs()) packFile(join(DAILY_DIR, day, 'study-data.json'));
  } catch (e) {
    console.error('[daily copy]', (e as Error).message); // e.g. a full disk: saving itself goes on
  }
}

/** an older automatic copy takes a tenth of the room compressed; the original goes only once that one reads the same */
export function packFile(path: string) {
  try {
    if (!existsSync(path)) return;
    const { atime, mtime } = statSync(path);
    const bytes = readFileSync(path);
    writeFileSync(`${path}.gz.tmp`, gzipSync(bytes, { level: 5 }));
    if (!gunzipSync(readFileSync(`${path}.gz.tmp`)).equals(bytes)) return rmSync(`${path}.gz.tmp`);
    utimesSync(`${path}.gz.tmp`, atime, mtime);
    renameSync(`${path}.gz.tmp`, `${path}.gz`);
    unlinkSync(path);
  } catch (e) {
    console.error('[copies]', (e as Error).message);
  }
}

/** big drawings go into files of their own (once: a part never changes), the text names them */
export function toText(doc: object): string {
  const { main, parts } = split(doc as Record<string, unknown>);
  for (const [name, text] of parts) {
    const p = partFile(name);
    if (existsSync(p)) continue;
    mkdirSync(PARTS_DIR, { recursive: true });
    // on the disk for sure before the data file that names it
    const f = openSync(`${p}.tmp`, 'w');
    try {
      writeSync(f, text());
      fsyncSync(f);
    } finally {
      closeSync(f);
    }
    renameSync(`${p}.tmp`, p);
  }
  return JSON.stringify(main);
}

/** atomic: a crash while writing leaves the old file */
export function putData(doc: Raw) {
  const text = toText(doc);
  writeFileSync(DATA_FILE + '.tmp', text);
  renameSync(DATA_FILE + '.tmp', DATA_FILE);
  memory = { stamp: stamp()!, raw: doc };
  sweepParts(text);
}

let lastSweep = 0;
/** drawings neither the data file nor the last synced version names any more (inside the lock, at most once a minute;
 *  whoever reads an older data file right now reads the new one instead: parseFile) */
export function sweepParts(text: string, now = Date.now()) {
  if (now - lastSweep < 60_000 || !existsSync(PARTS_DIR)) return;
  lastSweep = now;
  try {
    const used = new Set([...partNames(text), ...(existsSync(BASE_FILE) ? partNames(readFileSync(BASE_FILE, 'utf8')) : [])]);
    // a damaged data file set aside may still be repaired
    const aside = join(DATA_DIR, 'damaged');
    if (existsSync(aside)) for (const n of readdirSync(aside)) for (const p of partNames(readFileSync(join(aside, n), 'utf8'))) used.add(p);
    for (const n of readdirSync(PARTS_DIR)) {
      const p = join(PARTS_DIR, n);
      if (!used.has(n.replace(/\.json$/, '')) && now - statSync(p).mtimeMs > 60_000) unlinkSync(p);
    }
  } catch (e) {
    console.error('[parts]', (e as Error).message);
  }
}

/** writes the dataset with rev + 1; returns the new rev. `over`: replaces a damaged or missing file (restoring a copy,
 *  or a window that still has everything) and counts on from that rev */
export function writeData(data: Dataset, over?: { rev: number }, by?: VersionBy): number {
  return withLock(() => {
    let cur: ReturnType<typeof parseFile> = null;
    try {
      cur = parseFile();
    } catch (e) {
      if (!(over && e instanceof DataTrouble)) throw e;
    }
    const rev = Math.max(Number(cur?.rev ?? 0), over?.rev ?? 0) + 1;
    keepDaily(cur);
    putData({ ...data, rev });
    recordVersions(cur, data, by);
    gcFiles(data);
    return rev;
  });
}

/** a window's save (PUT /api/data), whole or as the changes since `baseRev`: refused with the current data when someone else
 *  saved in between; `again` = the changes don't fit what is here, the window sends everything */
export function saveFrom(baseRev: number | undefined, data: Dataset | null, patch?: Patch): { rev: number; healed?: boolean } | { newer: Dataset } | { again: true } {
  return withLock(() => {
    const trouble = dataTrouble();
    if (trouble) {
      // the window loaded the library before the file broke: it still has all of it
      if (!baseRev) throw new DataTrouble(trouble);
      if (!data) return { again: true };
      return { rev: writeData(data, { rev: baseRev + 1000 }), healed: true };
    }
    const now = currentRev();
    if (baseRev !== undefined && now > baseRev) return { newer: peekData() };
    if (data) return { rev: writeData(data) };
    if (!patch || baseRev !== now) return { again: true };
    try {
      return { rev: writeData(applyPatch(peekData(), patch)) };
    } catch (e) {
      if (e instanceof PatchMismatch) return { again: true };
      throw e;
    }
  });
}

/** the versions the windows were given last, so they can be told only what is new */
const given = new Map<number, Dataset>();
/** what a window gets: everything, or with `since` the changes since the version it has */
export function dataFor(since?: number): Dataset | { rev: number; patch: Patch } {
  const d = peekData();
  const rev = Number(d.rev ?? 0);
  const old = since ? given.get(since) : undefined;
  given.set(rev, d);
  for (const r of [...given.keys()].slice(0, -4)) given.delete(r);
  if (!old) return d;
  return { rev, patch: diff({ ...old, rev: 0 }, { ...d, rev: 0 }) ?? { o: {} } };
}

let lastGc = 0;
/** removes binaries no item (or Bin entry) uses any more — at most hourly, only files older than a day (a fresh
 *  upload may not be in the dataset yet) */
export function gcFiles(data: Dataset, now = Date.now()) {
  if (now - lastGc < 3_600_000 || !existsSync(FILES_DIR)) return;
  lastGc = now;
  const used = fileIdsOf(data); // notebook pages' PDFs and images count too
  // files an automatic copy still needs
  for (const day of dailyDirs())
    try {
      for (const id of JSON.parse(readFileSync(join(DAILY_DIR, day, 'file-ids.json'), 'utf8')) as string[]) used.add(id);
    } catch {
      return; // can't tell what it needs: clean up nothing
    }
  try {
    for (const id of versionFileIds()) used.add(id);
  } catch {
    return;
  }
  for (const name of readdirSync(FILES_DIR)) {
    const p = join(FILES_DIR, name);
    try {
      if (!used.has(name) && now - statSync(p).mtimeMs > 86_400_000) unlinkSync(p);
    } catch {
      /* ignore */
    }
  }
  // previews of files nobody uses any more
  if (existsSync(THUMBS_DIR))
    for (const name of readdirSync(THUMBS_DIR)) {
      const p = join(THUMBS_DIR, name);
      try {
        if (!used.has(name) && now - statSync(p).mtimeMs > 86_400_000) unlinkSync(p);
      } catch {
        /* ignore */
      }
    }
}

/** read → change → write in one go (the connector's way of editing) */
export function update(fn: (d: Dataset) => Dataset | void): Dataset {
  return withLock(() => {
    const d = readData();
    const out = fn(d) ?? d;
    out.rev = writeData(out);
    return out;
  });
}

const safeId = (id: string) => /^[A-Za-z0-9_-]{4,64}$/.test(id);

export function filePath(id: string): string | null {
  return safeId(id) ? join(FILES_DIR, id) : null;
}

export function saveFile(id: string, bytes: Buffer) {
  const p = filePath(id);
  if (!p) throw new Error('bad file id');
  mkdirSync(FILES_DIR, { recursive: true });
  writeFileSync(p, bytes);
}

/** small preview pictures of documents (thumbs/<fileId>, JPEG): always kept on this device and synced, even when the
 *  file itself is only in the cloud (src/lib/storageModes.ts) */
export function thumbPath(fileId: string): string | null {
  return safeId(fileId) ? join(THUMBS_DIR, fileId) : null;
}
export function saveThumb(fileId: string, bytes: Buffer) {
  const p = thumbPath(fileId);
  if (!p) throw new Error('bad file id');
  if (bytes.length > 600_000) throw new Error('preview too big');
  mkdirSync(THUMBS_DIR, { recursive: true });
  writeFileSync(p, bytes);
}
