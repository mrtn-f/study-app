/*
 * Reading and writing study-data.json (atomic rename, `rev` bumped on every save) and the files/ folder.
 * Used by the local API (server/api.ts) and the Claude connector (mcp/server.ts).
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { emptyDataset, type Dataset } from '../src/types';
import { fileIdsOf } from '../src/lib/files';
import { DATA_FILE, FILES_DIR, THUMBS_DIR } from './paths';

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
  gcFiles(data);
  return rev;
}

let lastGc = 0;
/** removes binaries no item (or Bin entry) uses any more — at most hourly, only files older than a day (a fresh
 *  upload may not be in the dataset yet) */
export function gcFiles(data: Dataset, now = Date.now()) {
  if (now - lastGc < 3_600_000 || !existsSync(FILES_DIR)) return;
  lastGc = now;
  const used = fileIdsOf(data); // notebook pages' PDFs and images count too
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
