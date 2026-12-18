/*
 * ⌘N from anywhere: a new note. On the Start page it goes to Notes and opens the "New note" box there, on the Notes
 * start screen it opens that box; everywhere else a side window slides in on the right with a fresh note. The window
 * doesn't block the app: click back into the page you were on and into the note again as often as you like. ⌘N while
 * the window is open tucks it away and keeps the text; the next ⌘N brings the same note back. The note saves as you
 * type and is listed in Notes as soon as something is written in it (it stays a `draft` until kept); until then, and
 * again once everything is deleted, it exists only in the window (`ghost`), so an untouched ⌘N leaves nothing behind.
 * On the Start page and the Notes screen ⌘N always goes to the New note box: a side note with text is tucked away
 * (the next ⌘N elsewhere brings it back), an empty one is dropped.
 *   ✓        keep it, close the window; the next ⌘N starts a fresh note (an empty note simply disappears)
 *   ✕        discard it: deleted from Notes too (asks first when something was written)
 *   ↗ Notes  continue writing in the Notes section
 *
 * Sidebar notes: any note can be pinned to the window (pin button, "Add a note…", ⌘K). With at least one pinned the
 * window becomes a sidebar with a numbered switcher beside it: a dashed + (a new quick note, as above) and 1, 2, 3 …
 * for the pinned notes. ⌘N then toggles the sidebar everywhere and shows the entry used last (`qn.last`). Tucked away,
 * the numbers stay at the right edge of the screen; pointing at them opens the sidebar ("peek": it tucks itself away
 * again when the pointer moves off, unless you clicked into it). Pinned ids: `settings.ui['qn.pinned']`
 * (`sidebarIds` / `setSidebar` in lib/sidebarNotes.ts).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Item } from '../../types';
import { useStore, useUi } from '../../store';
import { useNav } from '../../nav';
import { Icon } from '../Icon';
import { toast } from '../Toast';
import { MOD } from '../Search';
import { dropEmptyDrafts, isEmptyNote, newNote, uncreate } from '../../lib/notes';
import { setSidebar, sidebarIds, SIDEBAR_LAST } from '../../lib/sidebarNotes';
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
/** open the sidebar with the note picker (⌘K "Add a note to the sidebar") */
export const pickSidebarNote = () => window.dispatchEvent(new CustomEvent(SIDEBAR_EVENT, { detail: { pick: true } }));
/** pin a note to the sidebar and show it there (⌘K "Pin this note to the sidebar") */
export const pinToSidebar = (id: string) => window.dispatchEvent(new CustomEvent(SIDEBAR_EVENT, { detail: { id } }));

const PANEL = 440;
const ANIM = 260;

