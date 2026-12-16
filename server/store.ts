/*
 * Reading and writing study-data.json (atomic rename, `rev` bumped on every save) and the files/ folder.
 * Used by the local API (server/api.ts) and the Claude connector (mcp/server.ts).
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { emptyDataset, type Dataset } from '../src/types';
import { DATA_FILE, FILES_DIR } from './paths';

export function readData(): Dataset {
  if (!existsSync(DATA_FILE)) return emptyDataset();
  try {
    const d = JSON.parse(readFileSync(DATA_FILE, 'utf8')) as Partial<Dataset>;
    const base = emptyDataset();
    return { ...base, ...d, settings: { ...base.settings, ...(d.settings ?? {}) } } as Dataset;
  } catch {
    return emptyDataset();
  }
}

export function currentRev(): number {
  try {
    return existsSync(DATA_FILE) ? Number(JSON.parse(readFileSync(DATA_FILE, 'utf8')).rev ?? 0) : 0;
  } catch {
    return 0;
  }
}

/** writes the dataset with rev + 1; returns the new rev */
export function writeData(data: Dataset): number {
  const rev = currentRev() + 1;
  mkdirSync(dirname(DATA_FILE), { recursive: true });
  writeFileSync(DATA_FILE + '.tmp', JSON.stringify({ ...data, rev }, null, 1));
  renameSync(DATA_FILE + '.tmp', DATA_FILE);
  return rev;
}

/** read → change → write in one go (the connector's way of editing) */
export function update(fn: (d: Dataset) => Dataset | void): Dataset {
  const d = readData();
  const out = fn(d) ?? d;
  out.rev = writeData(out);
  return out;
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
