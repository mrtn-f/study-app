/*
 * Where a device keeps its files (Settings → Sync → Storage on this device). Pure: used by both sync engines
 * (server/sync.ts on the Mac, src/native/sync.ts on the iPad / iPhone) and tested in tests/storage.test.ts.
 *
 *   local   everything on this device as well (default)
 *   recent  what was opened or changed in the last 30 days on this device, the rest only in the cloud
 *   cloud   everything in the cloud; a file opened here stays for a day, then goes again
 *
 * Only the files (PDFs, images, notebook pages, other imports) follow the mode. The dataset itself — every folder,
 * note, card, quiz and setting, i.e. everything a list, a search or the file explorer shows — is always on every
 * device and always synced, and so are the small preview pictures (thumbnails, `th_<fileId>`). Pictures inside notes
 * are part of the note's text, so they stay local too.
 *
 * For the two local modes, `download` says when the files arrive:
 *   complete  all of them in the background as soon as they are in the cloud ("Download everything now" too)
 *   dynamic   each one the first time it is opened
 * A file leaves this device only once the cloud has it (`uploaded`), so nothing is ever lost by switching.
 */
import { fileIdsOf } from './files';

export type StorageMode = 'local' | 'recent' | 'cloud';
export type DownloadMode = 'complete' | 'dynamic';
export const STORAGE_MODES: StorageMode[] = ['local', 'recent', 'cloud'];
export const RECENT_DAYS = 30;
const DAY = 86_400_000;
/** cloud mode: how long a file that was opened here stays */
export const CLOUD_CACHE = DAY;
/** never take away a file that was used this recently (it may still be open) */
const IN_USE = 15 * 60_000;

export const storageMode = (m: unknown): StorageMode => (m === 'recent' || m === 'cloud' ? m : 'local');
export const downloadMode = (m: unknown): DownloadMode => (m === 'dynamic' ? 'dynamic' : 'complete');

export const THUMB_PREFIX = 'th_';
export const thumbId = (fileId: string) => THUMB_PREFIX + fileId;
/** file ids are ≤ 64 characters (the backend's rule), so very long ones get no synced thumbnail */
export const canThumb = (fileId: string) => /^[A-Za-z0-9_-]{1,61}$/.test(fileId) && !fileId.startsWith(THUMB_PREFIX);

type ItemLike = {
  kind?: string;
  fileId?: string;
  content?: string;
  floats?: { src: string }[];
  sheets?: { bg?: { fileId?: string }; images?: { fileId?: string }[] }[];
  updatedAt?: number;
  lastOpenedAt?: number;
  createdAt?: number;
};
type CardText = { front?: string; back?: string; explanation?: string; options?: { text?: string }[] };
type DocLike = { items?: ItemLike[]; cards?: CardText[]; bin?: { items?: ItemLike[]; cards?: CardText[] }[]; settings?: { notebook?: { papers?: { fileId?: string }[] } } };

export interface FileUse {
  /** last time the document that holds it was opened or changed (synced, so every device knows) */
  at: number;
  /** always kept on the device: pictures in notes and flashcards, custom notebook papers */
  keep: boolean;
}

/** every file the dataset uses, with when it was last used and whether it must stay local */
export function fileUses(d: DocLike): Map<string, FileUse> {
  const out = new Map<string, FileUse>();
  const put = (id: string, at: number, keep: boolean) => {
    const cur = out.get(id);
    out.set(id, { at: Math.max(cur?.at ?? 0, at), keep: (cur?.keep ?? false) || keep });
  };
  for (const id of fileIdsOf({ settings: d.settings })) put(id, 0, true);
  // pictures in flashcards (reviews must work offline)
  for (const id of fileIdsOf({ cards: [...(d.cards ?? []), ...(d.bin ?? []).flatMap((e) => e.cards ?? [])] })) put(id, 0, true);
  for (const i of [...(d.items ?? []), ...(d.bin ?? []).flatMap((e) => e.items ?? [])]) {
    const at = Math.max(i.lastOpenedAt ?? 0, i.updatedAt ?? 0, i.createdAt ?? 0);
    if (i.fileId) put(i.fileId, at, false);
    for (const s of i.sheets ?? []) {
      if (s.bg?.fileId) put(s.bg.fileId, at, false);
      for (const m of s.images ?? []) if (m.fileId) put(m.fileId, at, false);
    }
    for (const t of [i.content ?? '', ...(i.floats ?? []).map((f) => f.src)]) for (const m of t.matchAll(/file:([A-Za-z0-9_-]{4,64})/g)) put(m[1], at, true);
  }
  return out;
}

/** should this file be on this device right now? `localAt` = last time it was opened on this device */
export function wantLocal(mode: StorageMode, use: FileUse | undefined, localAt = 0, now = Date.now()): boolean {
  if (mode === 'local' || !use || use.keep) return true;
  const last = Math.max(use.at, localAt);
  if (mode === 'recent') return now - last < RECENT_DAYS * DAY;
  return now - localAt < CLOUD_CACHE;
}

export interface Plan {
  /** fetch these in the background */
  download: string[];
  /** remove these from this device (the cloud has them) */
  evict: string[];
}

/**
 * What one sync round should do with the files: `have` = on this device, `uploaded` = known to be in the cloud,
 * `used` = fileId → last time it was opened here. Pictures in notes are always fetched (the note shows them),
 * the rest only with `complete`.
 */
export function planFiles(
  d: DocLike,
  o: { mode: StorageMode; download: DownloadMode; have: (id: string) => boolean; uploaded: Set<string>; used?: Record<string, number>; now?: number },
): Plan {
  const now = o.now ?? Date.now();
  const used = o.used ?? {};
  const download: string[] = [];
  const evict: string[] = [];
  for (const [id, use] of fileUses(d)) {
    const want = wantLocal(o.mode, use, used[id] ?? 0, now);
    const here = o.have(id);
    if (want && !here && (use.keep || (o.mode !== 'cloud' && o.download === 'complete'))) download.push(id);
    if (!want && here && o.uploaded.has(id) && now - (used[id] ?? 0) > IN_USE) evict.push(id);
  }
  return { download, evict };
}

/** files the dataset uses that could have a synced thumbnail (PDFs and pictures shown as documents) */
export function thumbFiles(d: DocLike): string[] {
  const out = new Set<string>();
  for (const i of [...(d.items ?? []), ...(d.bin ?? []).flatMap((e) => e.items ?? [])])
    if ((i.kind === 'pdf' || i.kind === 'image') && i.fileId && canThumb(i.fileId)) out.add(i.fileId);
  return [...out];
}

/** "Storage on this device" summary: how many files are here / only in the cloud */
export function storageCounts(d: DocLike, have: (id: string) => boolean): { total: number; local: number; cloudOnly: number } {
  let total = 0;
  let local = 0;
  for (const id of fileUses(d).keys()) {
    total++;
    if (have(id)) local++;
  }
  return { total, local, cloudOnly: total - local };
}

/** cross-device sync: the flag lives in the synced dataset, set by the Mac that owns the backend */
export interface SharedSync {
  crossDevice?: boolean;
  /** when it was last switched, and by which device's name */
  changedAt?: number;
  by?: string;
}
export const crossDeviceOn = (d: { syncShared?: SharedSync } | null | undefined) => !!d?.syncShared?.crossDevice;
