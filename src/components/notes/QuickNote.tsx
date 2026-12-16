/*
 * ⌘P from anywhere: a new note. On the Notes start screen it opens the "New note" box there; everywhere else a side
 * window slides in on the right with a fresh note. The window doesn't block the app: click back into the page you were
 * on and into the note again as often as you like. The note saves as you type (it is a `draft` until kept):
 *   ✓        keep it and close the window (an empty note simply disappears)
 *   ✕        discard it (asks first when something was written)
 *   ↗ Notes  continue writing in the Notes section
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { useStore } from '../../store';
import { useNav } from '../../nav';
import { Icon } from '../Icon';
import { toast } from '../Toast';
import { MOD } from '../Search';
import { dropEmptyDrafts, isEmptyNote, newNote, uncreate } from '../../lib/notes';
import { NoteEditor } from './NoteEditor';
import { ConfirmHost, confirmNote } from './Confirm';

const listeners = new Set<() => void>();
/** open the quick note (or the New note box on the Notes screen) */
export const openQuickNote = () => listeners.forEach((l) => l());
/** the Notes start screen listens for this to open its New note box instead */
export const FRESH_EVENT = 'mystudy:fresh-note';

export function QuickNoteHost() {
  const { data, update } = useStore();
  const nav = useNav();
  const [id, setId] = useState('');
  const [closing, setClosing] = useState(false);
  const [focused, setFocused] = useState(true);
  const boxRef = useRef<HTMLElement>(null);
  const navRef = useRef(nav);
  navRef.current = nav;
  const idRef = useRef(id);
  idRef.current = id;
  const item = id ? data.items.find((i) => i.id === id) : undefined;

  // a quick note left empty when the app was closed
  useEffect(() => update(dropEmptyDrafts), [update]);

  const open = useCallback(() => {
    const n = navRef.current;
    if (idRef.current) {
      boxRef.current?.querySelector<HTMLElement>('.rt')?.focus();
      return;
    }
    if (n.page === 'pages' && !n.pageId) {
      window.dispatchEvent(new Event(FRESH_EVENT));
      return;
    }
    const note = newNote({ draft: true });
    update((d) => ({ ...d, items: [...d.items, note] }));
    setClosing(false);
    setFocused(true);
    setId(note.id);
  }, [update]);

  useEffect(() => {
    listeners.add(open);
    const key = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'p') {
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

  // the note was deleted / moved elsewhere meanwhile
  useEffect(() => {
    if (id && !item) setId('');
  }, [id, item]);

  // clicking into the app dims the window a little; clicking it brings it back
  useEffect(() => {
    if (!id) return;
    const down = (e: PointerEvent) => {
      const t = e.target as HTMLElement;
      if (t.closest('.fp-pop, .rt-pop, .nc-back')) return;
      setFocused(!!boxRef.current?.contains(t));
    };
    document.addEventListener('pointerdown', down, true);
    return () => document.removeEventListener('pointerdown', down, true);
  }, [id]);

  const close = (after?: () => void) => {
    setClosing(true);
    window.setTimeout(() => {
      setId('');
      setClosing(false);
      after?.();
    }, 260);
  };
  const keep = () => {
    if (!item) return close();
    if (isEmptyNote(item)) update((d) => uncreate(d, item.id));
    else {
      update((d) => ({ ...d, items: d.items.map((i) => (i.id === item.id ? { ...i, draft: undefined } : i)) }));
      const nid = item.id;
      toast(`“${item.title}” is in your Notes`, { label: 'Open', run: () => navRef.current.openPage(nid) });
    }
    close();
  };
  const discard = async () => {
    if (!item) return close();
    if (!isEmptyNote(item) && !(await confirmNote({ title: 'Discard this note?', text: 'What you wrote here is deleted and not kept in the Bin.', yes: 'Discard', danger: true }))) return;
    const nid = item.id;
    close(() => update((d) => uncreate(d, nid)));
  };
  const toNotes = () => {
    if (!item) return;
    update((d) => ({ ...d, items: d.items.map((i) => (i.id === item.id ? { ...i, draft: undefined } : i)) }));
    const nid = item.id;
    close(() => navRef.current.openPage(nid));
  };

  return (
    <>
      <ConfirmHost />
      {item && (
        <aside ref={boxRef} className={`qn ${closing ? 'closing' : ''} ${focused ? 'focused' : 'away'}`} aria-label="Quick note" onPointerDown={() => setFocused(true)}>
          <header className="qn-head">
            <span className="qn-k">
              <Icon name="page" size={14} /> Quick note <kbd>{MOD}P</kbd>
            </span>
            <span className="flex1" />
            <button className="qn-btn" onClick={toNotes} title="Continue in Notes">
              <Icon name="chevronRight" size={14} stroke={2.2} /> Notes
            </button>
            <button className="qn-round keep" onClick={keep} title="Keep the note and close" aria-label="Keep the note and close">
              <Icon name="check" size={16} stroke={2.4} />
            </button>
            <button className="qn-round discard" onClick={() => void discard()} title="Discard the note" aria-label="Discard the note">
              <Icon name="x" size={15} stroke={2.4} />
            </button>
          </header>
          <NoteEditor item={item} variant="side" autoFocus />
        </aside>
      )}
    </>
  );
}
