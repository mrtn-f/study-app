/*
 * ⌘N from anywhere: a new note. Without sidebar notes, ⌘N on the Start page goes to Notes and opens the "New note" box
 * there, on the Notes start screen it opens that box; everywhere else a side window slides in on the right with a fresh
 * note. The window doesn't block the app: click back into the page you were on and into the note again as often as you
 * like. Until something is written the note exists only in the window (`ghost`), so an untouched ⌘N leaves nothing
 * behind.
 *
 * Sidebar notes: as soon as the quick note has text it is stored (a `draft`, listed in Notes) and pinned to the sidebar
 * as the next number; deleting all its text takes it out again (undo brings it back, same note, same place). Any other
 * note can be added with the search bar in the window's header ("Add a note…") or ⌘K. With at least one pinned note
 * the window is a sidebar with a numbered switcher beside it: a dashed + (a new quick note) and 1, 2, 3 … ; pointing
 * at a number shows an × that takes that note off the sidebar (it stays in Notes). ⌘N then toggles
 * the sidebar everywhere and shows the entry used last (`qn.last`). Pointing at the list widens it (names, ×) only after
 * 1 s while a small circle fills, so a number can be clicked at once; drag a number up / down to reorder (`moveSidebar`);
 * × shows an Undo pill at the bottom centre of the window for 4 s that puts the note back at the same number. Tucked away, the numbers stay at
 * the right edge of the screen; pointing at them for 1 s opens the sidebar ("peek": it tucks itself away again when the pointer moves off, unless
 * you clicked into it). Pinned ids: `settings.ui['qn.pinned']` (`sidebarIds` / `setSidebar` in lib/sidebarNotes.ts).
 *   ✓     (a quick note) done: it leaves the sidebar and stays in Notes as an ordinary note
 *   ✕     (a quick note) discard it: deleted from Notes too (asks first when something was written)
 *   ›     (an added note) tuck the sidebar away
 *   Open  (beside + in the format bar) continue in Notes / open it full size
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { Item } from '../../types';
import { useStore, useUi } from '../../store';
import { useNav } from '../../nav';
import { Icon } from '../Icon';
import { toast } from '../Toast';
import { MOD } from '../Search';
import { dropEmptyDrafts, isEmptyNote, newNote, uncreate } from '../../lib/notes';
import { moveSidebar, setSidebar, sidebarIds, SIDEBAR_LAST } from '../../lib/sidebarNotes';
import { NoteEditor } from './NoteEditor';
import { caretInto } from '../../lib/titleRow';
import { ConfirmHost, confirmNote } from './Confirm';
import { CollectionListHost } from './Collections';

const listeners = new Set<() => void>();
/** open the quick note (or the New note box on the Notes screen) */
export const openQuickNote = () => listeners.forEach((l) => l());
/** the Notes start screen listens for this to open its New note box instead */
export const FRESH_EVENT = 'mystudy:fresh-note';

const SIDEBAR_EVENT = 'mystudy:sidebar-note';
/** open the sidebar with the cursor in its "Add a note…" search (⌘K "Add a note to the sidebar") */
export const pickSidebarNote = () => window.dispatchEvent(new CustomEvent(SIDEBAR_EVENT, { detail: { pick: true } }));
/** pin a note to the sidebar and show it there (⌘K "Pin this note to the sidebar") */
export const pinToSidebar = (id: string) => window.dispatchEvent(new CustomEvent(SIDEBAR_EVENT, { detail: { id } }));

const PANEL = 440;
const ANIM = 260;
/** pointing at the numbers widens the list (names, ×) only after this long, so a number can be clicked right away */
const WIDEN_MS = 1000;
/** how long the Undo pill stays after a note was taken off */
const UNDO_MS = 4000;

type Undo = { id: string; at: number; title: string; wasDraft: boolean; key: number };

