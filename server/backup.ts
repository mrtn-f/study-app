/*
 * Local backups (the monthly reminder in the app, components/Backup.tsx): copies study-data.json and the files/
 * folder to <dir>/MyStudy Backup <YYYY-MM-DD HH-MM>/. <dir> is any folder, e.g. on an external drive
 * (/Volumes/<drive>/…); the default is ~/Documents/MyStudy Backups (override MYSTUDY_BACKUP_DIR).
 * All backups are kept; the app only remembers when the last one was made.
 *
 * Restore (Settings → Backups → Restore…): listBackups finds the dated folders in the default folder, on connected
 * drives and in any folder you name; restoreBackup first saves the current data as "MyStudy Before restore <date>"
 * in the default folder, then copies the backup's files/ in and writes its study-data.json with a new `rev`, so the
 * open app (and the connector, and sync) pick it up like any other change. The automatic daily copies
 * (server/store.ts, data/daily/) are listed too; they hold the data (compressed) only, their files are still in files/.
 */
import { execFile } from 'node:child_process';
import { constants, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { copyFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, isAbsolute, join, relative, resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';
import type { Dataset } from '../src/types';
import { DAILY_DIR, DATA_FILE, FILES_DIR, PARTS_DIR } from './paths';
import { COPY, dataTrouble, parseText, rawData, writeData } from './store';

export const DEFAULT_BACKUP_DIR = process.env.MYSTUDY_BACKUP_DIR ?? join(homedir(), 'Documents', 'MyStudy Backups');

/** external drives (macOS mounts them under /Volumes; the system disk is left out) */
export function listVolumes(): { name: string; path: string; free?: number }[] {
  if (!existsSync('/Volumes')) return [];
  return readdirSync('/Volumes')
    .filter((n) => !n.startsWith('.') && n !== 'Macintosh HD' && n !== 'Recovery')
    .map((n) => ({ name: n, path: join('/Volumes', n) }))
    .filter((v) => {
      try {
        return statSync(v.path).isDirectory();
      } catch {
        return false;
      }
    });
}

const expand = (p: string) => (p.startsWith('~/') ? join(homedir(), p.slice(2)) : p);

/** makes the dated folder and writes the data into it; the files are copied by the caller */
function startBackup(dir: string, label: string): { out: string; at: number } {
  const target = resolve(expand(dir.trim() || DEFAULT_BACKUP_DIR));
  if (!isAbsolute(target)) throw new Error('Choose a full folder path');
  if (target.startsWith('/Volumes/') && !existsSync(target.split('/').slice(0, 3).join('/'))) throw new Error('That drive is not connected');
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  const name = `${label} ${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}-${pad(now.getMinutes())}`;
  let out = join(target, name);
  for (let n = 2; existsSync(out); n++) out = join(target, `${name} (${n})`);
  mkdirSync(out, { recursive: true });
  if (existsSync(DATA_FILE)) {
    if (dataTrouble()) {
      cpSync(DATA_FILE, join(out, 'study-data.json')); // as it is: it may still be repairable
      if (existsSync(PARTS_DIR)) cpSync(PARTS_DIR, join(out, 'parts'), { recursive: true });
    } else writeFileSync(join(out, 'study-data.json'), JSON.stringify(rawData())); // everything in one file
  }
  return { out, at: now.getTime() };
}

export function backupNow(dir = DEFAULT_BACKUP_DIR, label = 'MyStudy Backup'): { path: string; at: number } {
  const { out, at } = startBackup(dir, label);
  // on the Mac's own disk the copies share their room with the originals until one of them changes
  if (existsSync(FILES_DIR)) cpSync(FILES_DIR, join(out, 'files'), { recursive: true, mode: constants.COPYFILE_FICLONE });
  return { path: out, at };
}

/** bytes copied so far, for the progress bar */
export interface BackupProgress {
  done: number;
  total: number;
}

/** backupNow file by file, without holding up the server, so how far it is can be asked meanwhile */
export async function backupSteps(dir: string | undefined, onProgress: (p: BackupProgress) => void): Promise<{ path: string; at: number }> {
  const { out, at } = startBackup(dir ?? DEFAULT_BACKUP_DIR, 'MyStudy Backup');
  const files: { rel: string; size: number }[] = [];
  if (existsSync(FILES_DIR)) {
    mkdirSync(join(out, 'files'), { recursive: true });
    for (const e of readdirSync(FILES_DIR, { recursive: true, withFileTypes: true })) {
      const rel = relative(FILES_DIR, join(e.parentPath, e.name));
      if (e.isDirectory()) mkdirSync(join(out, 'files', rel), { recursive: true });
      else files.push({ rel, size: statSync(join(FILES_DIR, rel)).size });
    }
  }
  const total = files.reduce((n, f) => n + f.size, 0);
  let done = 0;
  onProgress({ done, total });
  for (const f of files) {
    try {
      await copyFile(join(FILES_DIR, f.rel), join(out, 'files', f.rel), constants.COPYFILE_FICLONE);
    } catch (e) {
      // cleared away while the backup ran: nothing uses it any more
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT' || existsSync(join(FILES_DIR, f.rel))) throw e;
    }
    done += f.size;
    onProgress({ done, total });
  }
  return { path: out, at };
}

export interface BackupEntry {
  path: string;
  name: string;
  /** when it was made (the data file's modification time) */
  at: number;
  where: string;
  pages: number;
  sets: number;
  cards: number;
  files: number;
}

const dataFileOf = (dir: string) => [join(dir, 'study-data.json'), join(dir, COPY)].find((p) => existsSync(p));

function readBackupData(dir: string): Partial<Dataset> | null {
  try {
    const bytes = readFileSync(dataFileOf(dir)!);
    const d = parseText((bytes[0] === 0x1f && bytes[1] === 0x8b ? gunzipSync(bytes) : bytes).toString('utf8'), join(dir, 'parts'));
    return d && Array.isArray(d.items) ? d : null;
  } catch {
    return null;
  }
}

/** a backup never changes: read once, however often the list is opened */
const known = new Map<string, { at: number; entry: BackupEntry | null }>();
function entryOf(path: string, where: string): BackupEntry | null {
  const at = statSync(dataFileOf(path) ?? path).mtimeMs;
  const k = known.get(path);
  if (k?.at === at) return k.entry && { ...k.entry, where };
  const entry = readEntry(path, where);
  known.set(path, { at, entry });
  return entry;
}
function readEntry(path: string, where: string): BackupEntry | null {
  const d = readBackupData(path);
  if (!d) return null;
  let files = 0;
  try {
    if (existsSync(join(path, 'file-ids.json'))) files = (JSON.parse(readFileSync(join(path, 'file-ids.json'), 'utf8')) as string[]).length;
    else files = existsSync(join(path, 'files')) ? readdirSync(join(path, 'files')).filter((n) => !n.startsWith('.')).length : 0;
  } catch {
    /* unreadable files folder: still restorable as data */
  }
  return {
    path,
    name: basename(path),
    at: statSync(dataFileOf(path)!).mtimeMs,
    where,
    pages: (d.items ?? []).filter((i) => !i.draft).length,
    sets: (d.decks ?? []).length,
    cards: (d.cards ?? []).length,
    files,
  };
}

/** backups in the default folder, in "MyStudy Backups" on every connected drive and in `extra` folders; newest first */
export function listBackups(extra: string[] = []): BackupEntry[] {
  const places = [
    { dir: DAILY_DIR, where: 'Automatic copy' },
    { dir: DEFAULT_BACKUP_DIR, where: 'Default folder' },
    ...listVolumes().map((v) => ({ dir: join(v.path, 'MyStudy Backups'), where: v.name })),
    ...extra.filter((x) => x.trim()).map((x) => ({ dir: resolve(expand(x.trim())), where: x.trim() })),
  ];
  const seen = new Set<string>();
  const out: BackupEntry[] = [];
  for (const { dir, where } of places) {
    if (!existsSync(dir)) continue;
    // a typed path may point at one backup folder itself
    const candidates = dataFileOf(dir) ? [dir] : safeList(dir).map((n) => join(dir, n));
    for (const p of candidates) {
      if (seen.has(p)) continue;
      seen.add(p);
      const e = entryOf(p, where);
      if (e) out.push(e);
    }
  }
  return out.sort((a, b) => b.at - a.at);
}

function safeList(dir: string): string[] {
  try {
    return readdirSync(dir).filter((n) => !n.startsWith('.') && statSync(join(dir, n)).isDirectory());
  } catch {
    return [];
  }
}

/** replaces the current data with a backup's; the current data is saved first. Returns where that copy went. */
export function restoreBackup(path: string): { safety: string; rev: number; recovered: boolean } {
  const src = resolve(expand(path.trim()));
  const d = readBackupData(src);
  if (!d) throw new Error('That folder holds no MyStudy backup (study-data.json is missing or unreadable)');
  const safety = existsSync(DATA_FILE) ? backupNow(DEFAULT_BACKUP_DIR, 'MyStudy Before restore').path : '';
  // files first, so the restored data never points at a missing file; files the backup doesn't know stay until the
  // normal clean-up removes them (they are in the safety copy)
  if (existsSync(join(src, 'files'))) cpSync(join(src, 'files'), FILES_DIR, { recursive: true });
  const recovered = !!dataTrouble();
  const { rev: old, ...data } = d as Dataset & { rev?: number };
  // over a damaged file nobody knows the last rev: jump ahead, so every open window notices
  const rev = writeData(data as Dataset, recovered ? { rev: (old ?? 0) + 100_000 } : undefined, 'restore');
  return { safety, rev, recovered };
}

/** the Mac's own "choose a folder" window; '' when it was cancelled */
export function chooseFolder(): Promise<string> {
  return new Promise((resolve, reject) => {
    if (process.platform !== 'darwin') return reject(new Error('Choosing a folder only works on a Mac. Type the path instead.'));
    execFile('osascript', ['-e', 'activate', '-e', 'POSIX path of (choose folder with prompt "Choose a folder for MyStudy backups")'], (e, out, stderr) => {
      // -128 = the window was cancelled
      if (e) return /-128/.test(stderr) ? resolve('') : reject(new Error('The folder window could not be opened. Type the path instead.'));
      resolve(out.trim().replace(/(.)\/$/, '$1'));
    });
  });
}
