/*
 * The Library's file explorer (components/FileExplorer.tsx) and the connector's library_organize tool share these
 * pure dataset changes: move, copy (Finder-style "… copy" names), rename and bin several files and folders at once.
 * Only the Library space (lib/spaces.ts) — Notes collections are never touched here.
 */
import type { Dataset, Folder, Item } from '../types';
import { binOf, subtree } from './bin';
import { uid } from './ids';
import { inLibrary } from './spaces';

/** the folder the explorer opens in: the one it was in last, or the top once that is gone */
export const startFolder = (d: Dataset, saved: string | null | undefined): string | null => (saved && d.folders.some((f) => f.id === saved && inLibrary(f)) ? saved : null);
import { DECK_COLORS } from './palette';

export interface Picked {
  items: string[];
  folders: string[];
}
export const nothing = (): Picked => ({ items: [], folders: [] });

/** true when folder `id` is `ancestor` or somewhere below it */
export function isInside(d: Dataset, id: string | null, ancestor: string): boolean {
  let cur = id;
  const seen = new Set<string>();
  while (cur && !seen.has(cur)) {
    if (cur === ancestor) return true;
    seen.add(cur);
    cur = d.folders.find((f) => f.id === cur)?.parentId ?? null;
  }
  return false;
}

/**
 * The explorer's path in a narrow row: how many folders from the top go behind "…" so that the rest can be read in
 * full. `widths` = every crumb from the top with its arrow, `more` = the "…". The folder you are in always stays (and
 * is cut off only if it alone is too wide).
 */
export function foldCrumbs(widths: number[], room: number, more: number): number {
  let rest = widths.reduce((sum, w) => sum + w, 0);
  if (rest <= room) return 0;
  let n = 0;
  while (n < widths.length - 1) {
    rest -= widths[n++];
    if (rest + more <= room) break;
  }
  return n;
}

/** the Library folders from the top down to `id` */
export function trail(d: Dataset, id: string | null): Folder[] {
  const out: Folder[] = [];
  let cur = id;
  while (cur && out.length < 64) {
    const f = d.folders.find((x) => x.id === cur && inLibrary(x));
    if (!f) break;
    out.unshift(f);
    cur = f.parentId;
  }
  return out;
}

/** files and folders inside a folder, all levels deep */
export function countInside(d: Dataset, folderId: string): number {
  const sub = d.folders.filter((f) => f.parentId === folderId);
  return d.items.filter((i) => i.folderId === folderId && inLibrary(i)).length + sub.reduce((n, f) => n + 1 + countInside(d, f.id), 0);
}

/** said before folders are deleted: the flashcard sets filed in them stay ("" = there are none) */
export function setsStay(d: Dataset, folderIds: string[]): string {
  const ids = new Set(folderIds.flatMap((id) => [...subtree(d, id)]));
  const n = d.decks.filter((k) => k.folderId && ids.has(k.folderId)).length;
  return n ? ` ${n === 1 ? 'The flashcard set' : `The ${n} flashcard sets`} filed here ${n === 1 ? 'stays' : 'stay'} on the Cards page.` : '';
}

/** "Notes" → "Notes copy", "Notes copy 2", … (Finder style) unless the name is still free */
export function uniqueName(taken: string[], name: string, suffix = 'copy'): string {
  const lower = new Set(taken.map((t) => t.toLowerCase()));
  if (!lower.has(name.toLowerCase())) return name;
  // keep a file extension at the end: "Slides.pdf" → "Slides copy.pdf"
  const m = /^(.*?)(\.[A-Za-z0-9]{1,5})?$/.exec(name)!;
  const [stem, ext = ''] = [m[1] || name, m[2] ?? ''];
  for (let n = 1; n < 1000; n++) {
    const c = `${stem} ${suffix}${n > 1 ? ` ${n}` : ''}${ext}`;
    if (!lower.has(c.toLowerCase())) return c;
  }
  return `${stem} ${suffix} ${Date.now()}${ext}`;
}

const namesIn = (d: Dataset, folderId: string | null) => [
  ...d.folders.filter((f) => f.parentId === folderId && inLibrary(f)).map((f) => f.name),
  ...d.items.filter((i) => i.folderId === folderId && inLibrary(i)).map((i) => i.title),
];

/** move files and folders into `to` (null = top level). A folder can't go into itself or below itself: it is skipped. */
export function moveEntries(d: Dataset, p: Picked, to: string | null, now = Date.now()): { data: Dataset; moved: number; skipped: number } {
  const items = new Set(p.items);
  const okFolders = new Set(p.folders.filter((id) => !(to && isInside(d, to, id))));
  const skipped = p.folders.length - okFolders.size;
  let moved = 0;
  const data: Dataset = {
    ...d,
    items: d.items.map((i) => (items.has(i.id) && inLibrary(i) && i.folderId !== to ? (moved++, { ...i, folderId: to, updatedAt: now }) : i)),
    folders: d.folders.map((f) => (okFolders.has(f.id) && inLibrary(f) && f.parentId !== to ? (moved++, { ...f, parentId: to }) : f)),
  };
  return { data: moved ? data : d, moved, skipped };
}