export function QuickNoteHost() {
  const { data, update } = useStore();
  const { ui, setUi } = useUi();
  const nav = useNav();
  /** the quick note in the + slot while it has no text (the unstored ghost) */
  const [draftId, setDraftId] = useState('');
  /** the window's note while it isn't stored (nothing written yet, or everything deleted again) */
  const [ghost, setGhost] = useState<Item | null>(null);
  /** which entry the window shows: '' = the quick note, else a pinned note's id */
  const [view, setView] = useState('');
  /** bumped to put the cursor into the header search */
  const [pickTick, setPickTick] = useState(0);
  /** opened by pointing at the numbers at the screen edge: tucks itself away when the pointer leaves */
  const [peek, setPeek] = useState(false);
  const dataRef = useRef(data);
  dataRef.current = data;
  const [closing, setClosing] = useState(false);
  /** false = tucked away with ⌘N, the note waits for the next ⌘N */
  const [shown, setShown] = useState(true);
  const shownRef = useRef(shown);
  shownRef.current = shown;
  const [focused, setFocused] = useState(true);
  const boxRef = useRef<HTMLElement>(null);
  const navRef = useRef(nav);
  navRef.current = nav;
  const draftRef = useRef(draftId);
  draftRef.current = draftId;

  const pinned = useMemo(() => sidebarIds(data), [data]);
  const pinnedRef = useRef(pinned);
  pinnedRef.current = pinned;
  const notesById = useMemo(() => new Map(data.items.map((i) => [i.id, i])), [data.items]);
  const draftStored = draftId ? notesById.get(draftId) : undefined;
  const draft = draftStored ?? (ghost && ghost.id === draftId ? ghost : undefined);
  const item = view ? notesById.get(view) : draft;
  const isDraft = !!item?.draft;
  /** a note just taken off the sidebar: an Undo pill at the bottom centre for UNDO_MS */
  const [undo, setUndo] = useState<Undo | null>(null);
  const sidebar = pinned.length > 0;
  /** pointing at the list: `arming` while the circle fills, `wide` once WIDEN_MS have passed */
  const [arming, setArming] = useState(false);
  const [wide, setWide] = useState(false);
  const widenT = useRef(0);
  /** the filling circle follows the pointer, top right of it */
  const holdRef = useRef<HTMLSpanElement>(null);
  const holdAt = useRef({ x: -100, y: -100 });
  const placeHold = (e: { clientX: number; clientY: number }) => {
    holdAt.current = { x: e.clientX, y: e.clientY };
    const el = holdRef.current;
    if (el) el.style.transform = `translate(${e.clientX + 12}px, ${e.clientY - 28}px)`;
  };
  /** a number being dragged to a new place */
  const [drag, setDrag] = useState<{ id: string; from: number; dy: number; row: number } | null>(null);
  const dragged = useRef(false);
  const lastRef = useRef(ui[SIDEBAR_LAST] ?? '');
  lastRef.current = ui[SIDEBAR_LAST] ?? '';
  const viewRef = useRef(view);
  viewRef.current = view;

  // a quick note left empty when the app was closed is dropped; one with text is on the sidebar
  const restored = useRef(false);
  useEffect(() => update(dropEmptyDrafts), [update]);
  useEffect(() => {
    if (restored.current || !data.items.length) return;
    restored.current = true;
    const left = data.items.filter((i) => i.draft && !isEmptyNote(i) && !sidebarIds(data).includes(i.id));
    if (left.length) update((d) => left.reduce((acc, i) => setSidebar(acc, i.id, true), d));
    // with sidebar notes the app starts with the window tucked away
    if (left.length || sidebarIds(data).length) setShown(false);
  }, [data, update]);

  // the quick note got text: it is stored now and joins the sidebar as the next number (same note, same editor)
  useEffect(() => {
    if (!draftStored || isEmptyNote(draftStored)) return;
    const id = draftStored.id;
    if (!pinned.includes(id)) update((d) => setSidebar(d, id, true));
    setView(id);
    setDraftId('');
    setUi(SIDEBAR_LAST, id);
  }, [draftStored, pinned, update, setUi]);

  /** a fresh, unstored quick note in the + slot */
  const ensureDraft = useCallback(() => {
    if (draftRef.current && (dataRef.current.items.some((i) => i.id === draftRef.current) || ghostRef.current?.id === draftRef.current)) return;
    const note = newNote({ draft: true });
    setGhost(note);
    setDraftId(note.id);
  }, []);
  const ghostRef = useRef(ghost);
  ghostRef.current = ghost;

  const focusTitle = () =>
    window.setTimeout(() => {
      // the title is the first row of the note's text (lib/titleRow.ts)
      const row = boxRef.current?.querySelector<HTMLElement>('.ne-title-row');
      if (!row) return;
      (row.parentElement as HTMLElement | null)?.focus();
      caretInto(row);
    }, 60);
  const show = useCallback((byPeek = false) => {
    setClosing(false);
    setFocused(true);
    setShown(true);
    setPeek(byPeek);
  }, []);
  const tuck = useCallback(() => {
    setPeek(false);
    setClosing(true);
    window.setTimeout(() => {
      setShown(false);
      setClosing(false);
    }, ANIM);
  }, []);
  /** show an entry of the sidebar: '' = the quick note */
  const switchTo = useCallback(
    (to: string) => {
      if (!to) ensureDraft();
      setView(to);
      setUi(SIDEBAR_LAST, to || '+');
    },
    [ensureDraft, setUi],
  );

  const open = useCallback(() => {
    // sidebar notes: ⌘N toggles the sidebar everywhere and comes back to the entry used last
    if (pinnedRef.current.length) {
      if (shownRef.current) return tuck();
      const last = lastRef.current;
      switchTo(last && last !== '+' && pinnedRef.current.includes(last) ? last : '');
      show();
      focusTitle();
      return;
    }
    const n = navRef.current;
    const toBox = n.page === 'start' || (n.page === 'pages' && !n.pageId);
    if (toBox) {
      // the Start page and the Notes screen use the New note box (an open, empty quick note is dropped)
      setDraftId('');
      setShown(true);
      if (n.page === 'start') {
        n.go('pages');
        window.setTimeout(() => window.dispatchEvent(new Event(FRESH_EVENT)), 120);
      } else window.dispatchEvent(new Event(FRESH_EVENT));
      return;
    }
    setView('');
    if (draftRef.current && shownRef.current) return tuck();
    // stored only once something is written in it
    ensureDraft();
    show();
    focusTitle();
  }, [ensureDraft, show, switchTo, tuck]);

  useEffect(() => {
    listeners.add(open);
    const key = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'n') {
        e.preventDefault();
        open();
      }
    };
    window.addEventListener('keydown', key, true);
    return () => {
      listeners.delete(open);
      window.removeEventListener('keydown', key, true);
    };
  }, [open]);

  // ⌘K: search a note for the sidebar, or pin the note that is open
  useEffect(() => {
    const on = (e: Event) => {
      const { pick, id } = (e as CustomEvent<{ pick?: boolean; id?: string }>).detail ?? {};
      if (pick) {
        if (!viewRef.current) ensureDraft();
        show();
        setPickTick((t) => t + 1);
        return;
      }
      if (!id) return;
      const note = dataRef.current.items.find((i) => i.id === id);
      if (!note) return;
      if (!pinnedRef.current.includes(id)) {
        update((d) => setSidebar(d, id, true));
        toast(`“${note.title}” is on the sidebar`);
      }
      switchTo(id);
      show();
    };
    window.addEventListener(SIDEBAR_EVENT, on);
    return () => window.removeEventListener(SIDEBAR_EVENT, on);
  }, [ensureDraft, show, switchTo, update]);

  // the quick note was deleted elsewhere meanwhile (an unstored note is the ghost, so it stays)
  useEffect(() => {
    if (draftId && !draft) setDraftId('');
  }, [draftId, draft]);
  // a pinned note was taken off or deleted elsewhere
  useEffect(() => {
    if (view && !pinned.includes(view)) {
      setView('');
      if (shown && !draftRef.current) ensureDraft();
    }
  }, [view, pinned, shown, ensureDraft]);

  // clicking into the app dims the window a little; clicking it brings it back
  useEffect(() => {
    if (!item || !shown) return;
    const down = (e: PointerEvent) => {
      const t = e.target as HTMLElement;
      if (t.closest('.fp-pop, .rt-pop, .nc-back, .qn-tabs')) return;
      const inside = !!boxRef.current?.contains(t);
      setFocused(inside);
      if (inside) setPeek(false);
    };
    document.addEventListener('pointerdown', down, true);
    return () => document.removeEventListener('pointerdown', down, true);
  }, [item, shown]);

  // a peeking sidebar goes away again once the pointer is well clear of it
  useEffect(() => {
    if (!peek || !shown) return;
    const move = (e: PointerEvent) => {
      const w = Math.min(PANEL, window.innerWidth - 28);
      if (e.clientX < window.innerWidth - w - 90 && !boxRef.current?.contains(document.activeElement)) tuck();
    };
    window.addEventListener('pointermove', move);
    return () => window.removeEventListener('pointermove', move);
  }, [peek, shown, tuck]);

  const close = (after?: () => void) => {
    setClosing(true);
    window.setTimeout(() => {
      setDraftId('');
      setView('');
      setClosing(false);
      // with sidebar notes the numbers stay at the screen edge
      setShown(!pinnedRef.current.length);
      after?.();
    }, ANIM);
  };
  /** the shown note left the sidebar: show the next one, or close the window when none is left */
  const leave = (gone: string, after?: () => void) => {
    const rest = pinnedRef.current.filter((p) => p !== gone);
    if (!rest.length) return close(after);
    const at = Math.max(0, pinnedRef.current.indexOf(gone) - 1);
    switchTo(rest[Math.min(at, rest.length - 1)]);
    after?.();
  };
  /** ✓ for a quick note: done, it leaves the sidebar and stays in Notes */
  const keep = () => {
    if (!item || !isDraft) return item && view ? tuck() : close();
    const nid = item.id;
    const title = item.title;
    if (!notesById.has(nid)) return close();
    update((d) => setSidebar(d, nid, false));
    toast(`“${title}” is in your Notes`, { label: 'Open', run: () => navRef.current.openPage(nid) });
    leave(nid);
  };
  const discard = async () => {
    if (!item) return close();
    const nid = item.id;
    if (!notesById.has(nid)) return close();
    if (!isEmptyNote(item) && !(await confirmNote({ title: 'Discard this note?', text: 'What you wrote here is deleted and not kept in the Bin.', yes: 'Discard', danger: true }))) return;
    leave(nid, () => update((d) => uncreate(setSidebar(d, nid, false), nid)));
  };
  const toNotes = () => {
    if (!item) return;
    const nid = item.id;
    const stored = notesById.has(nid);
    if (!isDraft) {
      tuck();
      return item.space === 'pages' ? navRef.current.openPage(nid) : navRef.current.openItem(nid);
    }
    // a quick note continues in Notes as an ordinary note (it leaves the sidebar)
    const kept = { ...item, draft: undefined };
    update((d) => setSidebar(stored ? { ...d, items: d.items.map((i) => (i.id === nid ? kept : i)) } : { ...d, items: [...d.items, kept] }, nid, false));
    tuck();
    if (pinnedRef.current.filter((p) => p !== nid).length) leave(nid);
    else setDraftId('');
    navRef.current.openPage(nid);
  };
  /** emptied quick note: it leaves the sidebar but stays in the window (same note, so undo brings it back) */
  const emptied = (n: Item) => {
    setGhost(n);
    setDraftId(n.id);
    setView('');
  };
  const addPinned = (id: string) => {
    update((d) => setSidebar(d, id, true));
    switchTo(id);
    show();
  };
  /** × beside a number: take that note off the sidebar (it stays in Notes); an Undo takes its place for 4 s */
  const detach = (id: string) => {
    const note = notesById.get(id);
    const at = pinned.indexOf(id);
    if (view === id) leave(id);
    update((d) => setSidebar(d, id, false));
    setUndo({ id, at, title: note?.title || 'Untitled note', wasDraft: !!note?.draft, key: Date.now() });
  };
  useEffect(() => {
    if (!undo) return;
    const t = window.setTimeout(() => setUndo((u) => (u?.key === undo.key ? null : u)), UNDO_MS);
    return () => window.clearTimeout(t);
  }, [undo]);
  /** Undo: the note goes back to its old number (a quick note is a quick note again) */
  const reattach = () => {
    if (!undo) return;
    const { id, at, wasDraft } = undo;
    setUndo(null);
    update((d) => {
      if (!d.items.some((i) => i.id === id)) return d;
      const back = setSidebar(d, id, true, at);
      return wasDraft ? { ...back, items: back.items.map((i) => (i.id === id ? { ...i, draft: true } : i)) } : back;
    });
  };

  // pointing at the list: the circle fills for WIDEN_MS, then the list widens (and, tucked away, the sidebar peeks)
  const enterList = (e: React.PointerEvent) => {
    placeHold(e);
    window.clearTimeout(widenT.current);
    setArming(true);
    widenT.current = window.setTimeout(() => {
      setArming(false);
      setWide(true);
      if (!shownRef.current) {
        const last = lastRef.current;
        switchTo(last && last !== '+' && pinnedRef.current.includes(last) ? last : '');
        show(true);
      }
    }, WIDEN_MS);
  };
  const leaveList = () => {
    if (drag) return;
    window.clearTimeout(widenT.current);
    setArming(false);
    setWide(false);
  };
  useEffect(() => () => window.clearTimeout(widenT.current), []);

  /** drag a number up or down to give the notes a new order */
  const startDrag = (e: React.PointerEvent, id: string, from: number) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest('.qn-tab-x')) return;
    const y0 = e.clientY;
    const row = (e.currentTarget as HTMLElement).offsetHeight + 4;
    let on = false;
    dragged.current = false;
    const move = (ev: PointerEvent) => {
      const dy = ev.clientY - y0;
      if (!on && Math.abs(dy) < 5) return;
      on = true;
      dragged.current = true;
      setDrag({ id, from, dy, row });
    };
    const up = (ev: PointerEvent) => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      if (!on) return;
      const to = from + Math.round((ev.clientY - y0) / row);
      setDrag(null);
      if (to !== from) update((d) => moveSidebar(d, id, to));
      // the click that ends a drag doesn't switch notes
      window.setTimeout(() => (dragged.current = false), 0);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  };
  /** where a row sits while another one is dragged */
  const shiftOf = (n: number): number => {
    if (!drag) return 0;
    const to = Math.max(0, Math.min(pinned.length - 1, drag.from + Math.round(drag.dy / drag.row)));
    if (n === drag.from) return drag.dy;
    if (drag.from < to && n > drag.from && n <= to) return -drag.row;
    if (drag.from > to && n < drag.from && n >= to) return drag.row;
    return 0;
  };

  const rows = pinned.map((p, n) => (
    <div
      key={p}
      className={`qn-tab-row ${drag?.id === p ? 'dragging' : ''}`}
      style={drag ? { transform: `translateY(${shiftOf(n)}px)` } : undefined}
      onPointerDown={(e) => startDrag(e, p, n)}
    >
      <button
        className={`qn-tab ${shown && view === p ? 'on' : ''}`}
        onClick={() => !dragged.current && (switchTo(p), show())}
        title={`${notesById.get(p)?.title || 'Untitled note'} (drag to move it)`}
      >
        <span className="qn-tab-n">{n + 1}</span>
        <span className="qn-tab-lab">{notesById.get(p)?.title || 'Untitled note'}</span>
      </button>
      <button className="qn-tab-x" onClick={() => detach(p)} title="Take it off the sidebar" aria-label={`Take “${notesById.get(p)?.title || 'Untitled note'}” off the sidebar`}>
        <Icon name="x" size={12} stroke={2.4} />
      </button>
    </div>
  ));
  const tabs = sidebar && (
    <nav
      className={`qn-tabs ${shown && !closing ? 'beside' : 'edge'} ${wide || drag ? 'wide' : ''}`}
      aria-label="Sidebar notes"
      onPointerEnter={enterList}
      onPointerMove={placeHold}
      onPointerLeave={leaveList}
      onMouseDown={(e) => e.preventDefault()}
    >
      <button className={`qn-tab add ${shown && !view ? 'on' : ''}`} onClick={() => (switchTo(''), show(), focusTitle())} title={`New quick note  ${MOD}N`} aria-label="New quick note">
        <Icon name="plus" size={14} stroke={2.4} />
        <span className="qn-tab-lab">New note</span>
      </button>
      {rows}
    </nav>
  );
  // fills beside the pointer while pointing at the list; the list widens when it is full
  const hold =
    arming &&
    !drag &&
    createPortal(
      <span
        ref={holdRef}
        className="qn-hold"
        style={{ transform: `translate(${holdAt.current.x + 12}px, ${holdAt.current.y - 28}px)` }}
        aria-hidden="true"
      >
        <svg className="qn-ring fill" viewBox="0 0 32 32">
          <circle cx="16" cy="16" r="12" pathLength={1} />
        </svg>
      </span>,
      document.body,
    );
  // the Undo pill at the bottom centre, with a circle that runs out in UNDO_MS
  const undoPill =
    undo &&
    createPortal(
      <div key={undo.key} className="qn-undo-pill" role="status">
        <span className="qn-undo-text">“{undo.title}” taken off the sidebar</span>
        <button className="qn-undo" onClick={reattach} aria-label={`Undo: put “${undo.title}” back on the sidebar`}>
          <span className="qn-undo-ico">
            <Icon name="undo" size={13} stroke={2.2} />
            <svg className="qn-ring drain" viewBox="0 0 32 32" aria-hidden="true">
              <circle cx="16" cy="16" r="14" pathLength={1} />
            </svg>
          </span>
          Undo
        </button>
      </div>,
      document.body,
    );

  const openBtn = item && (
    <button className="qn-btn qn-open" onClick={toNotes} title={isDraft ? 'Continue in Notes' : 'Open it full size'}>
      Open <Icon name="chevronRight" size={13} stroke={2.2} />
    </button>
  );
  const num = view ? pinned.indexOf(view) + 1 : 0;
  return (
    <>
      <ConfirmHost />
      <CollectionListHost />
      {tabs}
      {hold}
      {undoPill}
      {item && shown && (
        <aside
          ref={boxRef}
          className={`qn ${sidebar ? 'side' : ''} ${closing ? 'closing' : ''} ${focused ? 'focused' : 'away'}`}
          aria-label={view ? 'Sidebar note' : 'Quick note'}
          onPointerDown={() => (setFocused(true), setPeek(false))}
          onKeyDown={(e) => {
            // ⌘↵ = ✓
            if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
              e.preventDefault();
              e.stopPropagation();
              keep();
            }
          }}
        >
          <header className="qn-head">
            <span className="qn-k" title={`${MOD}N`}>
              {num ? <span className="qn-num">{num}</span> : <Icon name="page" size={14} />}
              {num ? '' : 'Quick note'}
            </span>
            <SidebarSearch exclude={pinned} onPick={addPinned} focusTick={pickTick} />
            {isDraft || !view ? (
              <>
                <button className="qn-round discard" onClick={() => void discard()} title="Discard the note" aria-label="Discard the note">
                  <Icon name="x" size={15} stroke={2.4} />
                </button>
                <button className="qn-round keep" onClick={keep} title={`Done: keep it in Notes, off the sidebar  ${MOD}↵`} aria-label="Done: keep it in Notes">
                  <Icon name="check" size={16} stroke={2.4} />
                </button>
              </>
            ) : (
              <button className="qn-round discard" onClick={tuck} title={`Tuck the sidebar away  ${MOD}N`} aria-label="Tuck the sidebar away">
                <Icon name="chevronRight" size={16} stroke={2.4} />
              </button>
            )}
          </header>
          <NoteEditor key={item.id} item={item} variant="side" actions={openBtn} autoFocus={!peek && !view} onlyWithText={isDraft} onEmptied={emptied} />
        </aside>
      )}
    </>
  );
}

