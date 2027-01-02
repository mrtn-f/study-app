/*
 * The Library's file explorer (Finder-style), below Recent on the Library start page (and on its own in a split view's
 * new window). Pure changes in lib/explorer.ts.
 *
 * - One bar: path, search (centred), sort, view, + (new folder / page / notebook, import). Below it a dashed box that
 *   reaches to the end of the page and scrolls inside. Design B shows names only, with fat words for the file's kind.
 * - Browse: breadcrumb (every crumb is a drop target; in a narrow row the upper folders go behind "…"). Holding a drag on a crumb
 *   or a folder blinks it, then opens that folder (a folder in the list waits a moment first). The drag picture is just the icon and name, ⌘↑ / the back arrow goes up, one click opens a folder,
 *   double-click (a tap on the iPad) a file. A search finds files and folders anywhere in the Library. The folder you
 *   were in last is kept: coming back to the Library (or a new tab) opens there (`ui['fx.folder']`).
 * - Favourites: the star on a file or folder lists it in the collapsible section above the others.
 * - Views: list (Name / Type / Changed, click a column to sort; size only in the sort menu), icons (folders and sheets), previews (first pages;
 *   folders with their pages sticking out): FileShapes.tsx
 *   (`ui['fx.view']`, `ui['fx.sort']`; Favourites folded away: `ui['fx.favs']`).
 * - Select: click, ⌘-click adds, ⇧-click a range, ⌘A all, arrows move. Rename (F2 / double-click the name / menu),
 *   duplicate (⌘D), copy / cut / paste (⌘C / ⌘X / ⌘V), move (drag onto a folder or crumb, or "Move to…"; ⌥ while
 *   dropping copies), delete (⌫, asks first, to the Bin with Undo), new folder / page / notebook / import.
 * - Files from the computer dropped onto the explorer (or onto a folder in it) are imported right there.
 * - Dragging out: onto the navigator's folders (moves), onto a window (opens).
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type DragEvent, type KeyboardEvent, type MouseEvent as RMouseEvent } from 'react';
import { createPortal, flushSync } from 'react-dom';
import type { Dataset, Folder, Item } from '../types';
import { useStore, useUi } from '../store';
import { useNav } from '../nav';
import { NATIVE } from '../native/platform';
import { createFolder, timeAgo } from '../lib/actions';
import { newLibraryPage } from './NewFileMenu';
import { createNotebook } from '../lib/notebook';
import { restore } from '../lib/bin';
import { KIND_LABEL } from '../lib/derived';
import { DECK_COLORS } from '../lib/palette';
import { inLibrary } from '../lib/spaces';
import { binEntries, copyEntries, countInside, foldCrumbs, FOLDER_MIME, moveEntries, nothing, OPEN_FOLDER, PICK_MIME, renameEntry, setsStay, setStar, trail, type Picked, startFolder, spring, SPRING_DELAY_MS } from '../lib/explorer';
import { inFocusedWindow } from '../lib/windowUi';
import { Icon, itemIcon } from './Icon';
import { KindWord } from './KindWord';
import { ITEM_MIME } from './WindowManager';
import { ContextMenu, FolderList, Popover, type MenuItem } from './FolderPicker';
import { openExport } from './openExport';
import { openBundleExport } from './BundleExport';
import { openUniLink, toggleReview } from './ReviewStatus';
import { markForReview, toReview } from '../lib/uniLinks';
import { openImport } from './ImportDialog';
import { confirmDialog } from './Confirm';
import { toast } from './Toast';
import { DocumentShape, FolderShape, SheetShape } from './FileShapes';
import { ViewIcon, type BinView } from '../pages/Bin';

type Sort = 'name' | 'date' | 'kind' | 'size';
interface Entry {
  key: string;
  kind: 'folder' | 'item';
  id: string;
  name: string;
  folder?: Folder;
  item?: Item;
  /** "Folder", "PDF · page 3 of 12", … */
  what: string;
  date: number;
  size: number;
  /** where it is (search results) */
  where?: string;
}

const VIEWS: { id: BinView; label: string }[] = [
  { id: 'list', label: 'List' },
  { id: 'grid', label: 'Grid' },
  { id: 'large', label: 'Large grid with previews' },
];
const SORTS: { id: Sort; label: string }[] = [
  { id: 'name', label: 'Name' },
  { id: 'kind', label: 'Type' },
  { id: 'date', label: 'Changed' },
  { id: 'size', label: 'Size' },
];

// copy / cut survive leaving the Library page
let clipboard: { mode: 'copy' | 'cut'; p: Picked } | null = null;

const keyOf = (kind: 'folder' | 'item', id: string) => `${kind === 'folder' ? 'f' : 'i'}:${id}`;
const pickedOf = (keys: Iterable<string>): Picked => {
  const p = nothing();
  for (const k of keys) (k.startsWith('f:') ? p.folders : p.items).push(k.slice(2));
  return p;
};
const count = (p: Picked) => p.items.length + p.folders.length;
const things = (n: number) => `${n} ${n === 1 ? 'thing' : 'things'}`;

