/*
 * Reading and writing study-data.json (atomic rename, `rev` bumped on every save) and the files/ folder.
 * Used by the local API (server/api.ts) and the Claude connector (mcp/server.ts), two processes that share the folder:
 *   lock      every read → change → write runs under study-data.json.lock, so neither overwrites the other's save
 *   damaged   a data file that can't be read (or vanished while automatic copies exist) is never taken for an empty
 *             library: reading and writing throw DataTrouble, the damaged file is kept in data/damaged/, and nothing is
 *             written until the user restores a copy (components/DataTrouble.tsx) or an open window still has the data
 *   daily     the first save of a day first keeps the file as it was: data/daily/<YYYY-MM-DD>/ (14 newest), listed and
 *             restored like any backup (server/backup.ts). Files they use are not cleaned up.
 */
import { closeSync, constants, copyFileSync, existsSync, mkdirSync, openSync, readFileSync, readdirSync, renameSync, rmSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { emptyDataset, type Dataset } from '../src/types';
import { fileIdsOf } from '../src/lib/files';
import type { VersionBy } from '../src/lib/versions';
import { recordVersions, versionFileIds } from './versions';
import { DAILY_DIR, DATA_DIR, DATA_FILE, FILES_DIR, THUMBS_DIR } from './paths';

const KEEP_DAILY = 14;

export class DataTrouble extends Error {
  constructor(public kind: 'damaged' | 'missing') {
    super(kind === 'damaged' ? 'MyStudy’s data file is damaged and can’t be read. Nothing was changed. Open MyStudy to restore a copy.' : 'MyStudy’s data file is gone, but automatic copies of it exist. Nothing was changed. Open MyStudy to restore one.');
  }
}

const dailyDirs = () => (existsSync(DAILY_DIR) ? readdirSync(DAILY_DIR).filter((n) => /^\d{4}-\d\d-\d\d$/.test(n) && existsSync(join(DAILY_DIR, n, 'study-data.json'))).sort() : []);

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

/** the file's content; null on a first start; throws DataTrouble */
function parseFile(): (Partial<Dataset> & { rev?: number }) | null {
  let raw: string;
  try {
    raw = readFileSync(DATA_FILE, 'utf8');
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
    if (dailyDirs().length) throw new DataTrouble('missing');
    return null;
  }
  try {
    const d = JSON.parse(raw) as Partial<Dataset>;
    if (d && typeof d === 'object' && (Array.isArray(d.items) || typeof d.rev === 'number')) return d;
  } catch {
    /* damaged */
  }
  keepDamaged();
  throw new DataTrouble('damaged');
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

export function readData(): Dataset {
  const d = parseFile() ?? {};
  const base = emptyDataset();
  return { ...base, ...d, settings: { ...base.settings, ...(d.settings ?? {}) } } as Dataset;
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
  if (existsSync(join(dir, 'study-data.json'))) return;
  try {
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'file-ids.json'), JSON.stringify([...fileIdsOf(cur)]));
    copyFileSync(DATA_FILE, join(dir, 'study-data.json.tmp'), constants.COPYFILE_FICLONE);
    renameSync(join(dir, 'study-data.json.tmp'), join(dir, 'study-data.json'));
    for (const old of dailyDirs().slice(0, -KEEP_DAILY)) rmSync(join(DAILY_DIR, old), { recursive: true, force: true });
  } catch (e) {
    console.error('[daily copy]', (e as Error).message); // e.g. a full disk: saving itself goes on
  }
}

/** atomic: a crash while writing leaves the old file */
export function putFile(text: string) {
  writeFileSync(DATA_FILE + '.tmp', text);
  renameSync(DATA_FILE + '.tmp', DATA_FILE);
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
    putFile(JSON.stringify({ ...data, rev }, null, 1));
    recordVersions(cur, data, by);
    gcFiles(data);
    return rev;
  });
}

/** a window's save (PUT /api/data): refused with the current data when someone else saved in between */
export function saveFrom(baseRev: number | undefined, data: Dataset): { rev: number; healed?: boolean } | { newer: Dataset } {
  return withLock(() => {
    const trouble = dataTrouble();
    if (trouble) {
      // the window loaded the library before the file broke: it still has all of it
      if (!baseRev) throw new DataTrouble(trouble);
      return { rev: writeData(data, { rev: baseRev + 1000 }), healed: true };
    }
    if (baseRev !== undefined && currentRev() > baseRev) return { newer: readData() };
    return { rev: writeData(data) };
  });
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