export function QuickNoteHost() {
  const { data, update } = useStore();
  const { ui, setUi } = useUi();
  const nav = useNav();
  /** the quick note in the + slot (a draft, or the unstored ghost) */
  const [draftId, setDraftId] = useState('');
  /** the window's note while it isn't stored (nothing written yet, or everything deleted again) */
  const [ghost, setGhost] = useState<Item | null>(null);
  /** which entry the window shows: '' = the quick note, else a pinned note's id */
  const [view, setView] = useState('');
  const [picking, setPicking] = useState(false);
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
  const pinnedItem = view ? notesById.get(view) : undefined;
  const item = view ? pinnedItem : draft;
  const sidebar = pinned.length > 0;
  const lastRef = useRef(ui[SIDEBAR_LAST] ?? '');
  lastRef.current = ui[SIDEBAR_LAST] ?? '';

  // a quick note left empty when the app was closed is dropped; one with text waits for the next ⌘N
  const restored = useRef(false);
  useEffect(() => update(dropEmptyDrafts), [update]);
  useEffect(() => {
    if (restored.current || !data.items.length) return;
    restored.current = true;
    const left = data.items.find((i) => i.draft && !isEmptyNote(i));
    if (left) setDraftId(left.id);
    // with sidebar notes (or a left-over draft) the app starts with the window tucked away
    if (left || sidebarIds(data).length) setShown(false);
  }, [data]);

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
    setPicking(false);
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
      setPicking(false);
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
    const cur = draftRef.current;
    if (toBox) {
      // the Start page and the Notes screen always use the New note box
      if (cur) {
        if (!dataRef.current.items.some((i) => i.id === cur)) setDraftId('');
        else if (shownRef.current) tuck();
      }
      if (n.page === 'start') {
        n.go('pages');
        window.setTimeout(() => window.dispatchEvent(new Event(FRESH_EVENT)), 120);
      } else window.dispatchEvent(new Event(FRESH_EVENT));
      return;
    }
    setView('');
    if (cur) {
      if (shownRef.current) tuck();
      else {
        show();
        focusTitle();
      }
      return;
    }
    // stored only once something is written in it
    ensureDraft();
    show();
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

  // ⌘K: pick a note for the sidebar, or pin the note that is open
  useEffect(() => {
    const on = (e: Event) => {
      const { pick, id } = (e as CustomEvent<{ pick?: boolean; id?: string }>).detail ?? {};
      if (pick) {
        if (!view && !draftRef.current) ensureDraft();
        show();
        setPicking(true);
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
  }, [ensureDraft, show, switchTo, update, view]);

  // the quick note was deleted elsewhere meanwhile (an unstored note is the ghost, so it stays)
  useEffect(() => {
    if (draftId && !draft) setDraftId('');
  }, [draftId, draft]);
  // a pinned note was unpinned or deleted elsewhere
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
    setPicking(false);
    window.setTimeout(() => {
      setDraftId('');
      setClosing(false);
      // with sidebar notes the numbers stay at the screen edge
      setShown(!pinnedRef.current.length);
      after?.();
    }, ANIM);
  };
  const keep = () => {
    if (view) return tuck();
    if (!draft || !draftStored) return close();
    if (isEmptyNote(draft)) update((d) => uncreate(d, draft.id));
    else {
      update((d) => ({ ...d, items: d.items.map((i) => (i.id === draft.id ? { ...i, draft: undefined } : i)) }));
      const nid = draft.id;
      toast(`“${draft.title}” is in your Notes`, { label: 'Open', run: () => navRef.current.openPage(nid) });
    }
    close();
  };
  const discard = async () => {
    if (!draft || !draftStored) return close();
    if (!isEmptyNote(draft) && !(await confirmNote({ title: 'Discard this note?', text: 'What you wrote here is deleted and not kept in the Bin.', yes: 'Discard', danger: true }))) return;
    const nid = draft.id;
    close(() => update((d) => uncreate(d, nid)));
  };
  const toNotes = () => {
    if (!item) return;
    const nid = item.id;
    if (view) {
      tuck();
      return item.space === 'pages' ? navRef.current.openPage(nid) : navRef.current.openItem(nid);
    }
    const kept = { ...item, draft: undefined };
    update((d) => (d.items.some((i) => i.id === item.id) ? { ...d, items: d.items.map((i) => (i.id === item.id ? kept : i)) } : { ...d, items: [...d.items, kept] }));
    close(() => navRef.current.openPage(nid));
  };
  /** the quick note joins the sidebar (it is kept); a pinned note leaves it */
  const togglePin = async () => {
    if (!item) return;
    if (view) {
      const ok = await confirmNote({ title: `Take “${item.title}” off the sidebar?`, text: 'The note stays in your notes.', yes: 'Remove' });
      if (!ok) return;
      const rest = pinned.filter((p) => p !== view);
      update((d) => setSidebar(d, view, false));
      if (rest.length) switchTo(rest[Math.max(0, pinned.indexOf(view) - 1)]);
      else switchTo('');
      return;
    }
    if (!draftStored || isEmptyNote(draft!)) return toast('Write something first, then pin it to the sidebar');
    const nid = draftStored.id;
    update((d) => setSidebar(d, nid, true));
    setDraftId('');
    setView(nid);
    setUi(SIDEBAR_LAST, nid);
    toast(`“${draftStored.title}” is on the sidebar`);
  };
  const addPinned = (id: string) => {
    update((d) => setSidebar(d, id, true));
    switchTo(id);
    setPicking(false);
  };

  const tabs = sidebar && (
    <nav
      className={`qn-tabs ${shown && !closing ? 'beside' : 'edge'}`}
      aria-label="Sidebar notes"
      onPointerEnter={() => {
        if (shownRef.current) return;
        const last = lastRef.current;
        switchTo(last && last !== '+' && pinned.includes(last) ? last : '');
        show(true);
      }}
      onMouseDown={(e) => e.preventDefault()}
    >
      <button className={`qn-tab add ${shown && !view ? 'on' : ''}`} onClick={() => (switchTo(''), show(), focusTitle())} title={`New quick note  ${MOD}N`} aria-label="New quick note">
        <Icon name="plus" size={14} stroke={2.4} />
        <span className="qn-tab-lab">{draftStored && !isEmptyNote(draftStored) ? draftStored.title : 'New note'}</span>
      </button>
      {pinned.map((p, n) => (
        <button key={p} className={`qn-tab ${shown && view === p ? 'on' : ''}`} onClick={() => (switchTo(p), show())} title={notesById.get(p)?.title}>
          <span className="qn-tab-n">{n + 1}</span>
          <span className="qn-tab-lab">{notesById.get(p)?.title || 'Untitled note'}</span>
        </button>
      ))}
    </nav>
  );

  const isPinned = !!view;
  return (
    <>
      <ConfirmHost />
      <CollectionListHost />
      {tabs}
      {(item || picking) && shown && (
        <aside
          ref={boxRef}
          className={`qn ${sidebar ? 'side' : ''} ${closing ? 'closing' : ''} ${focused ? 'focused' : 'away'}`}
          aria-label={isPinned ? 'Sidebar note' : 'Quick note'}
          onPointerDown={() => (setFocused(true), setPeek(false))}
          onKeyDown={(e) => {
            // ⌘↵ = ✓ keep it
            if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
              e.preventDefault();
              e.stopPropagation();
              keep();
            }
          }}
        >
          <header className="qn-head">
            <span className="qn-k">
              <Icon name="page" size={14} /> {isPinned ? `Sidebar ${pinned.indexOf(view) + 1}` : 'Quick note'} <kbd>{MOD}N</kbd>
            </span>
            <span className="flex1" />
            <button className={`qn-round pin ${isPinned ? 'on' : ''}`} onClick={() => void togglePin()} title={isPinned ? 'Take it off the sidebar' : 'Pin it to the sidebar'} aria-label={isPinned ? 'Take it off the sidebar' : 'Pin it to the sidebar'} aria-pressed={isPinned}>
              <Icon name="pin" size={14} />
            </button>
            <button className={`qn-round add ${picking ? 'on' : ''}`} onClick={() => setPicking((p) => !p)} title="Add a note to the sidebar" aria-label="Add a note to the sidebar">
              <Icon name="plus" size={15} stroke={2.2} />
            </button>
            {item && (
              <button className="qn-btn" onClick={toNotes} title={isPinned ? 'Open it full size' : 'Open it in Notes'}>
                <Icon name="chevronRight" size={14} stroke={2.2} /> Open
              </button>
            )}
            {isPinned ? (
              <button className="qn-round discard" onClick={tuck} title={`Tuck the sidebar away  ${MOD}N`} aria-label="Tuck the sidebar away">
                <Icon name="chevronRight" size={16} stroke={2.4} />
              </button>
            ) : (
              <>
                <button className="qn-round discard" onClick={() => void discard()} title="Discard the note" aria-label="Discard the note">
                  <Icon name="x" size={15} stroke={2.4} />
                </button>
                <button className="qn-round keep" onClick={keep} title={`Keep the note and close  ${MOD}↵`} aria-label="Keep the note and close">
                  <Icon name="check" size={16} stroke={2.4} />
                </button>
              </>
            )}
          </header>
          {picking && <SidebarPicker exclude={pinned} onPick={addPinned} onClose={() => setPicking(false)} />}
          {item &&
            (isPinned ? (
              <NoteEditor key={item.id} item={item} variant="side" />
            ) : (
              <NoteEditor key={item.id} item={item} variant="side" autoFocus={!picking && !peek} onlyWithText onEmptied={setGhost} />
            ))}
        </aside>
      )}
    </>
  );
}

