/*
 * Notes (the section that used to be called Pages; data keeps `space: 'pages'` so old files load unchanged).
 *
 * - Collections are the Notes section's folders (Folder.space = 'pages'): same data, a colour, shown as fanned stacks.
 * - A note that ends up empty again is "uncreated": removed outright, not put in the Bin (`uncreate`).
 * - ⌘N quick notes are created as `draft` and lose the flag when kept; an empty draft left behind (app closed while it
 *   was open) is removed the next time the app starts (`dropEmptyDrafts`).
 * - Images in the text are Markdown `![alt|width](file:<fileId>)`; free images and the drawing live on the item
 *   (`floats`, `sketch`). `noteFileIds` lists every binary a note uses, so the server's file clean-up keeps them.
 */
import type { Dataset, Folder, Item } from '../types';
import { uid } from './ids';
import { uploadFile, fileUrl } from './api';
import { DEMO } from '../demo';
import { setImageResolver } from './markdown';
import { galleriesAs, galleryName, galleryWords } from './gallery';
import { stripLineGens } from './lineGen';
import { embedsAsLinks } from './embed';
import { stripDiagrams } from './mermaidMd';
import { mathToText } from './texText';

export const UNTITLED = 'Untitled note';
export const isNote = (i: Item) => i.space === 'pages';
export const isCollection = (f: Folder) => f.space === 'pages';

/** colours a collection can have */
export const COLLECTION_COLORS = ['#a896f5', '#f5a3c7', '#7fd1a8', '#8fb8ff', '#ffc38a', '#f28b82', '#9be0e8', '#d8c27a'];

/** the first "# Title" line repeats the title shown above the text — the editor hides it (not when the title was
 *  only taken from that line: then it is a heading the user wrote in the text) */
export function splitTitleLine(content: string, title: string, auto = false): { body: string; join: (body: string) => string } {
  const m = /^\s*#\s+(.+)\n/.exec(content);
  if (m && !auto && m[1].trim().toLowerCase() === title.trim().toLowerCase()) {
    const head = m[0];
    return { body: content.slice(head.length).replace(/^\n+/, ''), join: (b) => `${head}\n${b}` };
  }
  return { body: content, join: (b) => b };
}

