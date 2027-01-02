/*
 * Notes (module id stays 'pages'; Item.space = 'pages'): a notes section of its own, separate from the Library.
 * Left: the navigator for notes (collections, Pinned, Temporary). Right: the Notes screen, a collection, or the open note.
 *
 * - The Notes screen starts with a "New note" box: click it and it flows open (liquid) to a writing area; typing makes it
 *   a note, deleting everything again uncreates it (nothing goes to the Bin), clicking away while empty folds it back.
 * - Pinned, Temporary and Latest notes follow, then the collections as fanned stacks (components/notes/Collections).
 * - A note is always in edit mode (components/notes/NoteEditor); "Share" moves it to the Library, copies, exports or
 *   sends it. ⌘P anywhere makes a quick note (components/notes/QuickNote).
 */
import { linkPlaces } from '../lib/links';
import { useMemo, useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import type { Folder, Item } from '../types';
import { useStore, useUi } from '../store';
import { useNav } from '../nav';
import { Navigator } from '../components/Navigator';
import { resolveWiki } from '../components/WindowManager';
import { RichEditor, pasteIntoTitle, type RichApi } from '../components/RichEditor';
import { Icon } from '../components/Icon';
import { Popover } from '../components/FolderPicker';
import { toast } from '../components/Toast';
import { deleteFolder, deleteItem, timeAgo } from '../lib/actions';
import { leftLabel, TEMP_CHOICES } from '../lib/spaces';
import { useOneSidebar } from '../lib/oneSidebar';
import { uid } from '../lib/ids';
import { COLLECTION_COLORS, isCollection, isEmptyNote, isNote, newNote, notesIn, snippet, sortPinned, storeImage, titleFrom, uncreate, UNTITLED } from '../lib/notes';
import { jumpToTitle, NoteEditor } from '../components/notes/NoteEditor';
import type { BarItem } from '../components/ToolBox';
import { ShareMenu } from '../components/notes/ShareMenu';
import { COLLECTION_EVENT, CollectionStack, NoteTiles, ViewSwitch, viewOf } from '../components/notes/Collections';
import { useNoteMenu } from '../components/notes/NoteMenu';
import { confirmNote } from '../components/notes/Confirm';
import { FRESH_EVENT } from '../components/notes/QuickNote';
import { OverlayScroll } from '../components/notes/OverlayScroll';
import { FormatIsland } from '../components/notes/FormatIsland';
import { usePinDrag } from '../components/notes/PinDrag';
import { ShelfBox, ShelfHead, ShelfKnob, useShelf } from '../components/notes/Shelf';
import { ITEM_MIME } from '../components/WindowManager';
import { MOD } from '../components/Search';
import { pickNote, SelectButton, SelectMark, useNoteSelection } from '../components/notes/Selection';
import { usePageDrop } from '../components/notes/PageDrop';
import { openSettings } from '../lib/commands';
import { NotesPrefsRows } from '../components/notes/NotesPrefs';
import { notesPrefs } from '../lib/homePrefs';
import { SideDoc, type Beside } from '../components/DocLinks';
import { DocLinkCtx, linksSplit, roomForTwo } from '../lib/docLinks';
import { usePhone } from '../native/PhoneShell';
import { PhoneNotes } from '../native/PhoneNotes';
import '../styles/notes.css';

const SS = 'mystudy/collection';

export function PagesPage({ preview }: { preview?: boolean }) {
  const { data } = useStore();
  const nav = useNav();
  const item = nav.pageId ? data.items.find((i) => i.id === nav.pageId && isNote(i)) : undefined;
  const phone = usePhone();
  const one = useOneSidebar();
  // the iPhone: one screen at a time, its own Notes screen (native/PhoneNotes.tsx) or the open note
  if (phone && !preview)
    return (
      <div className="library pages phone-notes">
        <div className="library-main">{item ? <PageEditor item={item} /> : <PhoneNotes />}</div>
      </div>
    );
  return (
    <div className="library pages">
      {!one && <Navigator space="pages" />}
      <div className="library-main">{item && !preview ? <PageEditor item={item} /> : <NotesHome preview={preview} />}</div>
    </div>
  );
}

/** notes that are only an untouched quick-note draft don't show in lists */
const listed = (i: Item) => isNote(i) && !(i.draft && isEmptyNote(i));

/* --------------------------------------------------------------------------------------------- the open note */

function PageEditor({ item }: { item: Item }) {
  const { data, update } = useStore();
  const nav = useNav();
  const [pick, setPick] = useState<DOMRect | null>(null);
  const coll = data.folders.find((f) => f.id === item.folderId);
  const latest = useRef(item);
  latest.current = item;
  // leaving a note that has nothing in it removes it again. The id is taken when the note opens: by the time this
  // cleanup runs for a switch to another note, `latest` already holds the next one (an empty new note from "+ Note"
  // would be removed at once and the Notes screen shown instead).
  useEffect(
    () => {
      const id = item.id;
      return () => update((d) => (d.items.some((i) => i.id === id && isEmptyNote(i)) ? uncreate(d, id) : d));
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [item.id],
  );
  // moving a note out of the collection it is in asks first; putting a loose note into one doesn't
  const moveTo = async (id: string | null, name?: string) => {
    if (id === item.folderId) return;
    if (coll) {
      const to = id ? { name: name ?? data.folders.find((f) => f.id === id)?.name ?? 'the collection' } : undefined;
      const ok = await confirmNote({
        title: to ? `Move to “${to.name}”?` : `Take it out of “${coll.name}”?`,
        text: to ? `“${item.title}” leaves “${coll.name}”.` : 'The note stays in Notes, just not in a collection.',
        yes: to ? 'Move' : 'Take out',
      });
      if (!ok) return;
    }
    update((d) => ({ ...d, items: d.items.map((i) => (i.id === item.id ? { ...i, folderId: id } : i)) }));
  };
  const acts = usePageActions(item, () => nav.openPage(''));
  const back = sessionStorage.getItem(SS) ? data.folders.find((f) => f.id === sessionStorage.getItem(SS)) : undefined;
  // a document a link leads to stands beside the note (Settings → Notes); it goes when another note is opened
  const [beside, setBeside] = useState<Beside | null>(null);
  useEffect(() => setBeside(null), [item.id]);
  const two = linksSplit(data.settings.ui) && roomForTwo();
  const openDoc = (id: string, anchor?: string) => (!two || id === item.id ? nav.openItem(id, anchor) : setBeside({ itemId: id, anchor, nonce: Date.now() }));
  return (
    <DocLinkCtx.Provider value={openDoc}>
    <div className="dl-two">
    <div className="wm-group page-pane">
      <div className="page-pane-top">
        <button className="btn ghost small" onClick={() => nav.openPage('')}>
          <Icon name="chevronLeft" size={14} /> {back ? back.name : 'All notes'}
        </button>
        <button className="ne-coll" style={{ '--cc': coll?.color ?? 'transparent' } as CSSProperties} onClick={(e) => setPick(e.currentTarget.getBoundingClientRect())} title="Put the note into a collection">
          <span className="dot" />
          {coll ? coll.name : 'Add to a collection'}
          <Icon name="chevronDown" size={12} stroke={2.2} />
        </button>
        <span className="muted page-saved">
          <Icon name="check" size={12} /> Saved {timeAgo(item.updatedAt)}
        </span>
      </div>
      <NoteEditor key={item.id} item={item} actions={acts.items} />
      {acts.menus}
      {pick && <CollectionPicker at={pick} value={item.folderId} onClose={() => setPick(null)} onPick={(id, name) => void moveTo(id, name)} />}
    </div>
    {beside && <SideDoc at={beside} onOpen={openDoc} onClose={() => setBeside(null)} />}
    </div>
    </DocLinkCtx.Provider>
  );
}

/** choose (or make) the collection a note is in */
function CollectionPicker({ at, value, onPick, onClose }: { at: DOMRect; value: string | null; onPick: (id: string | null, name?: string) => void; onClose: () => void }) {
  const { data, update } = useStore();
  const [name, setName] = useState('');
  const colls = data.folders.filter(isCollection).sort((a, b) => a.name.localeCompare(b.name));
  const make = () => {
    if (!name.trim()) return;
    const id = uid('f');
    update((d) => ({ ...d, folders: [...d.folders, { id, name: name.trim(), parentId: null, color: COLLECTION_COLORS[colls.length % COLLECTION_COLORS.length], createdAt: Date.now(), space: 'pages' }] }));
    onClose();
    onPick(id, name.trim());
  };
  return (
    <Popover at={at} onClose={onClose} width={260}>
      <p className="fp-k">Collection</p>
      <div className="fp-list">
        <button className={`fp-row ${value === null ? 'on' : ''}`} onClick={() => (onClose(), onPick(null))}>
          <Icon name="x" size={13} /> None
        </button>
        {colls.map((c) => (
          <button key={c.id} className={`fp-row ${value === c.id ? 'on' : ''}`} onClick={() => (onClose(), onPick(c.id, c.name))}>
            <span className="dot" style={{ background: c.color }} /> {c.name}
          </button>
        ))}
      </div>
      <input className="fp-title" placeholder="New collection…" value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && make()} />
    </Popover>
  );
}

/** the open note's own buttons, one by one (they can be dragged, components/ToolBox.tsx), and their menus */
function usePageActions(item: Item, onGone: () => void): { items: BarItem[]; menus: ReactNode } {
  const { update } = useStore();
  const [menu, setMenu] = useState<{ kind: 'temp' | 'share'; at: DOMRect } | null>(null);
  const set = (patch: Partial<Item>) => update((d) => ({ ...d, items: d.items.map((i) => (i.id === item.id ? { ...i, ...patch } : i)) }));
  // making a note temporary asks first (it will leave by itself); the New note box on the Notes screen doesn't ask
  const makeTemp = async (ms: number, label: string) => {
    setMenu(null);
    const ok = await confirmNote({ title: 'Make this note temporary?', text: `“${item.title}” moves to the Bin by itself after ${label}. You can keep it again until then.`, yes: 'Make temporary' });
    if (ok) set({ expiresAt: Date.now() + ms });
  };
  const items: BarItem[] = [
    {
      id: 'pin',
      node: (
        <button className={`tb-btn ${item.pinned ? 'on' : ''}`} title={item.pinned ? 'Unpin' : 'Pin to the top of Notes'} aria-label="Pin" onClick={() => set({ pinned: !item.pinned })}>
          <Icon name="pin" size={15} />
        </button>
      ),
    },
    {
      id: 'temp',
      node: (
        <button
          className={`tb-btn ${item.expiresAt ? 'on temp' : ''}`}
          title={item.expiresAt ? `Temporary: goes to the Bin ${leftLabel(item.expiresAt)}` : 'Make it a temporary note'}
          aria-label="Temporary"
          onClick={(e) => setMenu({ kind: 'temp', at: e.currentTarget.getBoundingClientRect() })}
        >
          <Icon name="clock" size={15} />
        </button>
      ),
    },
    {
      id: 'share',
      node: (
        <button className="tb-btn" title="Share: move to the Library, copy, export, send" aria-label="Share" onClick={(e) => setMenu({ kind: 'share', at: e.currentTarget.getBoundingClientRect() })}>
          <Icon name="upload" size={15} />
        </button>
      ),
    },
    {
      id: 'bin',
      node: (
        <button
          className="tb-btn"
          title="Move to the Bin"
          aria-label="Delete note"
          onClick={async () => {
            if (isEmptyNote(item)) return (update((d) => uncreate(d, item.id)), onGone());
            if (!(await confirmNote({ title: `Delete “${item.title}”?`, text: 'It goes to the Bin for 14 days.', yes: 'Delete', danger: true }))) return;
            deleteItem(update, item.id, item.title);
            onGone();
          }}
        >
          <Icon name="trash" size={15} />
        </button>
      ),
    },
  ];
  const menus = (
    <>
      {menu?.kind === 'temp' && (
        <Popover at={menu.at} onClose={() => setMenu(null)} width={250}>
          <div className="ctx-menu">
            {item.expiresAt ? (
              <>
                <p className="fp-k">Goes to the Bin {leftLabel(item.expiresAt)}</p>
                <button onClick={() => (set({ expiresAt: undefined }), setMenu(null), toast('The note is permanent now'))}>
                  <Icon name="check" size={14} /> Keep it (make permanent)
                </button>
                {TEMP_CHOICES.map((c) => (
                  <button key={c.label} onClick={() => (set({ expiresAt: Math.max(item.expiresAt!, Date.now()) + c.ms }), setMenu(null))}>
                    <Icon name="plus" size={14} /> {c.label} more
                  </button>
                ))}
              </>
            ) : (
              <>
                <p className="fp-k">Move it to the Bin after</p>
                {TEMP_CHOICES.map((c) => (
                  <button key={c.label} onClick={() => void makeTemp(c.ms, c.label)}>
                    <Icon name="clock" size={14} /> {c.label}
                  </button>
                ))}
              </>
            )}
          </div>
        </Popover>
      )}
      {menu?.kind === 'share' && <ShareMenu item={item} at={menu.at} page={document.querySelector<HTMLElement>('.ne-page')} onClose={() => setMenu(null)} onMoved={onGone} />}
    </>
  );
  return { items, menus };
}

/* --------------------------------------------------------------------------------------------- the Notes screen */

function NotesHome({ preview }: { preview?: boolean }) {
  const { data, update } = useStore();
  const nav = useNav();
  const [coll, setCollState] = useState<string | null>(() => sessionStorage.getItem(SS) || null);
  const setColl = (id: string | null) => {
    sessionStorage.setItem(SS, id ?? '');
    setCollState(id);
  };
  useEffect(() => {
    const go = (e: Event) => setColl((e as CustomEvent<string>).detail || null);
    window.addEventListener(COLLECTION_EVENT, go);
    return () => window.removeEventListener(COLLECTION_EVENT, go);
  }, []);
  const homeRef = useRef<HTMLDivElement>(null);
  const [prefsAt, setPrefsAt] = useState<DOMRect | null>(null);
  const { ui, setUi } = useUi();
  const cvView = viewOf(ui['notes.cvView']);
  const prefs = notesPrefs(ui);
  // right-click (or ⋯ on hover) on any note here
  const nm = useNoteMenu((id) => nav.openPage(id));
  const sel = useNoteSelection();
  const colls = data.folders.filter(isCollection);
  const cur = colls.find((f) => f.id === coll);
  useEffect(() => {
    if (coll && !cur) setColl(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [coll, cur]);
  const pageDrop = usePageDrop(homeRef, cur?.id ?? null, !preview);
  const notes = data.items.filter(listed);
  const shown = (cur ? notesIn(data, cur.id) : notes.slice().sort((a, b) => b.updatedAt - a.updatedAt)).filter(listed);
  const [shelfPinned, setShelfPinned] = useShelf('pinned');
  const [shelfLatest, setShelfLatest] = useShelf('latest');
  const [shelfColls, setShelfColls] = useShelf('collections');
  const [shelfColl, setShelfColl] = useShelf('collection');
  const pinned = sortPinned(shown);
  const pinDrag = usePinDrag(pinned.map((p) => p.id), 'x');
  const latest = shown.filter((p) => !p.pinned);
  const temp = shown.filter((p) => p.expiresAt).sort((a, b) => a.expiresAt! - b.expiresAt!);
  const subColls = colls.filter((f) => f.parentId === (cur?.id ?? null)).sort((a, b) => a.name.localeCompare(b.name));
  const put = (noteId: string, collectionId: string | null) => update((d) => ({ ...d, items: d.items.map((i) => (i.id === noteId ? { ...i, folderId: collectionId } : i)) }));

  const stacks = (
    <>
      <ShelfHead on={shelfColls} onChange={setShelfColls} label="Collections">
        {cur ? 'Inside' : 'Collections'}
      </ShelfHead>
      <ShelfBox on={shelfColls} className="cs-grid" rows={1} tail={!preview && <NewCollection parentId={cur?.id ?? null} />}>
        {subColls.map((c, i) => (
          <CollectionStack key={c.id} i={i} c={c} heads={prefs.heads} notes={notesIn(data, c.id).filter(listed)} onOpen={() => setColl(c.id)} onOpenNote={(id) => nav.openPage(id)} onDropNote={(id) => put(id, c.id)} />
        ))}
      </ShelfBox>
    </>
  );

  return (
    <div
      className={`lib-home pages-home ${sel.active ? 'ns-picking' : ''} ${prefs.heads ? 'heads' : ''}`}
      ref={homeRef}
      {...pageDrop.props}
    >
      {pageDrop.sheet}
      <OverlayScroll target={homeRef} bar={false} />
      {cur ? <CollectionHead c={cur} count={shown.length} onBack={() => setColl(cur.parentId)} /> : (
        <div className="ph-head">
          <h1>Notes</h1>
          {!preview && (
            <div className="ph-head-acts">
              {notes.length > 0 && <SelectButton icon order={[...pinned, ...latest].map((n) => n.id)} />}
              <button className="ph-round" data-pop-toggle onClick={(e) => setPrefsAt(prefsAt ? null : e.currentTarget.getBoundingClientRect())} aria-expanded={!!prefsAt} aria-label="What this page shows" title="What this page shows">
                <Icon name="settings" size={17} />
              </button>
              {prefsAt && (
                <Popover at={prefsAt} onClose={() => setPrefsAt(null)} width={320}>
                  <p className="np-k">Notes page</p>
                  <NotesPrefsRows onMore={() => openSettings({ nav }, 'collections-open')} />
                </Popover>
              )}
            </div>
          )}
        </div>
      )}

      {!preview && <FreshNote collectionId={cur?.id ?? null} keep={prefs.quickOpen} />}

      {cur ? (
        <>
          {subColls.length > 0 && stacks}
          <div className="cv-bar-row">
            <p className="eyebrow">NOTES</p>
            <span className="ph-head-acts">
              {shown.length > 0 && <SelectButton order={shown.map((n) => n.id)} />}
              <ViewSwitch view={cvView} onChange={(v) => setUi('notes.cvView', v)} />
              {shown.length > 0 && <ShelfKnob on={shelfColl} onChange={setShelfColl} label="Notes in the collection" />}
            </span>
          </div>
          {shown.length ? (
            <ShelfBox key={cvView} on={shelfColl} className={`cl-list cv-notes ${cvView}`} scrollRows={cvView === 'list' ? 6 : 2}>
              <NoteTiles notes={shown} view={cvView} onPick={(id) => nav.openPage(id)} nm={nm} />
            </ShelfBox>
          ) : (
            <div className={`cl-list cv-notes ${cvView}`}>
              <p className="muted cv-none">No notes in {cur.name} yet. Write one above, or drop notes onto the collection.</p>
            </div>
          )}
          {!subColls.length && !preview && (
            <div className="cs-grid compact">
              <NewCollection parentId={cur.id} label="Collection inside" />
            </div>
          )}
        </>
      ) : (
        <>
          {pinned.length > 0 && (
            <>
              <ShelfHead on={shelfPinned} onChange={setShelfPinned} label="Pinned">
                <Icon name="pin" size={12} /> Pinned
              </ShelfHead>
              <ShelfBox on={shelfPinned} className="ph-grid ph-pins" rows={prefs.pinRows} strip={prefs.pinRows === 1} box={pinDrag.box}>
                {pinned.map((p, i) => (
                  <NoteCard key={p.id} i={i} p={p} order={pinned} pin={pinDrag} onOpen={() => nav.openPage(p.id)} onMenu={(e) => nm.menuFor(e, p)} />
                ))}
              </ShelfBox>
            </>
          )}

          {prefs.temp && temp.length > 0 && (
            <>
              <p className="eyebrow">
                <Icon name="clock" size={12} /> Temporary
              </p>
              <div className="ph-temp">
                {temp.map((p) => (
                  <div key={p.id} className={`ph-temp-row ${sel.has(p.id) ? 'ns-on' : ''}`} onContextMenu={(e) => nm.menuFor(e, p)}>
                    <button className="ph-temp-open" onClick={(e) => !pickNote(e, p.id, temp.map((t) => t.id)) && nav.openPage(p.id)}>
                      <b>{p.title}</b>
                      <span className="muted">goes to the Bin {leftLabel(p.expiresAt!)}</span>
                    </button>
                    <button className="btn ghost small" onClick={() => update((d) => ({ ...d, items: d.items.map((i) => (i.id === p.id ? { ...i, expiresAt: Math.max(i.expiresAt ?? 0, Date.now()) + 24 * 3600_000 } : i)) }))}>
                      +24 h
                    </button>
                    <button className="btn ghost small" onClick={() => update((d) => ({ ...d, items: d.items.map((i) => (i.id === p.id ? { ...i, expiresAt: undefined } : i)) }))}>
                      Keep
                    </button>
                  </div>
                ))}
              </div>
            </>
          )}

          {latest.length > 0 && (
            <>
              <ShelfHead on={shelfLatest} onChange={setShelfLatest} label="Latest">
                Latest
              </ShelfHead>
              <ShelfBox on={shelfLatest} className="ph-grid" rows={prefs.latestRows} strip={prefs.latestRows === 1}>
                {latest.map((p, i) => (
                  <NoteCard key={p.id} i={i} p={p} order={latest} onOpen={() => nav.openPage(p.id)} onMenu={(e) => nm.menuFor(e, p)} />
                ))}
              </ShelfBox>
            </>
          )}

          {stacks}
        </>
      )}
      {nm.node}
    </div>
  );
}

export function CollectionHead({ c, count, onBack }: { c: Folder; count: number; onBack: () => void }) {
  const { data, update } = useStore();
  const [colors, setColors] = useState<DOMRect | null>(null);
  const set = (patch: Partial<Folder>) => update((d) => ({ ...d, folders: d.folders.map((f) => (f.id === c.id ? { ...f, ...patch } : f)) }));
  const parent = data.folders.find((f) => f.id === c.parentId);
  return (
    <div className="ph-head cv-head" style={{ '--cc': c.color } as CSSProperties}>
      <div className="cv-title">
        <button className="btn ghost small cv-back" onClick={onBack}>
          <Icon name="chevronLeft" size={14} /> {parent ? parent.name : 'All notes'}
        </button>
        <p className="eyebrow">COLLECTION · {count} NOTE{count === 1 ? '' : 'S'}</p>
        <div className="cv-name">
          <button className="cv-color" style={{ background: c.color }} onClick={(e) => setColors(e.currentTarget.getBoundingClientRect())} aria-label="Collection colour" title="Colour" />
          <input key={c.id + c.name} defaultValue={c.name} onBlur={(e) => e.target.value.trim() && set({ name: e.target.value.trim() })} onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()} aria-label="Collection name" />
        </div>
      </div>
      <button
        className="btn ghost small"
        onClick={async () => {
          if (await confirmNote({ title: `Delete the collection “${c.name}”?`, text: `It goes to the Bin with its ${count} note${count === 1 ? '' : 's'} for 14 days.`, yes: 'Delete', danger: true })) {
            onBack();
            deleteFolder(update, c.id, c.name);
          }
        }}
      >
        <Icon name="trash" size={14} /> Delete
      </button>
      {colors && (
        <Popover at={colors} onClose={() => setColors(null)} width={220}>
          <p className="fp-k">Colour</p>
          <div className="cv-swatches">
            {COLLECTION_COLORS.map((col) => (
              <button key={col} className={col === c.color ? 'on' : ''} style={{ background: col }} onClick={() => (set({ color: col }), setColors(null))} aria-label={col} />
            ))}
          </div>
        </Popover>
      )}
    </div>
  );
}

export function NewCollection({ parentId, label = 'New collection', startOpen = false, onDone }: { parentId: string | null; label?: string; startOpen?: boolean; onDone?: () => void }) {
  const { data, update } = useStore();
  const [open, setOpenState] = useState(startOpen);
  const setOpen = (v: boolean) => {
    setOpenState(v);
    if (!v) onDone?.();
  };
  const [name, setName] = useState('');
  const [color, setColor] = useState(COLLECTION_COLORS[data.folders.filter(isCollection).length % COLLECTION_COLORS.length]);
  const make = () => {
    if (!name.trim()) return setOpen(false);
    update((d) => ({ ...d, folders: [...d.folders, { id: uid('f'), name: name.trim(), parentId, color, createdAt: Date.now(), space: 'pages' }] }));
    setName('');
    setOpen(false);
  };
  if (!open)
    return (
      <button className="cs-new" onClick={() => setOpen(true)}>
        <Icon name="plus" size={18} />
        {label}
      </button>
    );
  return (
    <div className="cs-new open" style={{ '--cc': color } as CSSProperties}>
      <input autoFocus placeholder="Name" value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => (e.key === 'Enter' ? make() : e.key === 'Escape' && setOpen(false))} />
      <div className="cv-swatches">
        {COLLECTION_COLORS.map((c) => (
          <button key={c} className={c === color ? 'on' : ''} style={{ background: c }} onClick={() => setColor(c)} aria-label={c} />
        ))}
      </div>
      <div className="fp-acts">
        <button className="btn ghost small" onClick={() => setOpen(false)}>
          Cancel
        </button>
        <button className="btn primary small" onClick={make}>
          Create
        </button>
      </div>
    </div>
  );
}

function NoteCard({ p, onOpen, onMenu, i = 0, order, pin }: { p: Item; onOpen: () => void; onMenu?: (e: React.MouseEvent) => void; i?: number; order: Item[]; pin?: ReturnType<typeof usePinDrag> }) {
  const { data } = useStore();
  const sel = useNoteSelection();
  const coll = data.folders.find((f) => f.id === p.folderId);
  return (
    <button
      className={`ph-card ${sel.has(p.id) ? 'ns-on' : ''} ${pin ? pin.cls(p.id) : ''}`}
      data-pin={pin ? p.id : undefined}
      style={{ '--i': i } as CSSProperties}
      onClick={(e) => !pickNote(e, p.id, order.map((x) => x.id)) && onOpen()}
      onContextMenu={onMenu}
      draggable
      onDragStart={(e) => (pin ? pin.start(e, p.id) : (e.dataTransfer.setData(ITEM_MIME, p.id), (e.dataTransfer.effectAllowed = 'move')))}
      title={pin ? 'Drag to reorder the pinned notes, or onto a collection to put it there' : 'Drag onto a collection to put it there, or onto Pinned to pin it'}>
      {sel.active && <SelectMark on={sel.has(p.id)} />}
      <b>{p.title}</b>
      <span className="ph-snip">{snippet(p.content, p.title, 160, p.autoTitle) || 'Empty note'}</span>
      <span className="muted ph-meta">
        {coll && (
          <>
            <span className="dot" style={{ background: coll.color }} /> {coll.name} ·{' '}
          </>
        )}
        {timeAgo(p.updatedAt)}
        {p.expiresAt && (
          <>
            {' '}
            · <Icon name="clock" size={11} /> {leftLabel(p.expiresAt)}
          </>
        )}
      </span>
    </button>
  );
}

/** Enter opens the New note box only when the keyboard is free: nothing focused that takes Enter itself, no dialog,
 *  menu or popover open, the ⌘N side window not in use. `from` is where the Enter was typed: a field that Enter just
 *  closed or left (renaming a note or a collection) has already lost the focus by now */
function enterOpensBox(from: EventTarget | null): boolean {
  const taken = 'input, textarea, select, button, a, [contenteditable="true"], [role="button"], [role="dialog"], [role="alertdialog"], [role="menu"], .qn';
  if ([from, document.activeElement].some((a) => a instanceof Element && a.closest(taken))) return false;
  // the backup nudge is a non-blocking dialog and doesn't count
  return !document.querySelector('.fp-pop, .nc-back, .ctx-menu, .rt-pop, .modal, .cl-win, [aria-modal="true"]');
}

/**
 * "New note" on the Notes screen. Clicking it flows the box open to a writing area; it becomes a real note at the
 * first keystroke and keeps being edited here ("Open" shows it full size). Deleting everything uncreates the note;
 * clicking away while it is empty flows the box back to its small size (`keep`: to a half-open one).
 */
function FreshNote({ collectionId, keep }: { collectionId: string | null; keep?: boolean }) {
  const { data, update } = useStore();
  const nav = useNav();
  const [id, setId] = useState('');
  const [round, setRound] = useState(0);
  const [temp, setTemp] = useState(0);
  const [coll, setColl] = useState<string | null>(collectionId);
  useEffect(() => setColl(collectionId), [collectionId]);
  const [open, setOpen] = useState(false);
  const [ownTitle, setOwnTitle] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);
  const titleRef = useRef<HTMLInputElement>(null);
  const api = useRef<RichApi | null>(null);
  const colls = data.folders.filter(isCollection).sort((a, b) => a.name.localeCompare(b.name));
  const item = id ? data.items.find((i) => i.id === id) : undefined;
  const links = useMemo(() => linkPlaces(data.items), [data.items]);

  // ⌘N on this screen opens this box; so does Enter when nothing else has the keyboard (Notes screen, collection view)
  useEffect(() => {
    const go = () => {
      setOpen(true);
      window.setTimeout(() => titleRef.current?.focus(), 80);
    };
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Enter' || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey || e.isComposing || e.defaultPrevented) return;
      if (!enterOpensBox(e.target)) return;
      e.preventDefault();
      go();
    };
    window.addEventListener(FRESH_EVENT, go);
    window.addEventListener('keydown', key);
    return () => {
      window.removeEventListener(FRESH_EVENT, go);
      window.removeEventListener('keydown', key);
    };
  }, []);

  const reset = () => {
    setId('');
    setOwnTitle(false);
    setRound((r) => r + 1);
  };
  const setItem = (patch: Partial<Item>) => item && update((d) => ({ ...d, items: d.items.map((i) => (i.id === item.id ? { ...i, ...patch } : i)) }));
  /** finished: the note stays in Notes, the box empties and folds closed */
  const done = () => {
    reset();
    setTemp(0);
    setOpen(false);
    (document.activeElement as HTMLElement | null)?.blur();
  };
  const change = (patch: Partial<Item>) => {
    const next = { ...(item ?? newNote({ folderId: coll, ...(temp ? { expiresAt: Date.now() + temp } : {}) })), ...patch };
    if (isEmptyNote(next)) {
      // everything deleted again: the note never existed
      if (item) update((d) => uncreate(d, item.id));
      setId('');
      return;
    }
    if (item) update((d) => ({ ...d, items: d.items.map((i) => (i.id === item.id ? { ...i, ...patch, updatedAt: Date.now() } : i)) }));
    else {
      update((d) => ({ ...d, items: [...d.items, next] }));
      setId(next.id);
    }
  };
  const onBlur = (e: React.FocusEvent) => {
    const to = e.relatedTarget as Node | null;
    if (to && boxRef.current?.contains(to)) return;
    if ((e.target as HTMLElement).closest('.fp-pop')) return;
    window.setTimeout(() => {
      if (boxRef.current?.contains(document.activeElement) || document.activeElement?.closest('.rt-pop, .fp-pop')) return;
      if (!idRef.current) setOpen(false);
    }, 120);
  };
  const idRef = useRef(id);
  idRef.current = id;
  const isOpen = open || !!item;
  const opened = useRef(false);
  if (isOpen) opened.current = true;

  return (
    <div
      ref={boxRef}
      className={`ph-fresh fn ${isOpen ? 'open' : `shut ${opened.current ? 'was' : ''}`} ${item ? 'live' : ''} ${keep ? 'keep' : ''}`}
      onFocus={() => setOpen(true)}
      onBlur={onBlur}
      onKeyDown={(e) => {
        // ⌘↵ = Done
        if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
          e.preventDefault();
          e.stopPropagation();
          if (item) done();
        }
      }}
      onClick={(e) => {
        if (!isOpen || (e.target as HTMLElement).classList.contains('fn-body')) {
          setOpen(true);
          window.setTimeout(() => boxRef.current?.querySelector<HTMLElement>('.rt')?.focus(), 30);
        }
      }}
    >
      <div className="ph-fresh-top">
        <Icon name="plus" size={18} className="fn-plus" />
        <input
          ref={titleRef}
          className="ph-fresh-title"
          placeholder={item && !ownTitle ? item.title : 'New note'}
          value={item && ownTitle ? item.title : ''}
          onChange={(e) => {
            const v = e.target.value;
            setOwnTitle(!!v.trim());
            change({ title: v.trim() ? v : item?.content?.trim() ? titleFrom(item.content) : UNTITLED, autoTitle: !v.trim() });
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              boxRef.current?.querySelector<HTMLElement>('.rt')?.focus();
            }
          }}
          onPaste={(e) =>
            pasteIntoTitle(e, item && ownTitle ? item.title : '', (title, rest) => {
              setOwnTitle(true);
              const cur = item?.content ?? '';
              const was = { title: item?.title ?? UNTITLED, own: ownTitle };
              // undo takes the pasted title back together with the pasted text
              if (rest)
                api.current?.tagNext(
                  () => {
                    setOwnTitle(was.own);
                    const nid = idRef.current;
                    if (!nid) return;
                    update((d) => {
                      const items = d.items.map((i) => (i.id === nid ? { ...i, title: was.own ? was.title : i.content?.trim() ? titleFrom(i.content) : UNTITLED, autoTitle: !was.own } : i));
                      const n = items.find((i) => i.id === nid);
                      // nothing left: the note was only made by the paste, so it goes again
                      return n && isEmptyNote(n) ? uncreate({ ...d, items }, nid) : { ...d, items };
                    });
                  },
                  () => (setOwnTitle(true), idRef.current && update((d) => ({ ...d, items: d.items.map((i) => (i.id === idRef.current ? { ...i, title, autoTitle: false } : i)) }))),
                );
              change({ title, autoTitle: false, content: rest ? (cur.trim() ? `${rest}\n${cur}` : rest) : cur });
              return boxRef.current?.querySelector<HTMLElement>('.rt') ?? null;
            })
          }
          aria-label="Title of a new note"
        />
        {isOpen && (
          <div className="ph-fresh-acts">
            <label className="ph-temp-pick" title="A temporary note goes to the Bin after this time">
              <Icon name="clock" size={13} />
              <select
                value={temp}
                onChange={(e) => {
                  const ms = Number(e.target.value);
                  setTemp(ms);
                  if (item) setItem({ expiresAt: ms ? Date.now() + ms : undefined });
                }}
                aria-label="Temporary"
              >
                <option value={0}>Keep</option>
                {TEMP_CHOICES.map((c) => (
                  <option key={c.ms} value={c.ms}>
                    Delete after {c.label}
                  </option>
                ))}
              </select>
            </label>
            {colls.length > 0 && (
              <label className="ph-temp-pick ph-coll-pick" style={{ '--cc': colls.find((c) => c.id === coll)?.color ?? 'transparent' } as CSSProperties} title="Put it straight into a collection">
                <span className="dot" />
                <select
                  value={coll ?? ''}
                  onChange={(e) => {
                    const v = e.target.value || null;
                    setColl(v);
                    if (item) setItem({ folderId: v });
                  }}
                  aria-label="Collection"
                >
                  <option value="">No collection</option>
                  {colls.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <button
              className="btn ghost small"
              onClick={() => {
                // open it in the editor, also before anything was written
                if (item) return nav.openPage(item.id);
                const n = newNote({ folderId: coll, ...(temp ? { expiresAt: Date.now() + temp } : {}) });
                update((d) => ({ ...d, items: [...d.items, n] }));
                nav.openPage(n.id);
              }}
            >
              Open
            </button>
            {item && (
              <button className="btn small primary" onClick={done}>
                <Icon name="check" size={13} /> Done <kbd className="fn-kbd">{MOD}↵</kbd>
              </button>
            )}
          </div>
        )}
      </div>
      <div className="fn-body" onKeyDownCapture={(e) => jumpToTitle(e, api.current, titleRef.current)}>
        <RichEditor
          key={round}
          foldPlace="after"
          apiRef={api}
          value={item?.content ?? ''}
          onChange={(md) => change(ownTitle ? { content: md } : { content: md, title: titleFrom(md), autoTitle: true })}
          pages={links}
          selfId={id ?? undefined}
          onImage={storeImage}
          placeholder="Start writing… type “/” for headings, lists, code and math"
          onWiki={(t) => {
            const r = resolveWiki(data, t, id);
            if (r) nav.openItem(r.itemId, r.anchor);
          }}
        />
      </div>
      {isOpen && <FormatIsland api={api} />}
      {item && (
        <span className="muted page-saved fn-saved">
          <Icon name="check" size={12} /> Saved
        </span>
      )}
    </div>
  );
}
