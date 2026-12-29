/*
 * MyStudy's own file (.mystudy): a document with everything on it, to be opened again in MyStudy exactly as it was: the
 * PDF, highlights, ink, comments, saved questions and the whole workspace with its pictures, recordings, groups, links
 * and drawing, the other PDFs on that workspace and (if wanted) the documents its cards lead to.
 *
 * It can also be a bundle: several documents (and Library folders) together with the card sets and quizzes made from them,
 * still linked to each other after importing. Sets start fresh (no review dates), in the superset path they had.
 *
 * A zip: `mystudy.json` = { format, version, main, items } (version 2 adds folders, decks, cards, quizSets) and `files/<id>` = the stored files. On import everything gets
 * new ids, so a file can be opened several times and beside the original. Pure (jszip, loaded when first needed), tested in tests/studyFile.test.ts.
 */
import type JSZip from 'jszip';
import type { Card, CardSource, Dataset, Deck, Folder, Item, ItemKind, QuizSet } from '../types';
import { fileIdsOf } from './files';
import { validHide } from './hideParts';
import { asUrl } from './pdfWorkspace';
import { ensureGroupPath, groupPath } from './supersets';

export const STUDY_EXT = '.mystudy';
const FORMAT = 'mystudy-document';
const VERSION = 2;
const KINDS: ItemKind[] = ['note', 'pdf', 'image', 'file', 'notebook'];

/** the document, the PDFs beside it and the documents its cards lead to */
export function itemsWith(main: Item, all: Item[], linked = true): Item[] {
  const ids = new Set([main.id, ...(main.wsDocs ?? [])]);
  for (const e of main.excerpts ?? []) {
    if (e.doc) ids.add(e.doc);
    if (linked && e.itemId) ids.add(e.itemId);
  }
  for (const l of main.wsLinks ?? []) for (const n of [l.a, l.b]) if (!('card' in n) && n.doc) ids.add(n.doc);
  return [main, ...all.filter((i) => i.id !== main.id && ids.has(i.id))];
}

/** the card sets and quizzes that lead to one of these documents (the set itself, or any of its cards / questions) */
export function connectedTo(d: Dataset, itemIds: Iterable<string>): { decks: Deck[]; quizzes: QuizSet[] } {
  const ids = new Set(itemIds);
  const viaCard = new Set(d.cards.filter((c) => c.source?.itemId && ids.has(c.source.itemId)).map((c) => c.deckId));
  return {
    decks: d.decks.filter((k) => (k.sourceItemId && ids.has(k.sourceItemId)) || viaCard.has(k.id)),
    quizzes: d.quizSets.filter((z) => z.sourceItemIds.some((id) => ids.has(id)) || z.questions.some((q) => q.source?.itemId && ids.has(q.source.itemId))),
  };
}

/** what travels beside the documents */
export interface StudyExtras {
  folders: Folder[];
  decks: (Omit<Deck, 'groupId'> & { superset?: string[] })[];
  cards: Card[];
  quizSets: QuizSet[];
}

/** the chosen sets and quizzes ready to be packed with these documents: links to anything left behind keep only their name */
export function extrasFor(d: Dataset, items: Item[], pick: { deckIds?: string[]; quizIds?: string[]; folderIds?: string[] }): StudyExtras {
  const ids = new Set(items.map((i) => i.id));
  const folders = new Set(pick.folderIds ?? []);
  const src = (s?: CardSource): CardSource | undefined => (!s?.itemId || ids.has(s.itemId) ? s : { ...s, itemId: undefined, title: s.title ?? d.items.find((i) => i.id === s.itemId)?.title });
  const deckIds = new Set(pick.deckIds ?? []);
  const quizIds = new Set(pick.quizIds ?? []);
  return {
    folders: d.folders.filter((f) => folders.has(f.id)).map((f) => ({ ...f, parentId: f.parentId && folders.has(f.parentId) ? f.parentId : null })),
    decks: d.decks
      .filter((k) => deckIds.has(k.id))
      .map(({ groupId, studyToday: _t, ...k }) => ({
        ...k,
        folderId: k.folderId && folders.has(k.folderId) ? k.folderId : null,
        sourceItemId: k.sourceItemId && ids.has(k.sourceItemId) ? k.sourceItemId : undefined,
        superset: groupPath(d, groupId).map((g) => g.title),
      })),
    cards: d.cards.filter((c) => deckIds.has(c.deckId)).map(({ seenAt: _s, ...c }) => ({ ...c, source: src(c.source), srs: { due: 0, interval: 0, ease: 2.5, reps: 0, lapses: 0 } })),
    quizSets: d.quizSets
      .filter((z) => quizIds.has(z.id))
      .map((z) => ({ ...z, folderId: z.folderId && folders.has(z.folderId) ? z.folderId : null, sourceItemIds: z.sourceItemIds.filter((x) => ids.has(x)), questions: z.questions.map((q) => ({ ...q, source: src(q.source) })) })),
  };
}

