/*
 * The file navigator from slide 3: search field, nested folders with their files, unsorted files. Used by the Library
 * (space 'library') and by Pages (space 'pages', with Pinned and Temporary on top) — the two never share documents.
 *
 * - Collapses to a slim bar (17 px), or "Auto minimize" (LiquidNav): the bar stretches out while pointed at.
 * - Folders nest: "Folder" creates one inside the selected folder, folders can be dragged into folders.
 * - Files and folders: drag to move, double-click / F2 renames, Delete / ⌫ or the trash button asks, then moves to the Bin,
 *   right-click for Open, Rename, Move to…, Pin, Copy to Library, Delete.
 */
import { useEffect, useMemo, useState, type CSSProperties, type DragEvent, type KeyboardEvent, type MouseEvent as RMouseEvent } from 'react';
import { NATIVE } from '../native/platform';
import { usePhone } from '../native/PhoneShell';
import type { Folder, Item } from '../types';
import { useStore, useUi } from '../store';
import { useNav } from '../nav';
import { useWorkspace } from '../workspace';
import { createFolder, createNote, deleteFolder, deleteItem } from '../lib/actions';
import { FOLDER_MIME, moveEntries, PICK_MIME, REVEAL_EVENT, setsStay, trail, type Picked } from '../lib/explorer';
import { DECK_COLORS } from '../lib/palette';
import { copyToLibrary, inLibrary, inPages, leftLabel } from '../lib/spaces';
import { shortName, softName } from '../lib/bold';
import { Icon, itemIcon } from './Icon';
import { ITEM_MIME } from './WindowManager';
import { LiquidNav } from './LiquidNav';
import { ContextMenu, FolderList, NewPagePop, Popover, type MenuItem, type Space } from './FolderPicker';
import { openImport } from './ImportDialog';
import { NewFileMenu, newLibraryPage } from './NewFileMenu';
import { toast } from './Toast';
import { COLLECTION_EVENT, showCollection } from './notes/Collections';
import { focusTitle } from './notes/NoteEditor';
import { confirmDialog } from './Confirm';
import { pickNote, useNoteSelection } from './notes/Selection';
import { openNoteImport } from './notes/ImportNotes';
import { usePinDrag } from './notes/PinDrag';
import { isNote, renameNote, sortPinned } from '../lib/notes';



/** `floating`: the panel over the document on the iPad (native/FilesFloat.tsx), with one + for everything new; `onOpened` = a file was opened
 *  `embedded`: only the tree, inside the one sidebar of designs B and C (BoldShell.tsx, SideShell.tsx) — that one has the search, New and hiding */