/** copy files and folders (with everything inside) into `to`; copies get a free name there. Returns the new top ids. */
export function copyEntries(d: Dataset, p: Picked, to: string | null, now = Date.now()): { data: Dataset; ids: Picked } {
  const newItems: Item[] = [];
  const newFolders: Folder[] = [];
  const ids = nothing();
  const taken = namesIn(d, to);
  const copyItem = (src: Item, folderId: string | null, title = src.title): Item => {
    const c: Item = { ...structuredClone(src), id: uid('i'), title, folderId, createdAt: now, updatedAt: now, lastOpenedAt: undefined, reviewDue: undefined, uniTasks: undefined, starred: undefined };
    newItems.push(c);
    return c;
  };
  const copyFolder = (src: Folder, parentId: string | null, name = src.name): Folder => {
    const f: Folder = { ...src, id: uid('f'), name, parentId, createdAt: now, starred: undefined };
    newFolders.push(f);
    for (const sub of d.folders.filter((x) => x.parentId === src.id && inLibrary(x))) copyFolder(sub, f.id);
    for (const i of d.items.filter((x) => x.folderId === src.id && inLibrary(x))) copyItem(i, f.id);
    return f;
  };
  for (const id of p.folders) {
    const src = d.folders.find((f) => f.id === id && inLibrary(f));
    // copying a folder into itself would never end: the copy goes next to it instead
    if (!src) continue;
    const where = to && isInside(d, to, src.id) ? src.parentId : to;
    const name = uniqueName(where === to ? taken : namesIn(d, where), src.name);
    taken.push(name);
    ids.folders.push(copyFolder(src, where, name).id);
  }
  for (const id of p.items) {
    const src = d.items.find((i) => i.id === id && inLibrary(i));
    if (!src) continue;
    const title = uniqueName(taken, src.title);
    taken.push(title);
    ids.items.push(copyItem(src, to, title).id);
  }
  return { data: newItems.length || newFolders.length ? { ...d, items: [...d.items, ...newItems], folders: [...d.folders, ...newFolders] } : d, ids };
}

/** rename a Library file or folder (empty names are ignored) */
export function renameEntry(d: Dataset, kind: 'item' | 'folder', id: string, name: string, now = Date.now()): Dataset {
  const v = name.trim();
  if (!v) return d;
  if (kind === 'folder') return { ...d, folders: d.folders.map((f) => (f.id === id ? { ...f, name: v } : f)) };
  return { ...d, items: d.items.map((i) => (i.id === id ? { ...i, title: v, autoTitle: undefined, updatedAt: now } : i)) };
}

/** star / unstar a Library file or folder (its favourites) */
export function setStar(d: Dataset, kind: 'item' | 'folder', id: string, on: boolean): Dataset {
  const set = <T extends Item | Folder>(x: T): T => (x.id === id && inLibrary(x) && !!x.starred !== on ? { ...x, starred: on || undefined } : x);
  const list: (Item | Folder)[] = kind === 'folder' ? d.folders : d.items;
  if (!list.some((x) => x.id === id && inLibrary(x) && !!x.starred !== on)) return d;
  return kind === 'folder' ? { ...d, folders: d.folders.map(set) } : { ...d, items: d.items.map(set) };
}

/** move several things to the Bin at once (one entry each); files inside a binned folder go with it, flashcard sets stay */
export function binEntries(d: Dataset, p: Picked, now = Date.now()): { data: Dataset; entryIds: string[] } {
  let data = d;
  const entryIds: string[] = [];
  for (const id of p.folders) {
    const r = binOf(data, 'folder', id, now);
    if (r.entryId) (data = r.data), entryIds.push(r.entryId);
  }
  for (const id of p.items) {
    const r = binOf(data, 'item', id, now);
    if (r.entryId) (data = r.data), entryIds.push(r.entryId);
  }
  return { data, entryIds };
}

/** drag data: a Library folder (navigator, explorer) and a whole explorer selection (JSON of Picked) */
export const FOLDER_MIME = 'application/x-mystudy-folder';
export const PICK_MIME = 'application/x-mystudy-pick';