/** what a folder holds, or what a search finds; `starred`: the favourites from anywhere instead */
function entriesOf(d: Dataset, folderId: string | null, query: string, starred = false): Entry[] {
  const q = query.trim().toLowerCase();
  const folders = d.folders.filter((f) => inLibrary(f) && (starred ? f.starred : q ? f.name.toLowerCase().includes(q) : f.parentId === folderId));
  const items = d.items.filter((i) => inLibrary(i) && (starred ? i.starred : q ? i.title.toLowerCase().includes(q) : i.folderId === folderId));
  const where = (id: string | null) => (q ? trail(d, id).map((f) => f.name).join(' / ') || 'Library' : undefined);
  const latest = lastChanges(d);
  return [
    ...folders.map((f): Entry => ({ key: keyOf('folder', f.id), kind: 'folder', id: f.id, name: f.name, folder: f, what: inFolder(countInside(d, f.id)), date: Math.max(f.createdAt ?? 0, latest.get(f.id) ?? 0), size: countInside(d, f.id), where: where(f.parentId) })),
    ...items.map(
      (i): Entry => ({ key: keyOf('item', i.id), kind: 'item', id: i.id, name: i.title, item: i, what: typeOf(i), date: i.updatedAt ?? i.createdAt, size: i.size ?? 0, where: where(i.folderId) }),
    ),
  ];
}

const many = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;
const inFolder = (n: number) => (n ? `Folder, ${many(n, 'file')}` : 'Folder, empty');
/** what it is, and how long */
const typeOf = (i: Item) => `${KIND_LABEL[i.kind]}${i.kind === 'pdf' && i.pages ? `, ${many(i.pages, 'page')}` : i.kind === 'notebook' ? `, ${many(i.sheets?.length ?? 0, 'page')}` : ''}`;
/** when something in a folder (or in one inside it) was changed last */
function lastChanges(d: Dataset): Map<string, number> {
  const up = new Map(d.folders.map((f) => [f.id, f.parentId]));
  const out = new Map<string, number>();
  for (const i of d.items) {
    const at = i.updatedAt ?? i.createdAt ?? 0;
    for (let id = i.folderId, n = 0; id && n < 40; id = up.get(id) ?? null, n++) {
      if ((out.get(id) ?? 0) >= at) break;
      out.set(id, at);
    }
  }
  return out;
}

function sortEntries(list: Entry[], sort: Sort): Entry[] {
  const by = (a: Entry, b: Entry) => {
    if (sort === 'date') return b.date - a.date;
    if (sort === 'size') return b.size - a.size;
    if (sort === 'kind') return a.what.localeCompare(b.what) || a.name.localeCompare(b.name);
    return a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });
  };
  // folders first, like Finder
  return [...list.filter((e) => e.kind === 'folder').sort(by), ...list.filter((e) => e.kind === 'item').sort(by)];
}

