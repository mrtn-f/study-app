/*
 * The Bin: deleting a page, file, folder, set or quiz moves it here with everything that belongs to it. Entries are
 * restored as they were (into their old folder when it still exists) or removed for good after BIN_DAYS days
 * (purgeBin runs whenever the dataset is loaded) or when the Bin is emptied.
 * Binary files (PDFs, images) of purged items are cleaned up by the server (gcFiles in server/store.ts).
 */
import type { BinEntry, Dataset } from '../types';
import { DAY, uid } from './ids';

export const BIN_DAYS = 14;
type Update = (fn: (d: Dataset) => Dataset) => void;

export const purgeBin = (bin: BinEntry[], now = Date.now()) => bin.filter((e) => now - e.deletedAt < BIN_DAYS * DAY);

/** days until an entry is gone for good */
export const daysLeft = (e: BinEntry, now = Date.now()) => Math.max(0, Math.ceil((e.deletedAt + BIN_DAYS * DAY - now) / DAY));

function subtree(d: Dataset, folderId: string): Set<string> {
  const ids = new Set([folderId]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const f of d.folders) if (f.parentId && ids.has(f.parentId) && !ids.has(f.id)) (ids.add(f.id), (grew = true));
  }
  return ids;
}

/** pure: move one thing to the Bin; returns the new dataset and the entry id */
export function binOf(d: Dataset, kind: BinEntry['kind'], id: string, now = Date.now()): { data: Dataset; entryId: string } {
  const entryId = uid('bin');
  let entry: BinEntry;
  let rest: Dataset;
  if (kind === 'item') {
    const item = d.items.find((i) => i.id === id);
    if (!item) return { data: d, entryId: '' };
    entry = { id: entryId, kind, title: item.title, deletedAt: now, folders: [], items: [item], decks: [], cards: [] };
    rest = { ...d, items: d.items.filter((i) => i.id !== id) };
  } else if (kind === 'deck') {
    const deck = d.decks.find((k) => k.id === id);
    if (!deck) return { data: d, entryId: '' };
    entry = { id: entryId, kind, title: deck.title, deletedAt: now, folders: [], items: [], decks: [deck], cards: d.cards.filter((c) => c.deckId === id) };
    rest = { ...d, decks: d.decks.filter((k) => k.id !== id), cards: d.cards.filter((c) => c.deckId !== id) };
  } else if (kind === 'quiz') {
    const quiz = d.quizSets.find((z) => z.id === id);
    if (!quiz) return { data: d, entryId: '' };
    entry = { id: entryId, kind, title: quiz.title, deletedAt: now, folders: [], items: [], decks: [], cards: [], quizSets: [quiz], quizzes: d.quizzes.filter((q) => q.quizId === id) };
    rest = { ...d, quizSets: d.quizSets.filter((z) => z.id !== id), quizzes: d.quizzes.filter((q) => q.quizId !== id) };
  } else {
    const folder = d.folders.find((f) => f.id === id);
    if (!folder) return { data: d, entryId: '' };
    const ids = subtree(d, id);
    const decks = d.decks.filter((k) => k.folderId && ids.has(k.folderId));
    const deckIds = new Set(decks.map((k) => k.id));
    entry = {
      id: entryId,
      kind,
      title: folder.name,
      deletedAt: now,
      folders: d.folders.filter((f) => ids.has(f.id)),
      items: d.items.filter((i) => i.folderId && ids.has(i.folderId)),
      decks,
      cards: d.cards.filter((c) => deckIds.has(c.deckId)),
    };
    rest = {
      ...d,
      folders: d.folders.filter((f) => !ids.has(f.id)),
      items: d.items.filter((i) => !(i.folderId && ids.has(i.folderId))),
      decks: d.decks.filter((k) => !deckIds.has(k.id)),
      cards: d.cards.filter((c) => !deckIds.has(c.deckId)),
    };
  }
  const gone = new Set(entry.items.map((i) => i.id));
  rest = { ...rest, decks: rest.decks.map((k) => (k.sourceItemId && gone.has(k.sourceItemId) ? { ...k, sourceItemId: undefined } : k)) };
  return { data: { ...rest, bin: [entry, ...(d.bin ?? [])] }, entryId };
}

/** pure: put an entry back. Its top folder / item / set goes into its old folder, or the top level if that is gone */
export function restoreOf(d: Dataset, entryId: string): Dataset {
  const e = d.bin.find((x) => x.id === entryId);
  if (!e) return d;
  const folderIds = new Set([...d.folders.map((f) => f.id), ...e.folders.map((f) => f.id)]);
  const fix = <T extends { folderId: string | null }>(x: T) => (x.folderId && !folderIds.has(x.folderId) ? { ...x, folderId: null } : x);
  return {
    ...d,
    folders: [...d.folders, ...e.folders.map((f) => (f.parentId && !folderIds.has(f.parentId) ? { ...f, parentId: null } : f))],
    items: [...d.items, ...e.items.map(fix)],
    decks: [...d.decks, ...e.decks.map(fix)],
    cards: [...d.cards, ...e.cards],
    ...(e.quizSets && { quizSets: [...d.quizSets, ...e.quizSets.map(fix)], quizzes: [...d.quizzes, ...(e.quizzes ?? [])] }),
    bin: d.bin.filter((x) => x.id !== entryId),
  };
}

export const moveToBin = (update: Update, kind: BinEntry['kind'], id: string) => {
  let entryId = '';
  update((d) => {
    const r = binOf(d, kind, id);
    entryId = r.entryId;
    return r.data;
  });
  return entryId;
};
export const restore = (update: Update, entryId: string) => update((d) => restoreOf(d, entryId));
export const deleteForever = (update: Update, entryId: string) => update((d) => ({ ...d, bin: d.bin.filter((x) => x.id !== entryId) }));
export const emptyBin = (update: Update) => update((d) => ({ ...d, bin: [] }));