/** search box + list of notes to pin to the sidebar */
function SidebarPicker({ exclude, onPick, onClose }: { exclude: string[]; onPick: (id: string) => void; onClose: () => void }) {
  const { data } = useStore();
  const [q, setQ] = useState('');
  const [sel, setSel] = useState(0);
  const notes = useMemo(
    () => data.items.filter((i) => i.kind === 'note' && !i.draft && !exclude.includes(i.id)).sort((a, b) => (b.lastOpenedAt ?? b.updatedAt) - (a.lastOpenedAt ?? a.updatedAt)),
    [data.items, exclude],
  );
  const hits = useMemo(() => {
    const t = q.trim().toLowerCase();
    return (t ? notes.filter((n) => (n.title || '').toLowerCase().includes(t)) : notes).slice(0, 8);
  }, [notes, q]);
  return (
    <div className="qn-pick">
      <input
        autoFocus
        value={q}
        placeholder="Add a note to the sidebar… search"
        aria-label="Search a note for the sidebar"
        onChange={(e) => (setQ(e.target.value), setSel(0))}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            setSel((n) => Math.max(0, Math.min(hits.length - 1, n + (e.key === 'ArrowDown' ? 1 : -1))));
          } else if (e.key === 'Enter' && hits[sel]) {
            e.preventDefault();
            onPick(hits[sel].id);
          } else if (e.key === 'Escape') {
            e.stopPropagation();
            onClose();
          }
        }}
      />
      <div className="qn-pick-list" role="listbox">
        {hits.map((n, k) => (
          <button key={n.id} role="option" aria-selected={k === sel} className={k === sel ? 'on' : ''} onMouseMove={() => setSel(k)} onClick={() => onPick(n.id)}>
            <span>{n.title || 'Untitled note'}</span>
            <small className="muted">{n.space === 'pages' ? 'Notes' : 'Library'}</small>
          </button>
        ))}
        {!hits.length && <p className="muted">{notes.length ? 'No note with that name.' : 'Every note is on the sidebar already.'}</p>}
      </div>
    </div>
  );
}
