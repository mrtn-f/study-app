/** dataset changes used from several places (start page, library, workshop) */
import type { Dataset, Item, ItemKind } from '../types';
import { uid } from './ids';
import { uploadFile } from './api';
import { parseAnyCardText } from './importers';
import type { ParseResult } from './cardFormat';

type Update = (fn: (d: Dataset) => Dataset) => void;

export function createNote(update: Update, opts: { title?: string; folderId?: string | null; content?: string } = {}): string {
  const id = uid('i');
  const now = Date.now();
  const title = opts.title?.trim() || 'Untitled page';
  const item: Item = {
    id,
    kind: 'note',
    title,
    folderId: opts.folderId ?? null,
    createdAt: now,
    updatedAt: now,
    lastOpenedAt: now,
    content: opts.content ?? `# ${title}\n\n`,
  };
  update((d) => ({ ...d, items: [...d.items, item] }));
  return id;
}

export function createFolder(update: Update, name: string, parentId: string | null = null, color = '#a896f5'): string {
  const id = uid('f');
  update((d) => ({ ...d, folders: [...d.folders, { id, name: name.trim() || 'New folder', parentId, color, createdAt: Date.now() }] }));
  return id;
}

/** files that are flashcard sets rather than library files */
export const isCardFile = (name: string) => /\.(cards\.md|csv|tsv|apkg|colpkg)$/i.test(name);

const kindOf = (f: File): ItemKind => {
  if (f.type === 'application/pdf' || /\.pdf$/i.test(f.name)) return 'pdf';
  if (f.type.startsWith('image/')) return 'image';
  if (/\.(md|markdown|txt)$/i.test(f.name) || f.type === 'text/markdown' || f.type === 'text/plain') return 'note';
  return 'file';
};

/** import files into the library; returns the new item ids */
export async function importLibraryFiles(update: Update, files: File[], folderId: string | null): Promise<string[]> {
  const ids: string[] = [];
  const now = Date.now();
  const items: Item[] = [];
  for (const f of files) {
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
  update((d) => ({ ...d, items: [...d.items, ...items] }));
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

export function deleteItem(update: Update, id: string) {
  update((d) => ({
    ...d,
    items: d.items.filter((i) => i.id !== id),
    decks: d.decks.map((k) => (k.sourceItemId === id ? { ...k, sourceItemId: undefined } : k)),
  }));
}

export function deleteFolder(update: Update, id: string) {
  update((d) => {
    const parent = d.folders.find((f) => f.id === id)?.parentId ?? null;
    return {
      ...d,
      folders: d.folders.filter((f) => f.id !== id).map((f) => (f.parentId === id ? { ...f, parentId: parent } : f)),
      items: d.items.map((i) => (i.folderId === id ? { ...i, folderId: parent } : i)),
      decks: d.decks.map((k) => (k.folderId === id ? { ...k, folderId: parent } : k)),
    };
  });
}

export function deleteDeck(update: Update, id: string) {
  update((d) => ({
    ...d,
    decks: d.decks.filter((k) => k.id !== id),
    cards: d.cards.filter((c) => c.deckId !== id),
    reviews: d.reviews.filter((r) => r.deckId !== id),
    quizzes: d.quizzes.filter((q) => q.deckId !== id),
  }));
}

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