/** Markdown escapes (`\$`, `\*` …) → private placeholders, so the mark-stripping below leaves those signs alone */
const hideEscapes = (s: string) => s.replace(/\\([!-/:-@[-`{-~])/g, (_, c: string) => `\ue000${c.charCodeAt(0)}\ue001`);
const showEscapes = (s: string) => s.replace(/\ue000(\d+)\ue001/g, (_, n: string) => String.fromCharCode(Number(n)));
/** a line with nothing but empty-line markers (`&nbsp;`, nbsp, zero-width spaces) */
const blankLine = (l: string) => !l.replace(/&nbsp;|[\u00a0\u200b\s]/g, '');

/** a note renamed from a list or menu: the name is now a typed one (a guessed one would be replaced by the first line
 *  at the next edit), and a "# heading" that carried the old name leaves the text, as when typing into the title */
export function renameNote(i: Pick<Item, 'title' | 'content' | 'autoTitle'>, title: string): Partial<Item> {
  return { title, autoTitle: false, content: splitTitleLine(i.content ?? '', i.title, i.autoTitle).body };
}

/** the first line of text names a note that has no title of its own; a to-do there becomes "todo: …" */
export function titleFrom(md: string): string {
  const line = galleriesAs(stripDiagrams(stripLineGens(md)), galleryName).split('\n').find((l) => !blankLine(l) && !/^!\[/.test(l.trim()));
  if (!line) return UNTITLED;
  const todo = /^\s*(?:[-*+]|\d+[.)])\s+\[[ xX]\]\s*(.*)$/.exec(line);
  const text = hideEscapes(mathToText(todo ? todo[1] : line))
    .replace(/^\s*(?:#{1,6}\s+|>\s*|[-*+]\s+|\d+[.)]\s+)*/, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/[=*_`]/g, '');
  const t = showEscapes(text).replace(/\s+/g, ' ').trim();
  return (todo ? `todo: ${t}`.trim() : t).slice(0, 60) || UNTITLED;
}

/** titles taken from the text by an older version still show code (a formula's "Why is \\det(A - …", "::: gallery m"): taken again */
export const freshTitle = (i: Item): Item => {
  if (!i.autoTitle || !(i.title.includes('\\') || i.title.startsWith(':::')) || !i.content) return i;
  const title = titleFrom(i.content);
  return title === i.title ? i : { ...i, title };
};

/** text pasted into a title: its first line is the title, the lines after it start the text (null = one line) */
export function splitPastedTitle(text: string): { first: string; rest: string } | null {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  while (lines.length && !lines[0].trim()) lines.shift();
  if (lines.length < 2) return null;
  const first = lines[0].trim().replace(/^#{1,6}\s+/, '');
  const rest = lines.slice(1).join('\n').replace(/^(?:[ \t]*\n)+/, '').trimEnd();
  return { first, rest };
}

/** text of a note for previews: no title line, no Markdown marks */
export function snippet(md = '', title = '', len = 160, auto = false): string {
  return showEscapes(
    hideEscapes(mathToText(embedsAsLinks(galleriesAs(stripDiagrams(stripLineGens(splitTitleLine(md, title, auto).body)), galleryWords))))
      .replace(/\[\[[^\]|\n]*\|([^\]\n]+)\]\]/g, '$1')
      .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
      .replace(/&nbsp;/g, ' ')
      .replace(/^\s*(?:[-*+]|\d+\.)\s+(?:\[[ x]\]\s+)?/gm, '')
      .replace(/^#{1,6}\s+/gm, '')
      .replace(/==(?:\{\w+\})?/g, '')
      .replace(/[#>*_`[\]]/g, ''),
  )
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, len);
}

/** nothing written, drawn or placed (the title alone doesn't count when it was never typed) */
export function isEmptyNote(i: Item): boolean {
  // empty lines are kept as &nbsp; in the Markdown
  const body = splitTitleLine(i.content ?? '', i.title, i.autoTitle).body.replace(/&nbsp;|\u00a0|\u200b/g, '').trim();
  return !body && !i.floats?.length && !i.sketch?.length && (i.title === UNTITLED || !i.title.replace(/&nbsp;|\u00a0|\u200b/g, '').trim());
}

/** pure: remove a note completely (no Bin) */
export const uncreate = (d: Dataset, id: string): Dataset => ({ ...d, items: d.items.filter((i) => i.id !== id) });

export const dropEmptyDrafts = (d: Dataset): Dataset => {
  const gone = d.items.filter((i) => i.draft && isEmptyNote(i));
  return gone.length ? { ...d, items: d.items.filter((i) => !gone.includes(i)) } : d;
};

export function newNote(patch: Partial<Item> = {}): Item {
  const now = Date.now();
  return { id: uid('i'), kind: 'note', space: 'pages', title: UNTITLED, folderId: null, createdAt: now, updatedAt: now, lastOpenedAt: now, content: '', ...patch };
}

/** pure: notes of a collection and all collections inside it, newest first */
export function notesIn(d: Dataset, collectionId: string | null): Item[] {
  const notes = d.items.filter(isNote);
  if (!collectionId) return notes.sort((a, b) => b.updatedAt - a.updatedAt);
  const ids = new Set([collectionId]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const f of d.folders) if (isCollection(f) && f.parentId && ids.has(f.parentId) && !ids.has(f.id)) (ids.add(f.id), (grew = true));
  }
  return notes.filter((n) => n.folderId && ids.has(n.folderId)).sort((a, b) => b.updatedAt - a.updatedAt);
}

/** pure: pinned notes in their own order (`pinOrder`, set by dragging), the rest after them, newest first */
export function sortPinned(notes: Item[]): Item[] {
  return notes
    .filter((n) => n.pinned)
    .sort((a, b) => (a.pinOrder ?? Infinity) - (b.pinOrder ?? Infinity) || b.updatedAt - a.updatedAt);
}

/**
 * pure: put note `id` among the pinned notes right before `beforeId` (null = at the end) and number them all again.
 * A note that wasn't pinned gets pinned there. Only the pin order changes: the collection a note is in stays.
 */
export function placePinned(d: Dataset, id: string, beforeId: string | null): Dataset {
  if (id === beforeId || !d.items.some((i) => i.id === id && isNote(i))) return d;
  const list = sortPinned(d.items.filter(isNote)).filter((n) => n.id !== id);
  const at = beforeId ? list.findIndex((n) => n.id === beforeId) : -1;
  const ids = list.map((n) => n.id);
  ids.splice(at < 0 ? ids.length : at, 0, id);
  const pos = new Map(ids.map((x, k) => [x, k]));
  return { ...d, items: d.items.map((i) => (pos.has(i.id) ? { ...i, pinned: true, pinOrder: pos.get(i.id) } : i)) };
}

/** pure: move a note into the Library (it stops being a note; pin / timer go) */
export function moveToLibrary(d: Dataset, id: string, folderId: string | null): Dataset {
  return {
    ...d,
    items: d.items.map((i) => (i.id === id ? { ...i, space: undefined, folderId, pinned: undefined, pinOrder: undefined, expiresAt: undefined, draft: undefined, updatedAt: Date.now() } : i)),
  };
}

/* ------------------------------------------------------------------------------------------------ images */

const FILE_RE = /file:([A-Za-z0-9_-]{4,64})/g;
/** every binary a note uses (images in the text and free images) */
export function noteFileIds(i: Item): string[] {
  const out = new Set<string>();
  for (const m of (i.content ?? '').matchAll(FILE_RE)) out.add(m[1]);
  for (const f of i.floats ?? []) for (const m of f.src.matchAll(FILE_RE)) out.add(m[1]);
  return [...out];
}

/** 'file:<id>' → a URL the browser can show */
export const imageUrl = (src: string) => (src.startsWith('file:') ? fileUrl(src.slice(5)) : src);

/** shrinks big photos (longest side 2000 px) and stores the image; returns its 'file:<id>' source */
export async function storeImage(file: Blob): Promise<string> {
  let blob: Blob = file;
  try {
    const bmp = await createImageBitmap(file);
    const max = 2000;
    if (Math.max(bmp.width, bmp.height) > max && file.type !== 'image/gif') {
      const k = max / Math.max(bmp.width, bmp.height);
      const c = document.createElement('canvas');
      c.width = Math.round(bmp.width * k);
      c.height = Math.round(bmp.height * k);
      c.getContext('2d')!.drawImage(bmp, 0, 0, c.width, c.height);
      blob = await new Promise<Blob>((res) => c.toBlob((b) => res(b ?? file), file.type === 'image/png' ? 'image/png' : 'image/jpeg', 0.86));
    }
  } catch {
    /* not decodable here: store as it is */
  }
  // the browser preview has no server: keep the picture inside the note
  if (DEMO) return await new Promise<string>((res) => {
    const r = new FileReader();
    r.onload = () => res(String(r.result));
    r.readAsDataURL(blob);
  });
  const id = uid('b');
  await uploadFile(id, blob);
  return `file:${id}`;
}

/** natural size of an image, capped to a width */
export function imageSize(url: string, maxW: number): Promise<{ w: number; h: number }> {
  return new Promise((res) => {
    const img = new Image();
    img.onload = () => {
      const w = Math.min(maxW, img.naturalWidth || maxW);
      res({ w, h: (img.naturalHeight / (img.naturalWidth || 1)) * w });
    };
    img.onerror = () => res({ w: maxW, h: maxW * 0.66 });
    img.src = url;
  });
}

// Markdown images with 'file:<id>' sources render through the file API
setImageResolver(imageUrl);

/** iPhone Notes list sections, like Apple Notes: Today, Yesterday, Previous 7 days, Previous 30 days, then by month */
export function dateGroup(ts: number, now = Date.now()): string {
  const day = (t: number) => {
    const d = new Date(t);
    d.setHours(0, 0, 0, 0);
    return d.getTime();
  };
  const days = Math.round((day(now) - day(ts)) / 86_400_000);
  if (days <= 0) return 'Today';
  if (days === 1) return 'Yesterday';
  if (days < 7) return 'Previous 7 days';
  if (days < 30) return 'Previous 30 days';
  const d = new Date(ts);
  const month = d.toLocaleString('en', { month: 'long' });
  return d.getFullYear() === new Date(now).getFullYear() ? month : `${month} ${d.getFullYear()}`;
}

/** consecutive runs of notes (already sorted newest first) with the same dateGroup */
export function byDate<T extends { updatedAt: number }>(notes: T[], now = Date.now()): { label: string; notes: T[] }[] {
  const out: { label: string; notes: T[] }[] = [];
  for (const n of notes) {
    const label = dateGroup(n.updatedAt, now);
    const last = out[out.length - 1];
    if (last?.label === label) last.notes.push(n);
    else out.push({ label, notes: [n] });
  }
  return out;
}
