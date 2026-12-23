/*
 * MyStudy's own file (.mystudy): a document with everything on it, to be opened again in MyStudy exactly as it was: the
 * PDF, highlights, ink, comments, saved questions and the whole workspace with its pictures, recordings, groups, links
 * and drawing, the other PDFs on that workspace and (if wanted) the documents its cards lead to.
 *
 * A zip: `mystudy.json` = { format, version, main, items } and `files/<id>` = the stored files. On import everything gets
 * new ids, so a file can be opened several times and beside the original. Pure (jszip), tested in tests/studyFile.test.ts.
 */
import JSZip from 'jszip';
import type { Item, ItemKind } from '../types';
import { fileIdsOf } from './files';
import { asUrl } from './pdfWorkspace';

export const STUDY_EXT = '.mystudy';
const FORMAT = 'mystudy-document';
const VERSION = 1;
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

export async function packStudyFile(items: Item[], file: (id: string) => Promise<Uint8Array | null>): Promise<{ bytes: Uint8Array; problems: string[] }> {
  const zip = new JSZip();
  const problems: string[] = [];
  zip.file('mystudy.json', JSON.stringify({ format: FORMAT, version: VERSION, main: items[0].id, items: items.map(({ folderId: _f, pinned: _p, pinOrder: _o, expiresAt: _e, ...i }) => i) }));
  for (const id of fileIdsOf({ items })) {
    const b = await file(id).catch(() => null);
    if (b) zip.file(`files/${id}`, b, { compression: 'STORE' });
    else problems.push('a file is missing');
  }
  return { bytes: await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE', mimeType: 'application/zip' }), problems };
}

/** every id that is replaced: alone in a field, or as "file:<id>" inside a text */
function renamed<T>(v: T, ids: Map<string, string>): T {
  if (typeof v === 'string') return (ids.get(v) ?? v.replace(/file:([A-Za-z0-9_-]{4,64})/g, (m, id: string) => (ids.has(id) ? `file:${ids.get(id)}` : m))) as T;
  if (Array.isArray(v)) return v.map((x) => renamed(x, ids)) as T;
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, TEXTS.has(k) && typeof x === 'string' && ids.has(x) ? x : renamed(x, ids)])) as T;
  return v;
}
/** fields with the person's words: never an id, even when they read like one */
const TEXTS = new Set(['title', 'text', 'note', 'label', 'quote', 'q', 'color']);

export interface StudyFile {
  /** the first is the document itself */
  items: Item[];
  files: { id: string; bytes: () => Promise<Uint8Array> }[];
}
/** read a .mystudy file; everything in it has new ids. Throws with a sentence for the person when it isn't one */
export async function readStudyFile(bytes: ArrayBuffer | Uint8Array, newId: (kind: 'item' | 'file') => string, folderId: string | null, now = Date.now()): Promise<StudyFile> {
  let doc: { format?: string; version?: number; main?: string; items?: Item[] };
  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(bytes);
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
  const ids = new Map<string, string>([...items.map((i) => [i.id, newId('item')] as const), ...stored.map((id) => [id, newId('file')] as const)]);
  return {
    items: items.map((raw) => {
      const i = renamed(raw, ids);
      // a web address from a stranger's file is only ever a web address
      if (Array.isArray(i.excerpts)) i.excerpts = i.excerpts.filter((e) => /^[\w-]+$/.test(e.id)).map((e) => (e.url ? { ...e, url: asUrl(e.url) } : e));
      return { ...i, folderId: i.space ? null : folderId, updatedAt: now };
    }),
    files: stored.map((id) => ({ id: ids.get(id)!, bytes: () => zip.file(`files/${id}`)!.async('uint8array') })),
  };
}