/** the header's search bar: notes to add to the sidebar, suggestions float over the note */
function SidebarSearch({ exclude, onPick, focusTick }: { exclude: string[]; onPick: (id: string) => void; focusTick: number }) {
  const { data } = useStore();
  const [q, setQ] = useState('');
  const [sel, setSel] = useState(0);
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!focusTick) return;
    const t = window.setTimeout(() => ref.current?.focus(), 80);
    return () => window.clearTimeout(t);
  }, [focusTick]);
  const notes = useMemo(
    () => data.items.filter((i) => i.kind === 'note' && !i.draft && !exclude.includes(i.id)).sort((a, b) => (b.lastOpenedAt ?? b.updatedAt) - (a.lastOpenedAt ?? a.updatedAt)),
    [data.items, exclude],
  );
  const hits = useMemo(() => {
    const t = q.trim().toLowerCase();
    return (t ? notes.filter((n) => (n.title || '').toLowerCase().includes(t)) : notes).slice(0, 8);
  }, [notes, q]);
  const pick = (id: string) => {
    onPick(id);
    setQ('');
    setOpen(false);
    ref.current?.blur();
  };
  return (
    <div className={`qn-search ${open ? 'open' : ''}`}>
      <Icon name="plus" size={14} stroke={2.4} />
      <input
        ref={ref}
        value={q}
        placeholder="Add a note…"
        aria-label="Search a note for the sidebar"
        onFocus={() => (setOpen(true), setSel(0))}
        onBlur={() => setOpen(false)}
        onChange={(e) => (setQ(e.target.value), setSel(0), setOpen(true))}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            setSel((n) => Math.max(0, Math.min(hits.length - 1, n + (e.key === 'ArrowDown' ? 1 : -1))));
          } else if (e.key === 'Enter' && hits[sel]) {
            e.preventDefault();
            e.stopPropagation();
            pick(hits[sel].id);
          } else if (e.key === 'Escape') {
            e.stopPropagation();
            setQ('');
            ref.current?.blur();
          }
        }}
      />
      {open && (
        <div className="qn-pick-list" role="listbox" onMouseDown={(e) => e.preventDefault()}>
          {hits.map((n, k) => (
            <button key={n.id} role="option" aria-selected={k === sel} className={k === sel ? 'on' : ''} onMouseMove={() => setSel(k)} onClick={() => pick(n.id)}>
              <span>{n.title || 'Untitled note'}</span>
              <small className="muted">{n.space === 'pages' ? 'Notes' : 'Library'}</small>
            </button>
          ))}
          {!hits.length && <p className="muted">{notes.length ? 'No note with that name.' : 'Every note is on the sidebar already.'}</p>}
        </div>
      )}
    </div>
  );
}
