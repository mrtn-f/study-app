/*
 * The Mac's own file window for files and folders at once (a web page's can only do one of the two). The page gets a list of what
 * was chosen, folders walked through, and then asks for each file; only files from a list made here are ever read.
 */
import { lstat, readdir, readFile } from 'node:fs/promises';
import { basename, join } from 'node:path';

export interface PickedFile {
  /** folder names from the chosen folder down to the file */
  path: string[];
  name: string;
  full: string;
  changed: number;
}
const allowed = new Set<string>();

export async function listPicked(chosen: string[]): Promise<PickedFile[]> {
  const out: PickedFile[] = [];
  const walk = async (full: string, path: string[]) => {
    const name = basename(full);
    if (name.startsWith('.')) return;
    // links inside a folder are left out: they could lead anywhere, also in circles
    const s = await lstat(full).catch(() => null);
    if (s?.isFile()) {
      allowed.add(full);
      out.push({ path, name, full, changed: s.mtimeMs });
    } else if (s?.isDirectory()) for (const k of (await readdir(full).catch(() => [])).sort()) await walk(join(full, k), [...path, name]);
  };
  for (const f of chosen) await walk(f, []);
  return out;
}

export async function readPicked(full: unknown): Promise<Uint8Array> {
  if (typeof full !== 'string' || !allowed.delete(full)) throw new Error('not chosen');
  return readFile(full);
}
