/*
 * Notes in bulk and notes as files — pure helpers (no DOM, no React), shared by the app and the my-study connector.
 *
 * - Several notes at once (multi-select on the Notes screen, a collection view and the Notes sidebar): `moveNotes`,
 *   `binNotes` (one Bin entry per note, so each can be restored on its own; Undo restores them all).
 * - Export: `noteMarkdown` / `notePlainText` turn one note into a file's text; `exportFiles` builds the files for
 *   one or many notes (one file per note, in folders named after their collections, or everything in one file).
 *   Pictures are `file:<id>` sources inside the app; `exportFiles` lists them so the caller can put them next to the
 *   Markdown (zip) or inline them (one file) — or leave them out.
 * - Import: `parseNoteFile` reads a Markdown / text file (front matter title, first "# heading" or the file name).
 */
import { commentsMarkdown, commentsText } from './comments';
import type { Dataset, Folder, Item } from '../types';
import { binOf } from './bin';
import { uid } from './ids';
import { embedsAsLinks } from './embed';
import { videosAsLinks } from './video';
import { linksByTitle } from './links';

// kept free of lib/notes.ts (it pulls in the file API and the Markdown renderer), so the connector can use this file
/** = lib/notes.ts COLLECTION_COLORS */
const COLLECTION_COLORS = ['#a896f5', '#f5a3c7', '#7fd1a8', '#8fb8ff', '#ffc38a', '#f28b82', '#9be0e8', '#d8c27a'];
/** = lib/notes.ts splitTitleLine(…).body: the text without a first "# Title" line that repeats a typed title */
function bodyOf(n: Item): string {
  const content = n.content ?? '';
  const m = /^\s*#\s+(.+)\n/.exec(content);
  return m && !n.autoTitle && m[1].trim().toLowerCase() === n.title.trim().toLowerCase() ? content.slice(m[0].length).replace(/^\n+/, '') : content;
}

/* ------------------------------------------------------------------------------------------------ several notes */

/** pure: put notes into a collection (null = no collection) */
export function moveNotes(d: Dataset, ids: string[], collectionId: string | null, now = Date.now()): Dataset {
  const set = new Set(ids);
  return { ...d, items: d.items.map((i) => (set.has(i.id) && i.folderId !== collectionId ? { ...i, folderId: collectionId, updatedAt: now } : i)) };
}

/** pure: pin or unpin notes */
export function pinNotes(d: Dataset, ids: string[], pinned: boolean): Dataset {
  const set = new Set(ids);
  return { ...d, items: d.items.map((i) => (set.has(i.id) ? { ...i, pinned: pinned || undefined } : i)) };
}

/** pure: move notes to the Bin, one entry each; returns the entry ids (for Undo) */
export function binNotes(d0: Dataset, ids: string[], now = Date.now()): { data: Dataset; entryIds: string[] } {
  let data = d0;
  const entryIds: string[] = [];
  for (const id of ids) {
    if (!data.items.some((i) => i.id === id)) continue;
    const r = binOf(data, 'item', id, now);
    data = r.data;
    if (r.entryId) entryIds.push(r.entryId);
  }
  return { data, entryIds };
}

/* ------------------------------------------------------------------------------------------------ export */

export type ExportFormat = 'md' | 'txt' | 'pdf';
export interface ExportOptions {
  format: ExportFormat;
  /** put the note's title on top (as "# Title" in Markdown) */
  title: boolean;
  /** Markdown: keep pictures (else they are left out) */
  images: boolean;
  /** several notes: one file each (zipped) or all in one file */
  together: boolean;
  /** add the comments (open and done, with times) at the end of each note */
  comments?: boolean;
  /** Markdown with pictures: in an images folder beside the file (.zip) instead of inside it */
  picsFolder?: boolean;
  /** PDF: paper, orientation and text size */
  paper?: 'A4' | 'A5' | 'Letter';
  landscape?: boolean;
  textSize?: 'small' | 'normal' | 'large';
  /** PDF: galleries as on the page, or every picture whole, one below the other with its words below it */
  galleries?: 'grid' | 'whole';
}
export const EXPORT_DEFAULTS: ExportOptions = { format: 'md', title: true, images: true, together: false, comments: false };

