/*
 * Local backups (the monthly reminder in the app, components/Backup.tsx): copies study-data.json and the files/
 * folder to <dir>/MyStudy Backup <YYYY-MM-DD HH-MM>/. <dir> is any folder, e.g. on an external drive
 * (/Volumes/<drive>/…); the default is ~/Documents/MyStudy Backups (override MYSTUDY_BACKUP_DIR).
 * All backups are kept; the app only remembers when the last one was made.
 */
import { cpSync, existsSync, mkdirSync, readdirSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';
import { DATA_FILE, FILES_DIR } from './paths';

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

export function backupNow(dir = DEFAULT_BACKUP_DIR): { path: string; at: number } {
  const target = resolve(expand(dir.trim() || DEFAULT_BACKUP_DIR));
  if (!isAbsolute(target)) throw new Error('Choose a full folder path');
  if (target.startsWith('/Volumes/') && !existsSync(target.split('/').slice(0, 3).join('/'))) throw new Error('That drive is not connected');
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  const name = `MyStudy Backup ${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}-${pad(now.getMinutes())}`;
  const out = join(target, name);
  mkdirSync(out, { recursive: true });
  if (existsSync(DATA_FILE)) cpSync(DATA_FILE, join(out, 'study-data.json'));
  if (existsSync(FILES_DIR)) cpSync(FILES_DIR, join(out, 'files'), { recursive: true });
  return { path: out, at: now.getTime() };
}
