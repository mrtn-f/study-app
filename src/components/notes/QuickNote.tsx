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
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import type { Item } from '../../types';
import { useStore } from '../../store';
import { useNav } from '../../nav';
import { Icon } from '../Icon';
import { toast } from '../Toast';
import { MOD } from '../Search';
import { dropEmptyDrafts, isEmptyNote, newNote, uncreate } from '../../lib/notes';
import { NoteEditor } from './NoteEditor';
import { caretInto } from '../../lib/titleRow';
import { ConfirmHost, confirmNote } from './Confirm';
import { CollectionListHost } from './Collections';

const listeners = new Set<() => void>();
/** open the quick note (or the New note box on the Notes screen) */
export const openQuickNote = () => listeners.forEach((l) => l());
/** the Notes start screen listens for this to open its New note box instead */
export const FRESH_EVENT = 'mystudy:fresh-note';

export function QuickNoteHost() {
  const { data, update } = useStore();
  const nav = useNav();
  const [id, setId] = useState('');
  /** the window's note while it isn't stored (nothing written yet, or everything deleted again) */
  const [ghost, setGhost] = useState<Item | null>(null);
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
  const idRef = useRef(id);
  idRef.current = id;
  const stored = id ? data.items.find((i) => i.id === id) : undefined;
  const item = stored ?? (ghost && ghost.id === id ? ghost : undefined);

  // a quick note left empty when the app was closed is dropped; one with text waits for the next ⌘N
  const restored = useRef(false);
  useEffect(() => update(dropEmptyDrafts), [update]);
  useEffect(() => {
    if (restored.current || !data.items.length) return;
    restored.current = true;
    const left = data.items.find((i) => i.draft && !isEmptyNote(i));
    if (left) {
      setShown(false);
      setId(left.id);
    }
  }, [data.items]);

  const open = useCallback(() => {
    const n = navRef.current;
    const toBox = n.page === 'start' || (n.page === 'pages' && !n.pageId);
    const cur = idRef.current;
    if (toBox) {
      // the Start page and the Notes screen always use the New note box
      if (cur) {
        if (!dataRef.current.items.some((i) => i.id === cur)) setId('');
        else if (shownRef.current) {
          setClosing(true);
          window.setTimeout(() => {
            setShown(false);
            setClosing(false);
          }, 260);
        }
      }
      if (n.page === 'start') {
        n.go('pages');
        window.setTimeout(() => window.dispatchEvent(new Event(FRESH_EVENT)), 120);
      } else window.dispatchEvent(new Event(FRESH_EVENT));
      return;
    }
    if (cur) {
      if (shownRef.current) {
        // ⌘N again: tuck the window away, the text stays
        setClosing(true);
        window.setTimeout(() => {
          setShown(false);
          setClosing(false);
        }, 260);
      } else {
        setClosing(false);
        setFocused(true);
        setShown(true);
        window.setTimeout(() => {
          // the title is the first row of the note's text (lib/titleRow.ts)
          const row = boxRef.current?.querySelector<HTMLElement>('.ne-title-row');
          if (!row) return;
          (row.parentElement as HTMLElement | null)?.focus();
          caretInto(row);
        }, 60);
      }
      return;
    }
    // stored only once something is written in it
    const note = newNote({ draft: true });
    setGhost(note);
    setClosing(false);
    setFocused(true);
    setShown(true);
    setId(note.id);
  }, []);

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

  // the note was deleted elsewhere meanwhile (an unstored note is the ghost, so it stays)
  useEffect(() => {
    if (id && !item) setId('');
  }, [id, item]);

  // clicking into the app dims the window a little; clicking it brings it back
  useEffect(() => {
    if (!id || !shown) return;
    const down = (e: PointerEvent) => {
      const t = e.target as HTMLElement;
      if (t.closest('.fp-pop, .rt-pop, .nc-back')) return;
      setFocused(!!boxRef.current?.contains(t));
    };
    document.addEventListener('pointerdown', down, true);
    return () => document.removeEventListener('pointerdown', down, true);
  }, [id, shown]);

  const close = (after?: () => void) => {
    setClosing(true);
    window.setTimeout(() => {
      setId('');
      setClosing(false);
      setShown(true);
      after?.();
    }, 260);
  };
  const keep = () => {
    if (!item || !stored) return close();
    if (isEmptyNote(item)) update((d) => uncreate(d, item.id));
    else {
      update((d) => ({ ...d, items: d.items.map((i) => (i.id === item.id ? { ...i, draft: undefined } : i)) }));
      const nid = item.id;
      toast(`“${item.title}” is in your Notes`, { label: 'Open', run: () => navRef.current.openPage(nid) });
    }
    close();
  };
  const discard = async () => {
    if (!item || !stored) return close();
    if (!isEmptyNote(item) && !(await confirmNote({ title: 'Discard this note?', text: 'What you wrote here is deleted and not kept in the Bin.', yes: 'Discard', danger: true }))) return;
    const nid = item.id;
    close(() => update((d) => uncreate(d, nid)));
  };
  const toNotes = () => {
    if (!item) return;
    const kept = { ...item, draft: undefined };
    update((d) => (d.items.some((i) => i.id === item.id) ? { ...d, items: d.items.map((i) => (i.id === item.id ? kept : i)) } : { ...d, items: [...d.items, kept] }));
    const nid = item.id;
    close(() => navRef.current.openPage(nid));
  };

  return (
    <>
      <ConfirmHost />
      <CollectionListHost />
      {item && shown && (
        <aside ref={boxRef} className={`qn ${closing ? 'closing' : ''} ${focused ? 'focused' : 'away'}`} aria-label="Quick note" onPointerDown={() => setFocused(true)} onKeyDown={(e) => {
            // ⌘↵ = ✓ keep it
            if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
              e.preventDefault();
              e.stopPropagation();
              keep();
            }
          }}>
          <header className="qn-head">
            <span className="qn-k">
              <Icon name="page" size={14} /> Quick note <kbd>{MOD}N</kbd>
            </span>
            <span className="flex1" />
            <button className="qn-btn" onClick={toNotes} title="Open it in Notes">
              <Icon name="chevronRight" size={14} stroke={2.2} /> Open
            </button>
            <button className="qn-round discard" onClick={() => void discard()} title="Discard the note" aria-label="Discard the note">
              <Icon name="x" size={15} stroke={2.4} />
            </button>
            <button className="qn-round keep" onClick={keep} title={`Keep the note and close  ${MOD}↵`} aria-label="Keep the note and close">
              <Icon name="check" size={16} stroke={2.4} />
            </button>
          </header>
          <NoteEditor item={item} variant="side" autoFocus onlyWithText onEmptied={setGhost} />
        </aside>
      )}
    </>
  );
}