export const safeName = (t: string, fallback = 'Note') => (t.replace(/[\\/:*?"<>|#\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim() || fallback).slice(0, 80);

/** does a note have a gallery with pictures? */
export const hasGallery = (n: Item): boolean => /^:::[ \t]*gallery\b[^\n]*\n!\[/m.test(n.content ?? '');

const IMG_RE = /!\[([^\]]*)\]\(([^)\s]+)\)\n?/g;

/** the note as Markdown: the title as "# Title" (when wanted and not already the first line), then the text */
export function noteMarkdown(n: Item, o: Pick<ExportOptions, 'title' | 'images'> = { title: true, images: true }): string {
  let body = bodyOf(n);
  body = videosAsLinks(body);
  if (!o.images) body = body.replace(IMG_RE, '');
  body = body.replace(/^\n+/, '').replace(/\s+$/, '');
  // a title that was never typed is the first line of the text already
  if (!o.title || n.autoTitle) return `${body}\n`;
  return `# ${n.title}\n\n${body}\n`.replace(/\n{3,}$/, '\n');
}

/** the note as plain text: no Markdown marks, no pictures */
export function notePlainText(n: Item, o: Pick<ExportOptions, 'title'> = { title: true }): string {
  const body = embedsAsLinks(videosAsLinks(bodyOf(n)))
    .replace(IMG_RE, '')
    .replace(/&nbsp;/g, '')
    .replace(/^(\s*)[-*+]\s+\[([ xX])\]\s+/gm, (_m, s: string, x: string) => `${s}${x.trim() ? '☑' : '☐'} `)
    .replace(/^(\s*)[-*+]\s+/gm, '$1• ')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^>\s?/gm, '')
    .replace(/==(?:\{\w+\})?([\s\S]*?)==/g, '$1')
    .replace(/\*\*([^*]+)\*\*|__([^_]+)__/g, '$1$2')
    .replace(/(^|[^*])\*([^*\n]+)\*/g, '$1$2')
    .replace(/~~([^~]+)~~/g, '$1')
    .replace(/<\/?u>/g, '')
    .replace(/\[\[([^\]|#]*)(?:#[^\]|]*)?(?:\|([^\]]+))?\]\]/g, (_m, t: string, a?: string) => a ?? t)
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '$1 ($2)')
    .replace(/^```.*$/gm, '')
    .replace(/^---$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return o.title && !n.autoTitle ? `${n.title}\n\n${body}\n` : `${body}\n`;
}

/** the `file:<id>` pictures a note's text uses */
export const imageIdsOf = (md: string): string[] => [...new Set([...md.matchAll(/\]\(file:([A-Za-z0-9_-]{4,64})\)/g)].map((m) => m[1]))];

export interface ExportFile {
  /** path inside the zip / the download's file name */
  path: string;
  text: string;
}

/** the folder path of a note's collection, e.g. "Uni/Algorithms" ('' = none) */
export function collectionPath(folders: Folder[], id: string | null | undefined): string {
  const parts: string[] = [];
  let cur = id ? folders.find((f) => f.id === id) : undefined;
  for (let guard = 0; cur && guard < 30; guard++) {
    parts.unshift(safeName(cur.name, 'Collection'));
    cur = cur.parentId ? folders.find((f) => f.id === cur!.parentId) : undefined;
  }
  return parts.join('/');
}

/**
 * The files for an export (Markdown or text; PDF is printed instead). One note → one file. Several notes → one file
 * each inside their collection's folder (`together` = false), or one file with every note, split by a line.
 * Picture links stay `file:<id>`; the caller rewrites them (`relinkImages`).
 */
export function exportFiles(picked: Item[], folders: Folder[], o: ExportOptions, all: Item[] = picked): ExportFile[] {
  // links to pages carry ids inside the app, titles outside
  const notes = picked.map((n) => (n.content?.includes('[[id:') ? { ...n, content: linksByTitle(n.content, all) } : n));
  const ext = o.format === 'txt' ? 'txt' : 'md';
  const one = (n: Item) =>
    o.format === 'txt'
      ? notePlainText(n, o) + (o.comments ? commentsText(n) : '')
      : noteMarkdown(n, { title: o.title || notes.length > 1, images: o.images }) + (o.comments ? commentsMarkdown(n) : '');
  if (notes.length === 1) return [{ path: `${safeName(notes[0].title)}.${ext}`, text: one(notes[0]) }];
  if (o.together) {
    const sep = o.format === 'txt' ? '\n\n————————————\n\n' : '\n---\n\n';
    return [{ path: `Notes (${notes.length}).${ext}`, text: notes.map(one).join(sep) }];
  }
  const used = new Set<string>();
  return notes.map((n) => {
    const dir = collectionPath(folders, n.folderId);
    const base = `${dir ? `${dir}/` : ''}${safeName(n.title)}`;
    let path = `${base}.${ext}`;
    for (let k = 2; used.has(path.toLowerCase()); k++) path = `${base} ${k}.${ext}`;
    used.add(path.toLowerCase());
    return { path, text: one(n) };
  });
}

/** rewrite `file:<id>` picture links (to a path inside the zip, a data URL, …) */
export const relinkImages = (md: string, to: (id: string) => string | undefined) =>
  md.replace(/\]\(file:([A-Za-z0-9_-]{4,64})\)/g, (m, id: string) => {
    const t = to(id);
    return t ? `](${t})` : m;
  });

/** "../" for every folder a file sits in, so it can reach the zip's top-level images/ folder */
export const upTo = (path: string) => '../'.repeat(path.split('/').length - 1);

/* ------------------------------------------------------------------------------------------------ import */

export const NOTE_FILE_RE = /\.(md|markdown|mdown|txt|text|html?)$/i;

/** a Markdown / text file → a note's title and text (front matter "title:", a first "# heading", or the file name) */
export function parseNoteFile(name: string, text: string): { title: string; content: string } {
  let content = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  let title = '';
  const fm = /^---\n([\s\S]*?)\n---\n*/.exec(content);
  if (fm) {
    const t = /^title:\s*["']?(.+?)["']?\s*$/m.exec(fm[1]);
    if (t) title = t[1].trim();
    content = content.slice(fm[0].length);
  }
  content = content.replace(/^\n+/, '').replace(/\s+$/, '');
  const head = /^#\s+(.+)\n?/.exec(content);
  if (!title && head) title = head[1].replace(/[=*_`$]/g, '').trim();
  if (!title) title = name.replace(/^.*[\\/]/, '').replace(NOTE_FILE_RE, '').trim() || 'Imported note';
  // the title goes on top as "# Title" (the editor shows it in the title row and hides that line)
  if (!head || head[1].replace(/[=*_`$]/g, '').trim().toLowerCase() !== title.toLowerCase()) content = `# ${title}\n\n${content}`;
  return { title: title.slice(0, 120), content: `${content}\n` };
}

/** pure: find or make a nested collection path ("Uni/Algorithms") under a parent; returns its id */
export function ensureCollectionPath(d: Dataset, parentId: string | null, path: string[], now = Date.now()): { d: Dataset; id: string | null } {
  let cur = parentId;
  let out = d;
  for (const raw of path) {
    const name = raw.trim();
    if (!name) continue;
    const hit = out.folders.find((f) => f.space === 'pages' && f.parentId === cur && f.name.toLowerCase() === name.toLowerCase());
    if (hit) {
      cur = hit.id;
      continue;
    }
    const count = out.folders.filter((f) => f.space === 'pages').length;
    const nf: Folder = { id: uid('f'), name, parentId: cur, color: COLLECTION_COLORS[count % COLLECTION_COLORS.length], createdAt: now, space: 'pages' };
    out = { ...out, folders: [...out.folders, nf] };
    cur = nf.id;
  }
  return { d: out, id: cur };
}