export function FileExplorer() {
  const { data, update } = useStore();
  const { ui, setUi } = useUi();
  const nav = useNav();
  // design B: only names, and fat words instead of icons
  const bold = data.settings.design === 'bold';
  const top = bold ? 'Explorer' : 'Library';
  const box = useRef<HTMLDivElement>(null);
  const view = (VIEWS.some((v) => v.id === ui['fx.view']) ? ui['fx.view'] : 'list') as BinView;
  const sort = (SORTS.some((s) => s.id === ui['fx.sort']) ? ui['fx.sort'] : 'name') as Sort;
  // each explorer moves on its own; a new one opens where the last move ended (`ui['fx.folder']`)
  const [at, setAt] = useState<string | null>(() => ui['fx.folder'] || null);
  const folderId = startFolder(data, at);
  /** the last click opened a folder: a second click of the same double-click must not act on what is now under it */
  const wentIn = useRef(false);
  const go = (id: string | null) => {
    setAt(id);
    setUi('fx.folder', id ?? '');
    setSel(new Set());
    setQ('');
  };
  const goRef = useRef(go);
  goRef.current = go;
  useEffect(() => {
    const on = (e: Event) => inFocusedWindow(box.current) && goRef.current((e as CustomEvent<string>).detail || null);
    window.addEventListener(OPEN_FOLDER, on);
    return () => window.removeEventListener(OPEN_FOLDER, on);
  }, []);
  const [q, setQ] = useState('');
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [anchor, setAnchor] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null);
  const [moving, setMoving] = useState<{ at: DOMRect | { left: number; bottom: number }; p: Picked } | null>(null);
  const [target, setTarget] = useState<string | null>(null);
  const [, setClipTick] = useState(0);
  // what is shown under the pointer while dragging: the icon and name only, not the whole row or tile
  const ghost = useRef<HTMLDivElement>(null);
  const [dragged, setDragged] = useState<{ en: Entry; more: number } | null>(null);
  const showGhost = (e: DragEvent, en: Entry, more = 0) => {
    flushSync(() => setDragged({ en, more }));
    if (ghost.current) e.dataTransfer.setDragImage(ghost.current, 18, ghost.current.offsetHeight / 2);
  };
  // a drag resting on a folder (a row, a tile or the path bar) blinks it, then opens it (`spring`)
  const [holding, setHolding] = useState<string | null>(null);
  const load = useMemo(() => spring(setHolding), []);
  useEffect(() => load.cancel, [load]);

  const crumbs = trail(data, folderId);
  // a path too long for its row keeps the nearest folders whole and puts the upper ones behind "…"
  const path = useRef<HTMLElement>(null);
  const [fold, setFold] = useState(0);
  const names = crumbs.map((f) => f.name).join('\n');
  useLayoutEffect(() => {
    const nav = path.current;
    if (!nav) return;
    const fit = () => {
      nav.classList.add('measuring');
      const widths = Array.from(nav.querySelectorAll<HTMLElement>('.fx-crumb-wrap:not(.more)'), (el) => el.offsetWidth + 2);
      const more = (nav.querySelector<HTMLElement>('.fx-crumb-wrap.more')?.offsetWidth ?? 0) + 2;
      nav.classList.remove('measuring');
      setFold(foldCrumbs(widths, nav.clientWidth + 2, more));
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(nav);
    // the fonts of the names can arrive after the first look
    void document.fonts?.ready.then(() => nav.isConnected && fit());
    return () => ro.disconnect();
  }, [names, top]);
  const folded = Math.min(fold, crumbs.length);
  const list = useMemo(() => sortEntries(entriesOf(data, folderId, q), sort), [data, folderId, q, sort]);
  const byKey = useMemo(() => new Map(list.map((e) => [e.key, e])), [list]);
  const selected = list.filter((e) => sel.has(e.key));
  const picked = pickedOf(selected.map((e) => e.key));
  const favs = useMemo(() => sortEntries(entriesOf(data, null, '', true), sort), [data, sort]);
  const favsShut = ui['fx.favs'] === 'shut';

  // a selection of things that are gone (deleted, moved by sync) is dropped
  useEffect(() => {
    if ([...sel].some((k) => !byKey.has(k))) setSel(new Set([...sel].filter((k) => byKey.has(k))));
  }, [byKey, sel]);

  /* ------------------------------------------------------------------ actions */
  const open = (e: Entry, where?: 'right') => {
    if (e.kind === 'folder') go(e.id);
    else nav.openItem(e.id, undefined, where);
  };
  const focusBox = () => window.setTimeout(() => box.current?.focus({ preventScroll: true }), 0);
  const selectOnly = (keys: string[]) => {
    setSel(new Set(keys));
    setAnchor(keys[keys.length - 1] ?? null);
  };
  const newFolder = () => {
    const names = new Set(data.folders.filter((f) => f.parentId === folderId && inLibrary(f)).map((f) => f.name.toLowerCase()));
    let name = 'New folder';
    for (let n = 2; names.has(name.toLowerCase()); n++) name = `New folder ${n}`;
    const id = createFolder(update, name, folderId, DECK_COLORS[data.folders.length % DECK_COLORS.length]);
    setQ('');
    selectOnly([keyOf('folder', id)]);
    setRenaming(keyOf('folder', id));
  };
  const newPage = () => newLibraryPage(update, nav, folderId);
  const newNotebook = () => nav.openItem(createNotebook(update, { folderId }));
  const importHere = (to = folderId) => openImport({ folderId: to });

  const doMove = (p: Picked, to: string | null) => {
    let r = { moved: 0, skipped: 0 };
    update((d) => {
      const x = moveEntries(d, p, to);
      r = x;
      return x.data;
    });
    const name = to ? (data.folders.find((f) => f.id === to)?.name ?? 'the folder') : 'Library';
    if (r.skipped) toast('A folder can’t go inside itself');
    else if (r.moved) toast(`Moved ${things(r.moved)} to ${name}`);
  };
  const doCopy = (p: Picked, to: string | null, select = true) => {
    let ids = nothing();
    update((d) => {
      const x = copyEntries(d, p, to);
      ids = x.ids;
      return x.data;
    });
    if (select && to === folderId) selectOnly([...ids.folders.map((id) => keyOf('folder', id)), ...ids.items.map((id) => keyOf('item', id))]);
    return ids;
  };
  const askDelete = async (p: Picked) => {
    const n = count(p);
    if (!n) return;
    const one = n === 1 ? byKey.get(p.folders.length ? keyOf('folder', p.folders[0]) : keyOf('item', p.items[0])) : undefined;
    const inside = p.folders.reduce((s, id) => s + countInside(data, id), 0);
    const ok = await confirmDialog({
      title: one ? `Delete “${one.name}”?` : `Delete ${n} things?`,
      body: `${inside ? `Everything inside (${things(inside)}) goes with ${n === 1 ? 'it' : 'them'}. ` : ''}${n === 1 ? 'It moves' : 'They move'} to the Bin, where ${n === 1 ? 'it stays' : 'they stay'} for 14 days.${setsStay(data, p.folders)}`,
      ok: 'Delete',
      danger: true,
    });
    focusBox();
    if (!ok) return;
    let entryIds: string[] = [];
    update((d) => {
      const r = binEntries(d, p);
      entryIds = r.entryIds;
      return r.data;
    });
    setSel(new Set());
    toast(one ? `“${one.name}” moved to the Bin` : `${n} things moved to the Bin`, { label: 'Undo', run: () => entryIds.forEach((id) => restore(update, id)) });
  };
  const setClip = (mode: 'copy' | 'cut', p: Picked) => {
    if (!count(p)) return;
    clipboard = { mode, p };
    setClipTick((t) => t + 1);
    toast(`${mode === 'copy' ? 'Copied' : 'Cut'} ${things(count(p))} — paste with ⌘V in another folder`);
  };
  const paste = (to = folderId) => {
    if (!clipboard) return;
    const { mode, p } = clipboard;
    if (mode === 'cut') {
      doMove(p, to);
      clipboard = null;
      setClipTick((t) => t + 1);
    } else doCopy(p, to);
  };

  const star = (en: Entry) => update((d) => setStar(d, en.kind, en.id, !(en.folder ?? en.item)!.starred));
  const starButton = (en: Entry) => {
    const on = !!(en.folder ?? en.item)!.starred;
    const label = on ? `Remove “${en.name}” from the favourites` : `Add “${en.name}” to the favourites`;
    return (
      <button
        className={`fx-star ${on ? 'on' : ''}`}
        aria-label={label}
        aria-pressed={on}
        title={label}
        onClick={(e) => (e.stopPropagation(), star(en))}
        onDoubleClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => e.stopPropagation()}
      >
        <Icon name="star" size={14} />
      </button>
    );
  };
  const favMenu = (e: RMouseEvent, en: Entry) => {
    e.preventDefault();
    e.stopPropagation();
    const items: MenuItem[] = [{ label: 'Open', icon: en.kind === 'folder' ? 'folder' : itemIcon(en.item!.kind), run: () => open(en) }];
    if (en.kind === 'item') items.push({ label: 'Open beside', icon: 'splitRight', run: () => open(en, 'right') });
    items.push({ label: 'Remove from favourites', icon: 'star', run: () => star(en) });
    setMenu({ x: e.clientX, y: e.clientY, items });
  };

  /* ------------------------------------------------------------------ selection */
  const click = (e: RMouseEvent, en: Entry) => {
    e.stopPropagation();
    if (renaming) return;
    if (e.shiftKey && anchor && byKey.has(anchor)) {
      const a = list.findIndex((x) => x.key === anchor);
      const b = list.findIndex((x) => x.key === en.key);
      const range = list.slice(Math.min(a, b), Math.max(a, b) + 1).map((x) => x.key);
      setSel(new Set(e.metaKey || e.ctrlKey ? [...sel, ...range] : range));
      return;
    }
    if (e.metaKey || e.ctrlKey) {
      const s = new Set(sel);
      if (s.has(en.key)) s.delete(en.key);
      else s.add(en.key);
      setSel(s);
      setAnchor(en.key);
      return;
    }
    if (e.detail > 1 && wentIn.current) return;
    wentIn.current = en.kind === 'folder';
    // a folder opens with one click; on touch screens (no double-click) a file does too
    if (en.kind === 'folder' || (NATIVE && sel.size <= 1)) return open(en);
    selectOnly([en.key]);
  };
  const columns = () => {
    const grid = box.current?.querySelector('.fx-grid');
    if (!grid) return 1;
    return Math.max(1, getComputedStyle(grid).gridTemplateColumns.split(' ').filter(Boolean).length);
  };

  const keys = (e: KeyboardEvent) => {
    if ((e.target as HTMLElement).closest('input, textarea')) return;
    const mod = e.metaKey || e.ctrlKey;
    const k = e.key.toLowerCase();
    let handled = true;
    if (mod && k === 'a') setSel(new Set(list.map((x) => x.key)));
    else if (mod && k === 'c') setClip('copy', picked);
    else if (mod && k === 'x') setClip('cut', picked);
    else if (mod && k === 'v') paste();
    else if (mod && k === 'd') count(picked) && doCopy(picked, folderId);
    else if (mod && e.key === 'ArrowUp') folderId && go(crumbs[crumbs.length - 2]?.id ?? null);
    else if (mod && e.key === 'ArrowDown') selected.length === 1 && open(selected[0]);
    else if (e.key === 'Enter') selected.length === 1 && open(selected[0]);
    else if (e.key === 'F2') selected.length === 1 && setRenaming(selected[0].key);
    else if (e.key === 'Backspace' || e.key === 'Delete') void askDelete(picked);
    else if (e.key === 'Escape') setSel(new Set());
    else if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key) && list.length) {
      const step = view === 'list' ? (e.key === 'ArrowUp' || e.key === 'ArrowLeft' ? -1 : 1) : e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : (e.key === 'ArrowUp' ? -1 : 1) * columns();
      const at = list.findIndex((x) => x.key === anchor);
      const next = list[Math.max(0, Math.min(list.length - 1, at < 0 ? 0 : at + step))];
      if (e.shiftKey) setSel(new Set([...sel, next.key]));
      else setSel(new Set([next.key]));
      setAnchor(next.key);
      box.current?.querySelector(`[data-key="${CSS.escape(next.key)}"]`)?.scrollIntoView({ block: 'nearest' });
    } else handled = false;
    if (handled) {
      e.preventDefault();
      e.stopPropagation();
    }
  };

  /* ------------------------------------------------------------------ menus */
  const entryMenu = (e: RMouseEvent, en: Entry) => {
    e.preventDefault();
    e.stopPropagation();
    const keysNow = sel.has(en.key) ? sel : new Set([en.key]);
    if (!sel.has(en.key)) selectOnly([en.key]);
    const p = pickedOf(keysNow);
    const n = count(p);
    const at = { left: e.clientX, bottom: e.clientY };
    const items: MenuItem[] = [];
    if (n === 1) {
      items.push({ label: 'Open', icon: en.kind === 'folder' ? 'folder' : itemIcon(en.item!.kind), run: () => open(en) });
      if (en.kind === 'item') items.push({ label: 'Open beside', icon: 'splitRight', run: () => open(en, 'right') });
      items.push({ label: 'Rename', icon: 'edit', run: () => setRenaming(en.key) });
      items.push({ label: (en.folder ?? en.item)!.starred ? 'Remove from favourites' : 'Add to favourites', icon: 'star', run: () => star(en) });
    }
    items.push(
      { label: n === 1 ? 'Duplicate' : `Duplicate ${n}`, icon: 'copy', run: () => doCopy(p, folderId) },
      { label: n === 1 ? 'Copy' : `Copy ${n}`, icon: 'copy', run: () => setClip('copy', p) },
      { label: n === 1 ? 'Cut' : `Cut ${n}`, icon: 'x', run: () => setClip('cut', p) },
    );
    if (n === 1 && en.kind === 'folder' && clipboard) items.push({ label: 'Paste into this folder', icon: 'download', run: () => paste(en.id) });
    if (n === 1 && en.kind === 'folder') items.push({ label: 'Import files into it', icon: 'upload', run: () => importHere(en.id) });
    if (n === 1 && en.item) items.push({ label: 'Export…', icon: 'download', run: () => openExport(en.item!) });
    else items.push({ label: n === 1 ? 'Export as a bundle…' : `Export ${n} as a bundle…`, icon: 'layers', run: () => openBundleExport(p) });
    if (p.items.length && !p.folders.length) {
      const files = data.items.filter((i) => p.items.includes(i.id));
      if (n === 1) items.push({ label: toReview(files[0]) ? 'Mark as reviewed' : 'Mark for review', icon: 'check', run: () => toggleReview(data, update, files[0]) });
      else items.push({ label: `Mark ${n} for review`, icon: 'check', run: () => update((d) => files.filter((i) => !toReview(i)).reduce((x, i) => markForReview(x, i.id), d)) });
      items.push({ label: 'Link to a uni task…', icon: 'calendar', run: () => openUniLink(p.items) });
    }
    items.push({ label: n === 1 ? 'Move to…' : `Move ${n} to…`, icon: 'folder', run: () => setMoving({ at, p }) });
    items.push({ label: n === 1 ? 'Delete' : `Delete ${n}`, icon: 'trash', danger: true, run: () => void askDelete(p) });
    setMenu({ x: e.clientX, y: e.clientY, items });
  };
  /** the + button and the right-click menu */
  const addItems = (): MenuItem[] => [
    { label: 'New folder', icon: 'folderPlus', run: newFolder },
    { label: 'New page', icon: 'page', run: newPage },
    { label: 'New notebook', icon: 'notebook', run: newNotebook },
    { label: 'Import files here', icon: 'upload', run: () => importHere() },
  ];
  const backMenu = (e: RMouseEvent) => {
    e.preventDefault();
    setSel(new Set());
    const items = addItems();
    if (clipboard) items.push({ label: `Paste ${things(count(clipboard.p))}`, icon: 'download', run: () => paste() });
    if (list.length) items.push({ label: 'Select all', icon: 'check', run: () => setSel(new Set(list.map((x) => x.key))) });
    setMenu({ x: e.clientX, y: e.clientY, items });
  };

  /* ------------------------------------------------------------------ drag and drop */
  const dragStart = (e: DragEvent, en: Entry) => {
    if (renaming) return e.preventDefault();
    const keysNow = sel.has(en.key) ? sel : new Set([en.key]);
    if (!sel.has(en.key)) selectOnly([en.key]);
    const p = pickedOf(keysNow);
    e.dataTransfer.setData(PICK_MIME, JSON.stringify(p));
    // one file can also be dropped on a window (opens it) or on the navigator
    if (count(p) === 1 && p.items.length) e.dataTransfer.setData(ITEM_MIME, p.items[0]);
    if (count(p) === 1 && p.folders.length) e.dataTransfer.setData(FOLDER_MIME, p.folders[0]);
    e.dataTransfer.effectAllowed = 'copyMove';
    showGhost(e, en, count(p) - 1);
  };
  const accepts = (e: DragEvent) => ['Files', PICK_MIME, ITEM_MIME, FOLDER_MIME].some((t) => e.dataTransfer.types.includes(t));
  const dragOver = (e: DragEvent, key: string) => {
    if (!accepts(e)) return;
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = e.dataTransfer.types.includes('Files') || e.altKey ? 'copy' : 'move';
    if (target !== key) setTarget(key);
  };
  const dropInto = (e: DragEvent, to: string | null) => {
    setTarget(null);
    load.cancel();
    const pick = e.dataTransfer.getData(PICK_MIME);
    const item = e.dataTransfer.getData(ITEM_MIME);
    const folder = e.dataTransfer.getData(FOLDER_MIME);
    let p: Picked | null = null;
    if (pick) {
      try {
        p = JSON.parse(pick) as Picked;
      } catch {
        p = null;
      }
    } else if (item) p = { items: [item], folders: [] };
    else if (folder) p = { items: [], folders: [folder] };
    if (p) {
      e.preventDefault();
      e.stopPropagation();
      if (e.altKey) doCopy(p, to, false);
      else doMove(p, to);
    } else if (e.dataTransfer.files.length) {
      // files from the computer land where they were dropped
      e.preventDefault();
      e.stopPropagation();
      openImport({ folderId: to, dropped: e.dataTransfer });
    }
  };

  /* ------------------------------------------------------------------ render */
  const renameBox = (en: Entry) => (
    <input
      autoFocus
      className="fx-rename"
      defaultValue={en.name}
      onFocus={(e) => {
        // select the name without its extension, like Finder
        const dot = en.kind === 'item' && en.item?.kind !== 'note' ? e.target.value.lastIndexOf('.') : -1;
        e.target.setSelectionRange(0, dot > 0 ? dot : e.target.value.length);
      }}
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      onBlur={(e) => {
        const v = e.target.value;
        update((d) => renameEntry(d, en.kind, en.id, v));
        setRenaming(null);
        focusBox();
      }}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
        if (e.key === 'Escape') {
          (e.target as HTMLInputElement).value = en.name;
          (e.target as HTMLInputElement).blur();
        }
      }}
    />
  );
  const nameOf = (en: Entry) =>
    renaming === en.key ? (
      renameBox(en)
    ) : (
      <span
        className="fx-name"
        title={en.name}
        onDoubleClick={(e) => {
          // a double-click on the name of something already selected renames it (Finder-style); elsewhere it opens
          if (sel.size === 1 && sel.has(en.key) && !NATIVE) {
            e.stopPropagation();
            setRenaming(en.key);
          }
        }}
      >
        {en.name}
      </span>
    );
  const common = (en: Entry) => ({
    'data-key': en.key,
    draggable: renaming !== en.key,
    'aria-selected': sel.has(en.key),
    role: 'option',
    onClick: (e: RMouseEvent) => click(e, en),
    onDoubleClick: () => !renaming && en.kind === 'item' && !wentIn.current && open(en),
    onContextMenu: (e: RMouseEvent) => entryMenu(e, en),
    onDragStart: (e: DragEvent) => dragStart(e, en),
    onDragEnd: () => setTarget(null),
    ...(en.kind === 'folder'
      ? {
          onDragOver: (e: DragEvent) => {
            dragOver(e, en.key);
            // a folder that is being dragged itself stays shut
            const own = e.dataTransfer.types.includes(PICK_MIME) && sel.has(en.key);
            if (accepts(e) && !own) load.hover(en.key, () => go(en.id), SPRING_DELAY_MS);
          },
          onDragLeave: (e: DragEvent) => {
            if (e.currentTarget.contains(e.relatedTarget as Node)) return;
            load.leave(en.key);
            if (target === en.key) setTarget(null);
          },
          onDrop: (e: DragEvent) => dropInto(e, en.id),
        }
      : {}),
  });
  const cls = (en: Entry, base: string) =>
    `${base} ${sel.has(en.key) ? 'sel' : ''} ${target === en.key ? 'drop' : ''} ${holding === en.key ? 'holding' : ''} ${clipboard?.mode === 'cut' && (en.kind === 'folder' ? clipboard.p.folders : clipboard.p.items).includes(en.id) ? 'cut' : ''}`;
  const icon = (en: Entry, size: number, row = false) =>
    bold && !row && en.kind === 'item' ? (
      <KindWord kind={en.item!.kind} />
    ) : en.kind === 'folder' ? (
      <span className="fx-ico folder" style={{ color: en.folder!.color }}>
        <Icon name="folder" size={size} />
      </span>
    ) : (
      <span className={`fx-ico k-${en.item!.kind}`}>
        <Icon name={itemIcon(en.item!.kind)} size={size} />
      </span>
    );

  return (
    <section
      className="fx"
      aria-label="Files"
      onDragOver={(e) => dragOver(e, 'here')}
      onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node) && setTarget(null)}
      onDrop={(e) => dropInto(e, folderId)}
    >
      <div className="fx-head">
        <div className="fx-path">
          <button className="tb-btn" disabled={!folderId} onClick={() => go(crumbs[crumbs.length - 2]?.id ?? null)} title="Up one folder (⌘↑)" aria-label="Up one folder">
            <Icon name="chevronLeft" size={15} stroke={2.2} />
          </button>
          <nav className="fx-crumbs" aria-label="Folder path" ref={path}>
            {/* always there, so that it can be measured */}
            <span className={`fx-crumb-wrap more ${folded ? '' : 'fold'}`}>
              <button
                className={`fx-crumb ${holding === 'more' ? 'holding' : ''}`}
                title="The folders above"
                aria-label="The folders above"
                aria-haspopup="menu"
                onClick={(e) => {
                  const r = e.currentTarget.getBoundingClientRect();
                  const above = [null, ...crumbs].slice(0, folded);
                  setMenu({ x: r.left, y: r.bottom + 6, items: above.map((f) => ({ label: f?.name ?? top, icon: 'folder', run: () => go(f?.id ?? null) })) });
                }}
                // a drag resting here opens the nearest of them, from where the next one up is in sight
                onDragOver={() => {
                  const up = crumbs[folded - 1]?.id ?? null;
                  load.hover('more', () => go(up));
                }}
                onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node) && load.leave('more')}
              >
                …
              </button>
            </span>
            {[null, ...crumbs].map((f, n) => {
              const key = `c:${f?.id ?? ''}`;
              const last = n === crumbs.length;
              return (
                <span key={key} className={`fx-crumb-wrap ${last ? 'last' : ''} ${n < folded ? 'fold' : ''}`}>
                  {n > 0 && <Icon name="chevronRight" size={11} stroke={2.2} />}
                  <button
                    className={`fx-crumb ${f ? '' : 'top'} ${last ? 'on' : ''} ${target === key ? 'drop' : ''} ${holding === key ? 'holding' : ''}`}
                    onClick={() => go(f?.id ?? null)}
                    onDragOver={(e) => {
                      dragOver(e, key);
                      if (accepts(e) && !last) load.hover(key, () => go(f?.id ?? null));
                    }}
                    onDragLeave={(e) => {
                      // moving between the dot and the name stays on the folder
                      if (e.currentTarget.contains(e.relatedTarget as Node)) return;
                      load.leave(key);
                      if (target === key) setTarget(null);
                    }}
                    onDrop={(e) => dropInto(e, f?.id ?? null)}
                    aria-current={last ? 'page' : undefined}
                  >
                    {f ? (
                      <>
                        <span className="dot" style={{ background: f.color }} /> <span className="fx-crumb-name">{f.name}</span>
                      </>
                    ) : (
                      <span className="fx-crumb-name">{top}</span>
                    )}
                  </button>
                </span>
              );
            })}
          </nav>
        </div>
        <label className="fx-search">
          <Icon name="search" size={13} stroke={2.2} />
          <input placeholder="Search all files" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === 'Escape' && setQ('')} />
        </label>
        <div className="fx-tools">
          <select className="fx-sort" value={sort} onChange={(e) => setUi('fx.sort', e.target.value)} aria-label="Sort by">
            {SORTS.map((s) => (
              <option key={s.id} value={s.id}>
                {s.label}
              </option>
            ))}
          </select>
          <div className="seg bin-views" role="group" aria-label="View">
            {VIEWS.map((v) => (
              <button key={v.id} className={`tb-seg ${view === v.id ? 'on' : ''}`} title={v.label} aria-label={v.label} aria-pressed={view === v.id} onClick={() => setUi('fx.view', v.id)}>
                <ViewIcon v={v.id} />
              </button>
            ))}
          </div>
          <button
            className="fx-add"
            title={`Add to ${crumbs.length ? crumbs[crumbs.length - 1].name : 'the Library'}`}
            aria-label="New folder, page or notebook, or import files"
            aria-haspopup="menu"
            onClick={(e) => {
              const r = e.currentTarget.getBoundingClientRect();
              setMenu({ x: r.right - 200, y: r.bottom + 6, items: addItems() });
            }}
          >
            <Icon name="plus" size={16} stroke={2.4} />
          </button>
        </div>
      </div>

      {!q && favs.length > 0 && (
        <div className="fx-favs">
          <button className="fx-favs-head" onClick={() => setUi('fx.favs', favsShut ? '' : 'shut')} aria-expanded={!favsShut}>
            <span className={`tr-caret ${favsShut ? '' : 'open'}`}>
              <Icon name="chevronRight" size={11} stroke={2.4} />
            </span>
            Favourites <span className="muted">{favs.length}</span>
          </button>
          {!favsShut && (
            <div className="fx-grid grid">
              {favs.map((en) => (
                <div
                  key={en.key}
                  className="fx-tile fx-fav"
                  role="button"
                  tabIndex={0}
                  draggable
                  onDragStart={(e) => {
                    e.dataTransfer.setData(en.kind === 'folder' ? FOLDER_MIME : ITEM_MIME, en.id);
                    showGhost(e, en);
                  }}
                  onClick={() => open(en)}
                  onKeyDown={(e) => e.key === 'Enter' && open(en)}
                  onContextMenu={(e) => favMenu(e, en)}
                >
                  {icon(en, 18)}
                  <div className="fx-tile-text">
                    <span className="fx-name" title={en.name}>
                      {en.name}
                    </span>
                  </div>
                  {starButton(en)}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      <div
        ref={box}
        className={`fx-body ${view} ${target === 'here' ? 'drop' : ''}`}
        tabIndex={0}
        role="listbox"
        aria-multiselectable="true"
        aria-label={q ? 'Search results' : crumbs.length ? crumbs[crumbs.length - 1].name : 'Library'}
        onKeyDown={keys}
        onClick={() => !renaming && setSel(new Set())}
        onContextMenu={backMenu}
      >
        {!list.length ? (
          <div className="fx-empty">
            <Icon name={q ? 'search' : 'folder'} size={28} stroke={1.4} />
            <p>{q ? `Nothing in the Library matches “${q}”.` : folderId ? 'This folder is empty. Drop files here or use the + above.' : 'No files yet. Drop files here or import them.'}</p>
          </div>
        ) : view === 'list' ? (
          <div className="fx-list">
            <div className="fx-row fx-th" role="presentation">
              {(['name', 'kind', 'date'] as const).map((id) => SORTS.find((s) => s.id === id)!).map((s) => (
                <button key={s.id} className={`fx-col c-${s.id} ${sort === s.id ? 'on' : ''}`} onClick={(e) => (e.stopPropagation(), setUi('fx.sort', s.id))}>
                  {s.label}
                </button>
              ))}
              <span />
            </div>
            {list.map((en) => (
              <div key={en.key} className={cls(en, 'fx-row')} {...common(en)}>
                <span className="fx-col c-name">
                  {icon(en, 19, true)}
                  {nameOf(en)}
                  {en.where && <span className="fx-where">{en.where}</span>}
                </span>
                <span className="fx-col c-kind">{en.what}</span>
                <span className="fx-col c-date">{en.date ? timeAgo(en.date) : ''}</span>
                {starButton(en)}
              </div>
            ))}
          </div>
        ) : (
          <div className={`fx-grid ${view}`}>
            {list.map((en) => (
              <div key={en.key} className={cls(en, 'fx-tile')} {...common(en)}>
                <div className="fx-thumb">
                  {en.kind === 'folder' ? <FolderShape data={data} folder={en.folder!} pages={view === 'large'} /> : view === 'large' ? <DocumentShape item={en.item!} /> : <SheetShape item={en.item!} bold={bold} />}
                </div>
                <div className="fx-tile-text">
                  {nameOf(en)}
                  {(en.where || en.kind === 'item') && <span className="fx-sub">{en.where ?? timeAgo(en.date)}</span>}
                </div>
                {starButton(en)}
              </div>
            ))}
          </div>
        )}
      </div>

      {selected.length > 1 && (
        <div className="fx-selbar" role="toolbar" aria-label="Selection">
          <span>{selected.length} selected</span>
          <button className="btn small" onClick={(e) => setMoving({ at: e.currentTarget.getBoundingClientRect(), p: picked })}>
            <Icon name="folder" size={13} /> Move to…
          </button>
          <button className="btn small" onClick={() => doCopy(picked, folderId)}>
            <Icon name="copy" size={13} /> Duplicate
          </button>
          <button className="btn small" onClick={() => openBundleExport(picked)}>
            <Icon name="download" size={13} /> Export…
          </button>
          <button className="btn small danger-text" onClick={() => void askDelete(picked)}>
            <Icon name="trash" size={13} /> Delete
          </button>
          <button className="btn ghost small" onClick={() => setSel(new Set())}>
            Clear
          </button>
        </div>
      )}

      {dragged &&
        createPortal(
          <div ref={ghost} className="fx-ghost" aria-hidden>
            {icon(dragged.en, 18)}
            <span>{dragged.en.name}</span>
            {dragged.more > 0 && <b>+{dragged.more}</b>}
          </div>,
          document.body,
        )}

      {menu && <ContextMenu {...menu} onClose={() => setMenu(null)} />}
      {moving && (
        <Popover at={moving.at} onClose={() => setMoving(null)}>
          <p className="fp-k">Move {things(count(moving.p))} to</p>
          <FolderList
            space="library"
            value={folderId}
            noneLabel="Library (top level)"
            onPick={(id) => {
              doMove(moving.p, id);
              setMoving(null);
              focusBox();
            }}
          />
        </Popover>
      )}
    </section>
  );
}
