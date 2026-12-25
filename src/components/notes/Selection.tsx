/*
 * Selecting several notes at once — on the Notes screen, in a collection view / "All n" window and in the Notes
 * sidebar. One selection is shared by all of them, so notes picked in the sidebar and on the screen add up.
 *
 * - ⌘-click (Ctrl-click) adds or removes a note, ⇧-click selects the range from the last picked note in that list.
 *   The "Select" button turns on selecting (for touch screens): then a plain click picks too. While anything is
 *   selected, a plain click keeps picking.
 * - A bar at the bottom (`NoteSelectionHost`, mounted in App): n selected · Select all · Move… · Pin · Export… ·
 *   Delete · ✕. Esc or ✕ ends it, so does leaving Notes.
 */
import { useEffect, useMemo, useState, useSyncExternalStore, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import { useStore } from '../../store';
import { useNav } from '../../nav';
import { Icon } from '../Icon';
import { Popover } from '../FolderPicker';
import { toast } from '../Toast';
import { restore } from '../../lib/bin';
import { binNotes, moveNotes, pinNotes } from '../../lib/noteBatch';
import { isCollection, isNote } from '../../lib/notes';
import { confirmNote } from './Confirm';
import { openNoteExport } from './ExportDialog';
import '../../styles/notes-batch.css';

interface Sel {
  ids: string[];
  /** "Select" was pressed: a plain click picks */
  mode: boolean;
}
let state: Sel = { ids: [], mode: false };
let anchor = '';
/** the list the last pick came from (for ⇧-click ranges and Select all) */
let scope: string[] = [];
const subs = new Set<() => void>();
const set = (next: Partial<Sel>) => {
  state = { ...state, ...next };
  subs.forEach((f) => f());
};
const subscribe = (f: () => void) => (subs.add(f), () => void subs.delete(f));

export function useNoteSelection() {
  const s = useSyncExternalStore(subscribe, () => state);
  return useMemo(() => ({ ...s, active: s.mode || s.ids.length > 0, has: (id: string) => s.ids.includes(id) }), [s]);
}

export const clearNoteSelection = () => {
  anchor = '';
  if (state.ids.length || state.mode) set({ ids: [], mode: false });
};
/** the "Select" button: start picking (with the notes of that list known for Select all) or stop */
export function toggleSelectMode(order: string[]) {
  if (state.mode || state.ids.length) return clearNoteSelection();
  scope = order;
  set({ mode: true });
}

/**
 * A click on a note anywhere notes are listed. Returns true when the click picked (then the note isn't opened).
 * `order` = the notes of that list in the order shown.
 */
export function pickNote(e: { metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; preventDefault?: () => void }, id: string, order: string[]): boolean {
  const toggle = () => set({ ids: state.ids.includes(id) ? state.ids.filter((x) => x !== id) : [...state.ids, id] });
  if (e.metaKey || e.ctrlKey) {
    scope = order;
    toggle();
    anchor = id;
  } else if (e.shiftKey && (anchor || state.ids.length) && order.includes(id)) {
    const from = order.indexOf(anchor && order.includes(anchor) ? anchor : id);
    const to = order.indexOf(id);
    const range = order.slice(Math.min(from, to), Math.max(from, to) + 1);
    scope = order;
    set({ ids: [...new Set([...state.ids, ...range])] });
  } else if (state.mode || state.ids.length) {
    scope = order;
    toggle();
    anchor = id;
  } else return false;
  e.preventDefault?.();
  return true;
}

/** the round tick on a selected note card (shown on every card while selecting) */
export function SelectMark({ on, style }: { on: boolean; style?: CSSProperties }) {
  return (
    <span className={`ns-mark ${on ? 'on' : ''}`} style={style} aria-hidden="true">
      <Icon name="check" size={11} stroke={3} />
    </span>
  );
}

/** "Select" / "Done" beside a list of notes (`icon`: only a small icon button, on the Notes start page) */
export function SelectButton({ order, icon }: { order: string[]; icon?: boolean }) {
  const sel = useNoteSelection();
  const title = sel.active ? 'Stop selecting (Esc)' : 'Select several notes (or ⌘-click / ⇧-click them)';
  if (icon)
    return (
      <button className={`ph-round ${sel.active ? 'on' : ''}`} onClick={() => toggleSelectMode(order)} aria-pressed={sel.active} aria-label="Select notes" title={title}>
        <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M20 12v5a3 3 0 0 1-3 3H7a3 3 0 0 1-3-3V7a3 3 0 0 1 3-3h8M9 11l3 3 8-8" />
        </svg>
      </button>
    );
  return (
    <button className={`btn ghost small ns-toggle ${sel.active ? 'on' : ''}`} onClick={() => toggleSelectMode(order)} title={title}>
      <Icon name={sel.active ? 'x' : 'check'} size={13} /> {sel.active ? 'Done' : 'Select'}
    </button>
  );
}

/** the bar with what can be done to the selected notes */
export function NoteSelectionHost() {
  const { data, update } = useStore();
  const nav = useNav();
  const sel = useNoteSelection();
  const [move, setMove] = useState<DOMRect | null>(null);
  const notes = data.items.filter((i) => isNote(i) && sel.ids.includes(i.id));

  // leaving Notes ends selecting
  useEffect(() => {
    if (nav.page !== 'pages') clearNoteSelection();
  }, [nav.page]);
  // notes that are gone (deleted, moved to the Library) drop out
  useEffect(() => {
    if (notes.length !== sel.ids.length) set({ ids: notes.map((n) => n.id) });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [notes.length, sel.ids.length]);
  useEffect(() => {
    if (!sel.active) return;
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || document.querySelector('.nc-back, .fp-pop, .modal-back')) return;
      clearNoteSelection();
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [sel.active]);

  if (!sel.active) return null;
  const n = notes.length;
  const ids = notes.map((x) => x.id);
  const label = `${n} note${n === 1 ? '' : 's'}`;
  const allPinned = n > 0 && notes.every((x) => x.pinned);
  const colls = data.folders.filter(isCollection);
  const inScope = scope.filter((id) => data.items.some((i) => i.id === id));

  const del = async () => {
    if (!(await confirmNote({ title: `Delete ${label}?`, text: 'They go to the Bin for 14 days.', yes: 'Delete', danger: true }))) return;
    let entries: string[] = [];
    update((d) => {
      const r = binNotes(d, ids);
      entries = r.entryIds;
      return r.data;
    });
    clearNoteSelection();
    toast(`${label} moved to the Bin`, { label: 'Undo', run: () => entries.forEach((e) => restore(update, e)) });
  };
  const moveTo = async (id: string | null) => {
    setMove(null);
    const name = id ? (data.folders.find((f) => f.id === id)?.name ?? 'the collection') : '';
    // notes already in another collection leave it: ask first (like moving one note)
    const leaving = notes.filter((x) => x.folderId && x.folderId !== id).length;
    if (leaving && !(await confirmNote({ title: id ? `Move ${label} to “${name}”?` : `Take ${label} out of their collections?`, text: `${leaving === n ? 'They leave' : `${leaving} of them leave`} the collection they are in now.`, yes: id ? 'Move' : 'Take out' }))) return;
    update((d) => moveNotes(d, ids, id));
    toast(id ? `Moved ${label} to ${name}` : `${label} taken out of their collections`);
  };

  return createPortal(
    <div className="ns-bar" role="toolbar" aria-label="Selected notes">
      <b className="ns-count">{n ? `${n} selected` : 'Pick notes'}</b>
      {inScope.length > n && (
        <button className="ns-btn" onClick={() => set({ ids: [...new Set([...state.ids, ...inScope])] })}>
          Select all
        </button>
      )}
      <span className="ns-sep" />
      <button className="ns-btn" disabled={!n} onClick={(e) => setMove(e.currentTarget.getBoundingClientRect())}>
        <Icon name="folder" size={14} /> Move…
      </button>
      <button className="ns-btn" disabled={!n} onClick={() => update((d) => pinNotes(d, ids, !allPinned))}>
        <Icon name="pin" size={14} /> {allPinned ? 'Unpin' : 'Pin'}
      </button>
      <button className="ns-btn" disabled={!n} onClick={() => openNoteExport(ids)}>
        <Icon name="download" size={14} /> Export…
      </button>
      <button className="ns-btn danger" disabled={!n} onClick={() => void del()}>
        <Icon name="trash" size={14} /> Delete
      </button>
      <button className="ns-x" onClick={clearNoteSelection} aria-label="Stop selecting" title="Stop selecting (Esc)">
        <Icon name="x" size={14} stroke={2.4} />
      </button>
      {move && (
        <Popover at={move} onClose={() => setMove(null)} width={240}>
          <p className="fp-k">Move {label} to</p>
          <div className="fp-list">
            <button className="fp-row" onClick={() => void moveTo(null)}>
              <Icon name="x" size={13} /> No collection
            </button>
            {colls
              .slice()
              .sort((a, b) => a.name.localeCompare(b.name))
              .map((f) => (
                <button key={f.id} className="fp-row" onClick={() => void moveTo(f.id)}>
                  <span className="dot" style={{ background: f.color }} /> {f.name}
                </button>
              ))}
          </div>
        </Popover>
      )}
    </div>,
    document.body,
  );
}
