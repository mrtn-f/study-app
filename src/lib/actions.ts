/** dataset changes used from several places (start page, library, workshop) */
import type { Dataset, Item, ItemKind } from '../types';
import { uid } from './ids';
import { STUDY_IDS } from './studyIds';
import { uploadFile } from './api';
import { parseAnyCardText } from './importers';
import type { ParseResult } from './cardFormat';
import { moveToBin, restore } from './bin';
import { toast } from '../components/Toast';

type Update = (fn: (d: Dataset) => Dataset) => void;

export function createNote(update: Update, opts: { title?: string; folderId?: string | null; content?: string; space?: 'pages'; expiresAt?: number } = {}): string {
  const id = uid('i');
  const now = Date.now();
  const title = opts.title?.trim() || (opts.space ? 'Untitled note' : 'Untitled page');
  const item: Item = {
    id,
    kind: 'note',
    title,
    folderId: opts.folderId ?? null,
    createdAt: now,
    updatedAt: now,
    lastOpenedAt: now,
    content: opts.content ?? (opts.space && !opts.title?.trim() ? '' : `# ${title}\n\n`),
    ...(opts.space ? { space: opts.space } : {}),
    ...(opts.expiresAt ? { expiresAt: opts.expiresAt } : {}),
  };
  update((d) => ({ ...d, items: [...d.items, item] }));
  return id;
}

export function createFolder(update: Update, name: string, parentId: string | null = null, color = '#a896f5', space?: 'pages'): string {
  const id = uid('f');
  update((d) => ({ ...d, folders: [...d.folders, { id, name: name.trim() || 'New folder', parentId, color, createdAt: Date.now(), ...(space ? { space } : {}) }] }));
  return id;
}

/** MyStudy's own file: a document with everything on it (lib/studyFile.ts) */
export const isStudyFile = (name: string) => /\.mystudy$/i.test(name);

/** files that are flashcard sets rather than library files */
export const isCardFile = (name: string) => /\.(cards\.md|csv|tsv|apkg|colpkg)$/i.test(name);

const kindOf = (f: File): ItemKind => {
  if (f.type === 'application/pdf' || /\.pdf$/i.test(f.name)) return 'pdf';
  if (f.type.startsWith('image/')) return 'image';
  if (/\.(md|markdown|txt)$/i.test(f.name) || f.type === 'text/markdown' || f.type === 'text/plain') return 'note';
  return 'file';
};

/** import files into the library; returns the new item ids */
export async function importLibraryFiles(update: Update, files: File[], folderId: string | null, onProject?: (id: string) => void): Promise<string[]> {
  const ids: string[] = [];
  const now = Date.now();
  const items: Item[] = [];
  for (const f of files) {
    if (isStudyFile(f.name)) {
      const { addStudyFile, readStudyFile } = await import('./studyFile');
      const s = await readStudyFile(await f.arrayBuffer(), (k) => uid(STUDY_IDS[k]), folderId, now);
      const mimes = new Map(s.items.flatMap((i) => [[i.fileId, i.mime], ...(i.excerpts ?? []).map((e) => [e.fileId, e.mime])] as [string | undefined, string | undefined][]));
      for (const x of s.files) await uploadFile(x.id, new Blob([(await x.bytes()) as BlobPart], { type: mimes.get(x.id) }));
      let project = '', projectId = '';
      update((d) => {
        const out = addStudyFile(d, s);
        if (s.extras.project) ({ title: project, id: projectId } = out.projects!.at(-1)!);
        return out;
      });
      if (project) toast(`Imported the project “${project}”`);
      if (projectId) onProject?.(projectId);
      // a project may hold no document yet
      if (s.items[0]) ids.push(s.items[0].id);
      continue;
    }
    const kind = kindOf(f);
    const id = uid('i');
    const title = f.name.replace(/\.(md|markdown|txt)$/i, '');
    if (kind === 'note') {
      items.push({ id, kind, title, folderId, createdAt: now, updatedAt: now, content: await f.text() });
    } else {
      const fileId = uid('b');
      await uploadFile(fileId, f);
      items.push({ id, kind, title: f.name, folderId, createdAt: now, updatedAt: now, fileId, mime: f.type || undefined, size: f.size });
    }
    ids.push(id);
  }
  if (items.length) update((d) => ({ ...d, items: [...d.items, ...items] }));
  return ids;
}

/** read any supported flashcard file (Card Markdown, CSV, Anki text or .apkg) */
export async function readCardFile(f: File): Promise<ParseResult> {
  if (/\.(apkg|colpkg)$/i.test(f.name)) {
    const { parseApkg } = await import('./apkg');
    return parseApkg(await f.arrayBuffer(), f.name);
  }
  return parseAnyCardText(f.name, await f.text());
}

/** deleting moves things to the Bin (lib/bin.ts) and offers Undo */
function binWithUndo(update: Update, kind: 'item' | 'folder' | 'deck', id: string, title: string) {
  const entryId = moveToBin(update, kind, id);
  if (entryId) toast(`“${title}” moved to the Bin`, { label: 'Undo', run: () => restore(update, entryId) });
}
export const deleteItem = (update: Update, id: string, title = 'Page') => binWithUndo(update, 'item', id, title);
export const deleteFolder = (update: Update, id: string, title = 'Folder') => binWithUndo(update, 'folder', id, title);
export const deleteDeck = (update: Update, id: string, title = 'Set') => binWithUndo(update, 'deck', id, title);

export const timeAgo = (t?: number) => {
  if (!t) return '';
  const s = (Date.now() - t) / 1000;
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  const days = Math.round(s / 86400);
  if (days === 1) return 'yesterday';
  if (days < 7) return `${days} days ago`;
  return new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
};