export function Navigator({ space = 'library', embedded = false, floating = false, onOpened }: { space?: Space; embedded?: boolean; floating?: boolean; onOpened?: () => void }) {
  const { data, update } = useStore();
  const { ui, setUi } = useUi();
  const nav = useNav();
  const { ws } = useWorkspace();
  const [q, setQ] = useState('');
  // the shown collection lives in sessionStorage: re-render when it changes, so "All notes" shows / hides
  const [, setShownColl] = useState('');
  useEffect(() => {
    const on = (e: Event) => setShownColl((e as CustomEvent<string>).detail ?? '');
    window.addEventListener(COLLECTION_EVENT, on);
    return () => window.removeEventListener(COLLECTION_EVENT, on);
  }, []);
  const [selFolder, setSelFolder] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [newPage, setNewPage] = useState<DOMRect | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null);
  const [moving, setMoving] = useState<{ at: DOMRect; kind: 'item' | 'folder'; id: string } | null>(null);
  const [copying, setCopying] = useState<{ at: DOMRect; id: string } | null>(null);
  const isPages = space === 'pages';
  // Notes: ⌘-click / ⇧-click picks several notes (the bar at the bottom acts on them, notes/Selection.tsx)
  const sel = useNoteSelection();
  const prefix = isPages ? 'pnav' : 'nav';
  // the iPhone shows the navigator as a full screen list (or not at all): there is nothing to collapse it into
  const phone = usePhone();
  const collapsed = ui[`${prefix}.collapsed`] === '1' && !phone && !floating;
  const open = useMemo(() => new Set((ui[`${prefix}.open`] ?? '').split(',').filter(Boolean)), [ui, prefix]);
  const toggle = (id: string, force?: boolean) => {
    const s = new Set(open);
    if (force ?? !s.has(id)) s.add(id);
    else s.delete(id);
    setUi(`${prefix}.open`, [...s].join(','));
  };

  // a tab clicked in the Library (or "Show in navigator"): fold open the folders down to that file and scroll to it
  const [flash, setFlash] = useState<string | null>(null);
  useEffect(() => {
    if (isPages) return;
    const on = (e: Event) => {
      const { id, open: show } = (e as CustomEvent<{ id: string; open: boolean }>).detail;
      const item = data.items.find((i) => i.id === id);
      const folder = item ? undefined : data.folders.find((f) => f.id === id);
      if (folder ? !inLibrary(folder) : !item || !inLibrary(item)) return;
      const s = new Set(open);
      const before = s.size;
      for (const f of trail(data, folder ? id : item!.folderId)) s.add(f.id);
      if (s.size !== before) setUi(`${prefix}.open`, [...s].join(','));
      if (show && collapsed) setUi(`${prefix}.collapsed`, '0');
      setQ('');
      setFlash(id);
      window.setTimeout(() => document.querySelector(`.navigator [data-id="${CSS.escape(id)}"]`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }), 80);
      window.setTimeout(() => setFlash((f) => (f === id ? null : f)), 1500);
    };
    window.addEventListener(REVEAL_EVENT, on);
    return () => window.removeEventListener(REVEAL_EVENT, on);
  });

  // the item shown in the focused window (Library) or the open page (Pages) is highlighted
  const activeItem = useMemo(() => {
    if (isPages) return nav.pageId;
    if (embedded && nav.page !== 'library') return undefined;
    const groups = [ws.root, ...ws.floats.map((f) => f.group)];
    const find = (n: typeof ws.root): string | undefined => {
      if (!n) return undefined;
      if (n.type === 'group') return n.id === ws.focus ? n.tabs.find((t) => t.id === n.active && t.kind === 'item')?.ref : undefined;
      return find(n.a) ?? find(n.b);
    };
    for (const g of groups) {
      const r = find(g);
      if (r) return r;
    }
    return undefined;
  }, [ws, isPages, nav.pageId, nav.page, embedded]);

  const mine = isPages ? inPages : inLibrary;
  const items = data.items.filter(mine);
  const pinDrag = usePinDrag(isPages ? sortPinned(items).map((i) => i.id) : [], 'y');
  const folders = data.folders.filter(mine);
  const query = q.trim().toLowerCase();
  const hits = query ? items.filter((i) => i.title.toLowerCase().includes(query) || (i.kind === 'note' && i.content?.toLowerCase().includes(query))) : [];

  const children = (parent: string | null) => folders.filter((f) => f.parentId === parent).sort((a, b) => a.name.localeCompare(b.name));
  const itemsIn = (folderId: string | null) =>
    items.filter((i) => i.folderId === folderId).sort((a, b) => (isPages ? (b.updatedAt ?? 0) - (a.updatedAt ?? 0) : a.title.localeCompare(b.title)));
  const countIn = (folderId: string): number => itemsIn(folderId).length + children(folderId).reduce((n, f) => n + countIn(f.id), 0);
  const isInside = (folderId: string | null, ancestor: string): boolean => {
    let cur = folderId;
    while (cur) {
      if (cur === ancestor) return true;
      cur = folders.find((f) => f.id === cur)?.parentId ?? null;
    }
    return false;
  };

  const moveItem = (id: string, folderId: string | null) => update((d) => ({ ...d, items: d.items.map((i) => (i.id === id ? { ...i, folderId, updatedAt: Date.now() } : i)) }));
  const moveFolder = (id: string, parentId: string | null) => {
    if (parentId && (parentId === id || isInside(parentId, id))) return toast('A folder can’t go inside itself');
    update((d) => ({ ...d, folders: d.folders.map((f) => (f.id === id ? { ...f, parentId } : f)) }));
    if (parentId) toggle(parentId, true);
  };
  const dropOn = (e: DragEvent, folderId: string | null) => {
    const item = e.dataTransfer.getData(ITEM_MIME);
    const folder = e.dataTransfer.getData(FOLDER_MIME);
    const pick = e.dataTransfer.getData(PICK_MIME);
    if (pick && !isPages) {
      // several files / folders dragged from the Library's file explorer
      e.preventDefault();
      e.stopPropagation();
      try {
        const p = JSON.parse(pick) as Picked;
        update((d) => moveEntries(d, p, folderId).data);
        if (folderId) toggle(folderId, true);
      } catch {
        /* not ours */
      }
    } else if (item && items.some((i) => i.id === item)) {
      e.preventDefault();
      e.stopPropagation();
      moveItem(item, folderId);
    } else if (folder) {
      e.preventDefault();
      e.stopPropagation();
      moveFolder(folder, folderId);
    }
  };
  const canDrop = (e: DragEvent) => {
    if (e.dataTransfer.types.includes(ITEM_MIME) || e.dataTransfer.types.includes(FOLDER_MIME) || (!isPages && e.dataTransfer.types.includes(PICK_MIME))) e.preventDefault();
  };

  const openIt = (i: Item) => {
    if (isPages) nav.openPage(i.id);
    else nav.openItem(i.id);
    onOpened?.();
  };
  const createPage = (title: string, folderId: string | null) => {
    if (!isPages && !title) {
      if (folderId) toggle(folderId, true);
      return void newLibraryPage(update, nav, folderId);
    }
    const id = createNote(update, { title: title || undefined, folderId, space: isPages ? 'pages' : undefined });
    if (folderId) toggle(folderId, true);
    if (isPages) nav.openPage(id);
    else nav.openItem(id);
  };
  const newFolder = (parent: string | null) => {
    const id = createFolder(update, isPages ? 'New collection' : 'New folder', parent, DECK_COLORS[folders.length % DECK_COLORS.length], isPages ? 'pages' : undefined);
    if (parent) toggle(parent, true);
    setSelFolder(id);
    setRenaming(id);
  };
  // deleting from the navigator always asks first (it still goes to the Bin, with Undo)
  const [asking, setAsking] = useState(false);
  const ask = async (a: Parameters<typeof confirmDialog>[0]) => {
    setAsking(true);
    const ok = await confirmDialog(a);
    setAsking(false);
    return ok;
  };
  const askDeleteItem = async (i: Item) => {
    const ok = await ask({
      title: `Delete “${i.title}”?`,
      body: `It moves to the Bin, where it stays for 14 days.`,
      ok: 'Delete',
      danger: true,
    });
    if (ok) deleteItem(update, i.id, i.title);
  };
  const askDeleteFolder = async (f: Folder) => {
    const n = countIn(f.id);
    const ok = await ask({
      title: `Delete the folder “${f.name}”?`,
      body: (n ? `Everything inside (${n} file${n === 1 ? '' : 's'}) moves to the Bin with it, for 14 days.` : 'It moves to the Bin, where it stays for 14 days.') + setsStay(data, [f.id]),
      ok: 'Delete',
      danger: true,
    });
    if (ok) deleteFolder(update, f.id, f.name);
  };
  const setItem = (id: string, patch: Partial<Item>) => update((d) => ({ ...d, items: d.items.map((i) => (i.id === id ? { ...i, ...patch } : i)) }));

  const itemMenu = (e: RMouseEvent, i: Item) => {
    e.preventDefault();
    const at = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const list: MenuItem[] = [{ label: 'Open', icon: 'page', run: () => openIt(i) }];
    if (!isPages) list.push({ label: 'Open beside', icon: 'splitRight', run: () => nav.openItem(i.id, undefined, 'right') });
    list.push({ label: 'Rename', icon: 'edit', run: () => setRenaming(i.id) }, { label: isPages ? (i.folderId ? 'Change collection…' : 'Move to collection…') : 'Move to…', icon: 'folder', run: () => setMoving({ at, kind: 'item', id: i.id }) });
    if (isPages) {
      list.push({ label: i.pinned ? 'Unpin' : 'Pin', icon: 'pin', run: () => setItem(i.id, { pinned: !i.pinned }) });
      list.push({ label: 'Copy to Library…', icon: 'copy', run: () => setCopying({ at, id: i.id }) });
    }
    list.push({ label: 'Delete', icon: 'trash', danger: true, run: () => void askDeleteItem(i) });
    setMenu({ x: e.clientX, y: e.clientY, items: list });
  };
  const folderMenu = (e: RMouseEvent, f: Folder) => {
    e.preventDefault();
    const at = (e.currentTarget as HTMLElement).getBoundingClientRect();
    setMenu({
      x: e.clientX,
      y: e.clientY,
      items: [
        { label: isPages ? 'New page here' : 'New file here', icon: 'plus', run: () => createPage('', f.id) },
        { label: 'New folder inside', icon: 'folderPlus', run: () => newFolder(f.id) },
        { label: 'Rename', icon: 'edit', run: () => setRenaming(f.id) },
        { label: 'Move to…', icon: 'folder', run: () => setMoving({ at, kind: 'folder', id: f.id }) },
        { label: 'Delete folder', icon: 'trash', danger: true, run: () => void askDeleteFolder(f) },
      ],
    });
  };
  const rowKeys = (e: KeyboardEvent, del: () => void, rename: () => void, enter: () => void) => {
    if ((e.target as HTMLElement).tagName === 'INPUT') return;
    if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault();
      del();
    } else if (e.key === 'F2') {
      e.preventDefault();
      rename();
    } else if (e.key === 'Enter') {
      e.preventDefault();
      enter();
    }
  };

  // static: open / closed with the button; hover: the slim bar stretches into the navigator while pointed at
  if (embedded) return full('embedded');
  if (floating) return full('floating');
  const hoverMode = ui[`${prefix}.mode`] === 'hover' && !NATIVE; // touch screens have no hover
  const busy = asking || !!renaming || !!newPage || !!menu || !!moving || !!copying;
  if (hoverMode) return <LiquidNav hold={busy}>{full('overlay')}</LiquidNav>;
  if (collapsed)
    return (
      <button className="navigator slim" onClick={() => setUi(`${prefix}.collapsed`, '0')} aria-label={isPages ? 'Show the notes sidebar' : 'Show the files sidebar'} title="Open the navigator">
        <Icon name={NATIVE ? 'sidebar' : 'chevronRight'} size={NATIVE ? 20 : 12} stroke={NATIVE ? 1.9 : 2.4} />
      </button>
    );
  return full('');

  function renameInput(value: string, save: (v: string) => void) {
    return (
      <input
        autoFocus
        className="tr-rename"
        defaultValue={value}
        onFocus={(e) => e.target.select()}
        onClick={(e) => e.stopPropagation()}
        onBlur={(e) => {
          const v = e.target.value.trim();
          if (v) save(v);
          setRenaming(null);
        }}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
          if (e.key === 'Escape') setRenaming(null);
        }}
      />
    );
  }

  function renderItem(i: Item, depth: number, pin?: ReturnType<typeof usePinDrag>) {
    return (
      <div
        key={i.id}
        data-id={i.id}
        data-pin={pin ? i.id : undefined}
        className={`tr file ${activeItem === i.id ? 'on' : ''} ${flash === i.id ? 'flash' : ''} ${isPages && sel.has(i.id) ? 'ns-on' : ''} ${isPages && depth ? 'in-coll' : ''} ${pin ? `pin-row ${pin.cls(i.id)}` : ''}`}
        style={{ '--d': depth, paddingLeft: 10 + depth * (isPages ? 26 : 16), ...(isPages && depth ? { '--guide': `${10 + (depth - 1) * 16 + 5}px` } : {}) } as CSSProperties}
        data-nid={isPages ? i.id : undefined}
        data-soft={softName(i.title)}
        tabIndex={0}
        draggable
        onDragStart={(e) => {
          if (pin) return pin.start(e, i.id);
          e.dataTransfer.setData(ITEM_MIME, i.id);
          e.dataTransfer.effectAllowed = 'copyMove';
        }}
        onClick={(e) => {
          if (isPages) {
            // the notes in the order they show in the sidebar, for ⇧-click ranges
            const order = Array.from(e.currentTarget.closest('.nav-tree')?.querySelectorAll<HTMLElement>('[data-nid]') ?? []).map((el) => el.dataset.nid!);
            if (pickNote(e, i.id, order)) return;
          }
          openIt(i);
        }}
        onDoubleClick={() => setRenaming(i.id)}
        onContextMenu={(e) => itemMenu(e, i)}
        onKeyDown={(e) => rowKeys(e, () => void askDeleteItem(i), () => setRenaming(i.id), () => openIt(i))}
        title={i.title}
      >
        <Icon name={i.pinned ? 'pin' : itemIcon(i.kind)} size={14} />
        {renaming === i.id ? renameInput(i.title, (v) => v !== i.title && setItem(i.id, { ...(isNote(i) ? renameNote(i, v) : { title: v }), updatedAt: Date.now() })) : <span className="tr-label">{i.title}</span>}
        {i.expiresAt && (
          <span className="tr-temp" title={`Temporary — goes to the Bin ${leftLabel(i.expiresAt)}`}>
            <Icon name="clock" size={12} />
          </span>
        )}
        <button
          className="tr-x"
          aria-label={`Delete ${i.title}`}
          title="Move to the Bin (⌫)"
          onClick={(e) => {
            e.stopPropagation();
            void askDeleteItem(i);
          }}
        >
          <Icon name="trash" size={13} />
        </button>
      </div>
    );
  }

  function renderFolder(f: Folder, depth: number) {
    const isOpen = open.has(f.id) || !!query;
    return (
      <div key={f.id}>
        <div
          data-id={f.id}
          data-short={depth ? undefined : shortName(f.name)}
          data-soft={depth ? shortName(f.name) : undefined}
          className={`tr folder ${selFolder === f.id ? 'sel' : ''} ${flash === f.id ? 'flash' : ''}`}
          style={{ '--d': depth, paddingLeft: 10 + depth * 16 } as CSSProperties}
          tabIndex={0}
          draggable={renaming !== f.id}
          onDragStart={(e) => {
            e.dataTransfer.setData(FOLDER_MIME, f.id);
            e.dataTransfer.effectAllowed = 'move';
          }}
          onClick={(e) => {
            setSelFolder(f.id);
            // Notes: a click goes straight to the collection's own view, only the arrow folds it open here
            if (isPages && !(e.target as HTMLElement).closest('.tr-caret')) {
              sessionStorage.setItem('mystudy/collection', f.id);
              nav.openPage('');
              showCollection(f.id);
            } else toggle(f.id);
          }}
          onDoubleClick={() => setRenaming(f.id)}
          onContextMenu={(e) => folderMenu(e, f)}
          onKeyDown={(e) => rowKeys(e, () => void askDeleteFolder(f), () => setRenaming(f.id), () => toggle(f.id))}
          onDragOver={canDrop}
          onDrop={(e) => dropOn(e, f.id)}
        >
          <span className={`tr-caret ${isOpen ? 'open' : ''}`}>
            <Icon name="chevronRight" size={11} stroke={2.4} />
          </span>
          <span className="dot" style={{ background: f.color }} />
          {renaming === f.id ? (
            renameInput(f.name, (v) => update((d) => ({ ...d, folders: d.folders.map((x) => (x.id === f.id ? { ...x, name: v } : x)) })))
          ) : (
            <span className="tr-label">{f.name}</span>
          )}
          <span className="tr-count">{countIn(f.id)}</span>
          <button
            className="tr-x"
            aria-label={`Delete folder ${f.name}`}
            title="Move to the Bin (⌫)"
            onClick={(e) => {
              e.stopPropagation();
              void askDeleteFolder(f);
            }}
          >
            <Icon name="trash" size={13} />
          </button>
        </div>
        {isOpen && (
          <>
            {children(f.id).map((c) => renderFolder(c, depth + 1))}
            {itemsIn(f.id).map((i) => renderItem(i, depth + 1))}
          </>
        )}
      </div>
    );
  }

  /** section headings: capitals in the navigator, normal type in the one sidebar */
  function head(label: string) {
    return embedded ? label.charAt(0) + label.slice(1).toLowerCase() : label;
  }

  /** embedded: new file, new folder and import sit beside the first heading */
  function headTools() {
    if (!embedded) return null;
    return (
      <span className="os-tools">
        {!isPages && (
          <button onClick={(e) => setNewPage(e.currentTarget.getBoundingClientRect())} aria-label="New file" title="New file">
            <Icon name="plus" size={15} />
          </button>
        )}
        <button onClick={() => newFolder(selFolder)} aria-label={isPages ? 'New collection' : 'New folder'} title={isPages ? 'New collection' : selFolder ? 'New folder inside the selected folder' : 'New folder'}>
          <Icon name="folderPlus" size={15} />
        </button>
        <button onClick={() => (isPages ? openNoteImport({ collectionId: selFolder }) : openImport({ folderId: selFolder }))} aria-label="Import" title="Import">
          <Icon name="upload" size={14} />
        </button>
      </span>
    );
  }

  function full(extra: string) {
    const hoverMode = !embedded && ui[`${prefix}.mode`] === 'hover' && !NATIVE;
    const pinned = isPages ? sortPinned(items) : [];
    const temp = isPages ? items.filter((i) => i.expiresAt && !i.pinned).sort((a, b) => a.expiresAt! - b.expiresAt!) : [];
    // pages without a folder that are already listed under Pinned / Temporary aren't repeated
    const loose = itemsIn(null).filter((i) => !i.pinned && !i.expiresAt);
    return (
      <aside
        className={`navigator ${extra} ${isPages ? 'pages-nav' : ''}`}
        onDragOver={(e) => e.dataTransfer.types.includes('Files') && e.preventDefault()}
        onDrop={(e) => {
          if (!e.dataTransfer.files.length) return;
          e.preventDefault();
          // Notes: dropped Markdown / text / HTML files become notes (in the selected collection)
          if (isPages) openNoteImport({ collectionId: selFolder, files: Array.from(e.dataTransfer.files) });
          else openImport({ folderId: selFolder, dropped: e.dataTransfer });
        }}
      >
        {!embedded && (
        <>
        <div className="nav-top">
          <label className="nav-search">
            <Icon name="search" size={14} stroke={2.2} />
            <input placeholder={isPages ? 'Find a note' : 'Find a file or page'} value={q} onChange={(e) => setQ(e.target.value)} />
          </label>
          {floating && (
            <button className="ff-new" onClick={(e) => setNewPage(e.currentTarget.getBoundingClientRect())} aria-label="New file, folder or import" title="New">
              <Icon name="plus" size={20} stroke={2.2} />
            </button>
          )}
          {!hoverMode && !phone && !floating && (
            <button className="nav-collapse" onClick={() => setUi(`${prefix}.collapsed`, '1')} aria-label="Collapse the navigator" title="Collapse">
              <Icon name="chevronLeft" size={14} stroke={2.2} />
            </button>
          )}
        </div>
        {!floating && <div className="nav-actions">
          <button
            onClick={(e) => {
              // Notes: a new note opens straight away, the title typed first becomes its name; a collection can be
              // chosen later in the note's top bar
              if (isPages) {
                const id = createNote(update, { space: 'pages' });
                focusTitle(id);
                nav.openPage(id);
              } else setNewPage(e.currentTarget.getBoundingClientRect());
            }}
          >
            <Icon name="plus" size={14} /> {isPages ? 'Note' : 'File'}
          </button>
          <button onClick={() => newFolder(selFolder)} title={selFolder ? 'New folder inside the selected folder' : 'New folder'}>
            <Icon name="folder" size={14} /> {isPages ? 'Collection' : 'Folder'}
          </button>
          <button onClick={() => (isPages ? openNoteImport({ collectionId: selFolder }) : openImport({ folderId: selFolder }))} title={isPages ? 'Import Markdown, text or HTML files as notes' : undefined}>
            <Icon name="upload" size={14} /> Import
          </button>
        </div>}
        </>
        )}
        <div
          className="nav-tree"
          onClick={(e) => e.target === e.currentTarget && setSelFolder(null)}
          onDragOver={canDrop}
          onDrop={(e) => dropOn(e, null)}
        >
          {query ? (
            <>
              <p className="k">RESULTS</p>
              {hits.length ? hits.map((i) => renderItem(i, 0)) : <p className="nav-none">Nothing matches “{q}”.</p>}
            </>
          ) : (
            <>
              {isPages && !embedded && !(nav.page === 'pages' && !nav.pageId && !sessionStorage.getItem('mystudy/collection')) && (
                <button
                  className="nav-back"
                  onClick={() => {
                    showCollection('');
                    nav.openPage('');
                  }}
                >
                  <Icon name="chevronLeft" size={13} stroke={2.2} /> All notes
                </button>
              )}
              {pinned.length > 0 && (
                <>
                  <p className="k">{head('PINNED')}</p>
                  {/* its own list: dragging here only reorders the pins, the notes stay in their collections */}
                  <div className="nav-pins" {...pinDrag.box}>
                    {pinned.map((i) => renderItem(i, 0, pinDrag))}
                  </div>
                </>
              )}
              {temp.length > 0 && (
                <>
                  <p className="k">{head('TEMPORARY')}</p>
                  {temp.map((i) => renderItem(i, 0))}
                </>
              )}
              {(folders.length > 0 || embedded) && (
                <p className="k">
                  {head(isPages ? 'COLLECTIONS' : embedded ? 'FILES' : 'FOLDERS')}
                  {headTools()}
                </p>
              )}
              {children(null).map((f) => renderFolder(f, 0))}
              <div className="nav-unsorted" onClick={() => setSelFolder(null)}>
                {loose.length > 0 && (isPages || !embedded) && <p className="k">{head(isPages ? 'NOTES' : 'UNSORTED')}</p>}
                {loose.map((i) => renderItem(i, 0))}
              </div>
              {!folders.length && !items.length && <p className="nav-none">{isPages ? 'No notes yet.' : 'No files yet. Import or drop files here.'}</p>}
            </>
          )}
        </div>
        {/* touch screens have no hover, so no "Auto minimize" there */}
        {!NATIVE && !embedded && (
        <div className="nav-foot">
          <button
            className="nav-mode"
            onClick={() => {
              setUi(`${prefix}.mode`, hoverMode ? 'static' : 'hover');
              setUi(`${prefix}.collapsed`, '0');
            }}
            title={hoverMode ? 'Now: opens when you point at it. Click to keep it open.' : 'Now: stays open. Click to minimize it automatically (it opens when you point at it).'}
          >
            <span className={`nm-switch ${hoverMode ? 'on' : ''}`} aria-hidden="true" />
            Auto minimize
          </button>
        </div>
        )}
        {newPage &&
          (isPages ? (
            <NewPagePop at={newPage} space={space} folderId={selFolder} onClose={() => setNewPage(null)} onCreate={createPage} />
          ) : (
            <NewFileMenu at={newPage} folderId={selFolder} onClose={() => setNewPage(null)} onFolder={floating ? () => newFolder(selFolder) : undefined} onMade={onOpened} />
          ))}
        {menu && <ContextMenu {...menu} onClose={() => setMenu(null)} />}
        {moving && (
          <Popover at={moving.at} onClose={() => setMoving(null)}>
            <p className="fp-k">Move to</p>
            <FolderList
              space={space}
              value={moving.kind === 'item' ? (items.find((i) => i.id === moving.id)?.folderId ?? null) : (folders.find((f) => f.id === moving.id)?.parentId ?? null)}
              noneLabel={moving.kind === 'folder' ? 'Top level' : undefined}
              onPick={(id) => {
                if (moving.kind === 'item') moveItem(moving.id, id);
                else moveFolder(moving.id, id);
                setMoving(null);
              }}
            />
          </Popover>
        )}
        {copying && (
          <Popover at={copying.at} onClose={() => setCopying(null)}>
            <p className="fp-k">Copy to which Library folder?</p>
            <FolderList
              space="library"
              value={null}
              onPick={(id) => {
                const src = items.find((i) => i.id === copying.id);
                update((d) => copyToLibrary(d, copying.id, id).data);
                setCopying(null);
                toast(`A copy of “${src?.title ?? 'the page'}” is in the Library`);
              }}
            />
          </Popover>
        )}
      </aside>
    );
  }
}