export async function packStudyFile(items: Item[], file: (id: string) => Promise<Uint8Array | null>, extras?: StudyExtras): Promise<{ bytes: Uint8Array; problems: string[] }> {
  const Zip = (await import('jszip')).default; // on demand: not part of the app's start
  const zip = new Zip();
  const problems: string[] = [];
  const inside = new Set(extras?.folders.map((f) => f.id));
  const more = extras && (extras.folders.length || extras.decks.length || extras.quizSets.length) ? extras : undefined;
  zip.file(
    'mystudy.json',
    JSON.stringify({
      format: FORMAT,
      // a document alone stays readable for older versions of the app
      version: more ? VERSION : 1,
      main: items[0].id,
      items: items.map(({ folderId, pinned: _p, pinOrder: _o, expiresAt: _e, reviewDue: _r, uniTasks: _u, ...i }) => (folderId && inside.has(folderId) ? { ...i, folderId } : i)),
      ...more,
    }),
  );
  // quiz questions are written like cards, so their pictures and sounds are found the same way
  for (const id of fileIdsOf({ items, cards: [...(more?.cards ?? []), ...(more?.quizSets ?? []).flatMap((z) => z.questions)] })) {
    const b = await file(id).catch(() => null);
    if (b) zip.file(`files/${id}`, b, { compression: 'STORE' });
    else problems.push('a file is missing');
  }
  return { bytes: await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE', mimeType: 'application/zip' }), problems };
}

/** every id that is replaced: alone in a field, or as "file:<id>" / "[[id:<id>" inside a text */
function renamed<T>(v: T, ids: Map<string, string>): T {
  if (typeof v === 'string') return (ids.get(v) ?? v.replace(/file:([A-Za-z0-9_-]{4,64})/g, (m, id: string) => (ids.has(id) ? `file:${ids.get(id)}` : m)).replace(/\[\[id:([\w-]+)/g, (m, id: string) => (ids.has(id) ? `[[id:${ids.get(id)}` : m))) as T;
  if (Array.isArray(v)) return v.map((x) => renamed(x, ids)) as T;
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, TEXTS.has(k) && typeof x === 'string' && ids.has(x) ? x : renamed(x, ids)])) as T;
  return v;
}
/** fields with the person's words: never an id, even when they read like one */
const TEXTS = new Set(['title', 'text', 'note', 'label', 'quote', 'q', 'color', 'name', 'front', 'back', 'explanation', 'hint', 'description']);

export interface StudyFile {
  /** the first is the document itself */
  items: Item[];
  files: { id: string; bytes: () => Promise<Uint8Array> }[];
  extras: StudyExtras;
}
const CARD_TYPES = ['basic', 'mc', 'gap', 'tf'];
/** a list from the file with only the entries that have these text fields */
const listOf = <T extends { id: string }>(v: unknown, ...texts: string[]): T[] =>
  Array.isArray(v) ? v.filter((x) => x && typeof x === 'object' && ['id', ...texts].every((k) => typeof x[k] === 'string')) : [];