/** show a Library file or folder in the navigator: its folders fold open and the row scrolls into view (`open` also un-collapses it) */
/** the file explorer of the window used last goes into this folder ('' = the top) */
export const OPEN_FOLDER = 'mystudy:open-folder';
export const openInExplorer = (folderId: string) => window.dispatchEvent(new CustomEvent(OPEN_FOLDER, { detail: folderId }));
/** the Library's start page (open tabs stay) with the explorer in this folder, or in the folder of this document */
export function showFolder(c: { data: Dataset; setUi: (key: string, value: string) => void; nav: { go: (p: 'library') => void }; ws: { showHome: () => void } }, id: string) {
  const to = c.data.folders.some((f) => f.id === id) ? id : (c.data.items.find((i) => i.id === id)?.folderId ?? '');
  c.setUi('fx.folder', to);
  c.ws.showHome();
  c.nav.go('library');
  // an explorer that is open already is told, a new one starts there
  window.setTimeout(() => openInExplorer(to), 60);
}
export const REVEAL_EVENT = 'mystudy:reveal';
export const revealInNavigator = (itemId: string, open = false) => window.dispatchEvent(new CustomEvent(REVEAL_EVENT, { detail: { id: itemId, open } }));

/** a Library page or notebook just made with "+ File" and left as it was (default name, nothing written / drawn) */
export function isUntouchedNew(i: Item): boolean {
  if (i.space === 'pages' || i.draft) return false;
  if (i.kind === 'note')
    return i.title === 'Untitled page' && ['', '# Untitled page'].includes((i.content ?? '').trim()) && !i.floats?.length && !i.sketch?.length && !i.comments?.length;
  if (i.kind === 'notebook')
    return i.title === 'Untitled notebook' && (i.sheets ?? []).length <= 1 && (i.sheets ?? []).every((s) => !s.ink.length && !s.images?.length && !s.texts?.length && (!s.bg || !!s.bg.paper));
  return false;
}

/* ------------------------------------------------------------------ folder paths ("Uni / Algebra") */
/** " / " separates levels, so a name like "WS 24/25" stays whole; without spaces every "/" does */
const levels = (path: string) => path.split(/\s\/\s/.test(path) ? /\s+\/\s+/ : '/').map((x) => x.trim()).filter(Boolean);
const child = (d: Dataset, parentId: string | null, name: string) => d.folders.find((f) => inLibrary(f) && f.parentId === parentId && f.name.trim().toLowerCase() === name.toLowerCase());

/** the Library folder at a path from the top level; undefined when a level is missing */
export function findLibraryPath(d: Dataset, path: string): Folder | undefined {
  let f: Folder | undefined;
  for (const name of levels(path)) {
    f = child(d, f?.id ?? null, name);
    if (!f) return undefined;
  }
  return f;
}

/** a Library folder path, created as needed; "" = top level */
export function ensureLibraryPath(d: Dataset, path: string): { d: Dataset; id: string | null } {
  let parent: string | null = null;
  let out = d;
  for (const name of levels(path)) {
    const hit = child(out, parent, name);
    if (hit) parent = hit.id;
    else {
      const f: Folder = { id: uid('f'), name, parentId: parent, color: DECK_COLORS[out.folders.length % DECK_COLORS.length], createdAt: Date.now() };
      out = { ...out, folders: [...out.folders, f] };
      parent = f.id;
    }
  }
  return { d: out, id: parent };
}

/** the folder an import names: a path is followed (and created), a single name is that folder wherever it is */
export function importFolder(d: Dataset, ref: string | undefined): { d: Dataset; id: string | null } {
  if (!ref?.trim()) return { d, id: null };
  if (levels(ref).length === 1) {
    const f = d.folders.find((x) => inLibrary(x) && (x.id === ref.trim() || x.name.toLowerCase() === ref.trim().toLowerCase()));
    if (f) return { d, id: f.id };
  }
  return ensureLibraryPath(d, ref);
}

/** where a new flashcard set is filed: beside its document, else in the folder it names if that exists. A set never makes a
 *  folder: the Library doesn't show sets, so it would look empty */
export function setFolder(d: Dataset, ref: string | undefined, sourceItemId?: string): string | null {
  const doc = d.items.find((i) => i.id === sourceItemId);
  if (doc && inLibrary(doc) && doc.folderId) return doc.folderId;
  const r = importFolder(d, ref);
  return r.d === d ? r.id : null;
}

/** how long a drag rests on a folder in the path bar before the folder opens */
export const SPRING_MS = 600;
/** and how long it rests on a folder row or tile before that folder starts to blink at all */
export const SPRING_DELAY_MS = 600;

/** spring-loaded folders: `hover` starts the wait for `key` (staying on it doesn't restart it), leaving or dropping ends it.
 *  `holding` says which key blinks (is about to open), null when none does. `delay` rests quietly before the blinking. */
export function spring(holding: (key: string | null) => void, ms = SPRING_MS) {
  let at: string | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const cancel = () => {
    clearTimeout(timer);
    at = null;
    holding(null);
  };
  return {
    cancel,
    leave: (key: string) => void (at === key && cancel()),
    hover(key: string, open: () => void, delay = 0) {
      if (at === key) return;
      clearTimeout(timer);
      at = key;
      const blink = () => {
        holding(key);
        timer = setTimeout(() => {
          cancel();
          open();
        }, ms);
      };
      if (!delay) return blink();
      holding(null);
      timer = setTimeout(blink, delay);
    },
  };
}