/** read a .mystudy file; everything in it has new ids. Throws with a sentence for the person when it isn't one */
export async function readStudyFile(bytes: ArrayBuffer | Uint8Array, newId: (kind: 'item' | 'file' | 'folder' | 'deck' | 'card' | 'quiz') => string, folderId: string | null, now = Date.now()): Promise<StudyFile> {
  let doc: { format?: string; version?: number; main?: string; items?: Item[] } & { [K in keyof StudyExtras]?: unknown };
  let zip: JSZip;
  try {
    zip = await (await import('jszip')).default.loadAsync(bytes);
    doc = JSON.parse(await zip.file('mystudy.json')!.async('string'));
  } catch {
    throw new Error('this isn’t a MyStudy file, or it is damaged');
  }
  if (doc.format !== FORMAT || !Array.isArray(doc.items)) throw new Error('this isn’t a MyStudy file');
  if ((doc.version ?? 1) > VERSION) throw new Error('it was made with a newer version of MyStudy');
  const items = doc.items.filter((i) => i && typeof i.id === 'string' && typeof i.title === 'string' && KINDS.includes(i.kind));
  items.sort((a, b) => Number(b.id === doc.main) - Number(a.id === doc.main));
  if (!items.length || items[0].id !== doc.main) throw new Error('the document in it is missing');
  const stored = Object.keys(zip.files).filter((n) => /^files\/[A-Za-z0-9_-]{4,64}$/.test(n)).map((n) => n.slice(6));
  const folders = listOf<Folder>(doc.folders, 'name');
  const decks = listOf<StudyExtras['decks'][number]>(doc.decks, 'title');
  const inDecks = new Set(decks.map((k) => k.id));
  // picture data that isn't well-formed would break the review
  const checked = ({ hide, ...c }: Card): Card => (validHide(hide) ? { ...c, hide } : c);
  const cards = listOf<Card>(doc.cards, 'front', 'deckId').filter((c) => CARD_TYPES.includes(c.type) && inDecks.has(c.deckId)).map(checked);
  const quizSets = listOf<QuizSet>(doc.quizSets, 'title').filter((z) => Array.isArray(z.sourceItemIds) && Array.isArray(z.questions));
  const questions = quizSets.flatMap((z) => listOf<Card>(z.questions, 'front').filter((q) => CARD_TYPES.includes(q.type)));
  const ids = new Map<string, string>([
    ...items.map((i) => [i.id, newId('item')] as const),
    ...stored.map((id) => [id, newId('file')] as const),
    ...folders.map((f) => [f.id, newId('folder')] as const),
    ...decks.map((k) => [k.id, newId('deck')] as const),
    ...[...cards, ...questions].map((c) => [c.id, newId('card')] as const),
    ...quizSets.map((z) => [z.id, newId('quiz')] as const),
  ]);
  const place = (id: string | null | undefined) => (folders.some((f) => f.id === id) ? ids.get(id!)! : folderId);
  const fresh = { createdAt: now, updatedAt: now };
  return {
    extras: {
      folders: folders.map((f) => ({ ...renamed(f, ids), parentId: place(f.parentId), space: undefined, createdAt: now })),
      decks: decks.map((k) => ({ ...renamed(k, ids), ...fresh, folderId: place(k.folderId), superset: Array.isArray(k.superset) ? k.superset.filter((s) => typeof s === 'string') : [] })),
      cards: cards.map((c) => ({ ...renamed(c, ids), createdAt: now, srs: { due: 0, interval: 0, ease: 2.5, reps: 0, lapses: 0 } })),
      quizSets: quizSets.map((z) => ({ ...renamed({ ...z, questions: z.questions.filter((q) => questions.includes(q as Card)) }, ids), ...fresh, folderId: place(z.folderId) })),
    },
    items: items.map((raw) => {
      const i = renamed(raw, ids);
      // a web address from a stranger's file is only ever a web address
      if (Array.isArray(i.excerpts)) i.excerpts = i.excerpts.filter((e) => /^[\w-]+$/.test(e.id)).map((e) => (e.url ? { ...e, url: asUrl(e.url) } : e));
      return { ...i, folderId: i.space ? null : place(raw.folderId), updatedAt: now };
    }),
    files: stored.map((id) => ({ id: ids.get(id)!, bytes: () => zip.file(`files/${id}`)!.async('uint8array') })),
  };
}

/** put an opened .mystudy file into the dataset (its stored files are saved before) */
export function addStudyFile(d: Dataset, s: StudyFile): Dataset {
  let out: Dataset = { ...d, items: [...d.items, ...s.items], folders: [...d.folders, ...s.extras.folders], cards: [...d.cards, ...s.extras.cards], quizSets: [...d.quizSets, ...s.extras.quizSets] };
  for (const { superset, ...k } of s.extras.decks) {
    // one title per level; a "/" inside a title would split it
    const g = ensureGroupPath(out, (superset ?? []).map((t) => t.replace(/[/›>]/g, '-')).join(' / '));
    out = { ...g.d, decks: [...g.d.decks, { ...k, groupId: g.id }] };
  }
  return out;
}
