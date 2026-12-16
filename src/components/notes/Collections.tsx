/*
 * Collections on the Notes screen: each one is a stack of rounded cards — the newest note on top, the next two fanned
 * out behind it. Pointing at a stack lifts the two back cards into a row above it, joined by a fourth card ("All n")
 * that opens a list of every note in the collection (headline + first line). Clicking the stack opens the collection.
 * Notes can be dropped onto a stack to put them in.
 */
import { useEffect, useState, type CSSProperties, type DragEvent } from 'react';
import { createPortal } from 'react-dom';
import type { Folder, Item } from '../../types';
import { Icon } from '../Icon';
import { ITEM_MIME } from '../WindowManager';
import { isEmptyNote, isNote, notesIn, snippet } from '../../lib/notes';
import { timeAgo } from '../../lib/actions';
import { useStore, useUi } from '../../store';
import { useNav } from '../../nav';
import { Md } from '../CardView';

function Mini({ n, className, style, onClick }: { n?: Item; className: string; style?: CSSProperties; onClick?: (e: React.MouseEvent) => void }) {
  return (
    <div className={`cs-card ${className}`} style={style} onClick={onClick} role={onClick ? 'button' : undefined}>
      {n && (
        <>
          <b>{n.title}</b>
          <span>{snippet(n.content, n.title, 220) || 'Empty note'}</span>
        </>
      )}
    </div>
  );
}

export function CollectionStack({
  c,
  notes,
  onOpen,
  onOpenNote,
  onDropNote,
  i = 0,
}: {
  i?: number;
  c: Folder;
  notes: Item[];
  onOpen: () => void;
  onOpenNote: (id: string) => void;
  onDropNote: (id: string) => void;
}) {
  const [list, setList] = useState(false);
  const [over, setOver] = useState(false);
  const [top, second, third] = notes;
  const drop = (e: DragEvent) => {
    const id = e.dataTransfer.getData(ITEM_MIME);
    setOver(false);
    if (id) {
      e.preventDefault();
      onDropNote(id);
    }
  };
  return (
    <div
      className={`cstack n${Math.min(3, notes.length)} ${over ? 'over' : ''}`}
      style={{ '--cc': c.color, '--i': i } as CSSProperties}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes(ITEM_MIME)) {
          e.preventDefault();
          setOver(true);
        }
      }}
      onDragLeave={() => setOver(false)}
      onDrop={drop}
    >
      <div className="cs-stage">
        {notes.length > 1 && (
          <button className="cs-card cs-more" onClick={() => setList(true)} title={`All notes in ${c.name}`}>
            <Icon name="menu" size={16} />
            <b>All {notes.length}</b>
          </button>
        )}
        {third && <Mini n={third} className="cs-b2" onClick={() => onOpenNote(third.id)} />}
        {second && <Mini n={second} className="cs-b1" onClick={() => onOpenNote(second.id)} />}
        <button className="cs-card cs-top" onClick={onOpen} aria-label={`Open the collection ${c.name}`}>
          {top ? (
            <>
              <b>{top.title}</b>
              <span>{snippet(top.content, top.title, 260) || 'Empty note'}</span>
            </>
          ) : (
            <span className="cs-empty">Empty. Drop notes here</span>
          )}
        </button>
      </div>
      <button className="cs-label" onClick={onOpen}>
        <span className="dot" style={{ background: c.color }} />
        <b>{c.name}</b>
        <span className="muted">{notes.length}</span>
      </button>
      {list && <CollectionList c={c} notes={notes} onClose={() => setList(false)} onPick={(id) => (setList(false), onOpenNote(id))} onOpen={() => (setList(false), onOpen())} />}
    </div>
  );
}

type View = 'large' | 'grid' | 'list';
const VIEWS: { id: View; label: string }[] = [
  { id: 'large', label: 'Big previews' },
  { id: 'grid', label: 'Grid' },
  { id: 'list', label: 'List' },
];

/** small drawn icons for the view switch */
function ViewIcon({ v }: { v: View }) {
  const p = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const };
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
      {v === 'list' && <path {...p} d="M2.5 4h11M2.5 8h11M2.5 12h11" />}
      {v === 'grid' && (
        <g {...p}>
          <rect x="2" y="2" width="5" height="5" rx="1.2" />
          <rect x="9" y="2" width="5" height="5" rx="1.2" />
          <rect x="2" y="9" width="5" height="5" rx="1.2" />
          <rect x="9" y="9" width="5" height="5" rx="1.2" />
        </g>
      )}
      {v === 'large' && (
        <g {...p}>
          <rect x="2" y="2" width="12" height="8.5" rx="1.6" />
          <path d="M3 13.5h10" />
        </g>
      )}
    </svg>
  );
}

/**
 * Every note of a collection in a window: big previews of the note pages (default), a grid of cards or a plain list
 * (`ui['notes.collView']`). Pick one to open it.
 */
export function CollectionList({ c, notes, onPick, onClose, onOpen }: { c: Folder; notes: Item[]; onPick: (id: string) => void; onClose: () => void; onOpen: () => void }) {
  const { ui, setUi } = useUi();
  const view = (VIEWS.some((v) => v.id === ui['notes.collView']) ? ui['notes.collView'] : 'large') as View;
  const [q, setQ] = useState('');
  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === 'Escape' && (e.stopPropagation(), onClose());
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [onClose]);
  const shown = q.trim() ? notes.filter((n) => `${n.title} ${n.content ?? ''}`.toLowerCase().includes(q.trim().toLowerCase())) : notes;
  return createPortal(
    <div className="nc-back" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`cl-win v-${view}`} role="dialog" aria-label={`Notes in ${c.name}`} style={{ '--cc': c.color } as CSSProperties}>
        <header>
          <span className="dot" style={{ background: c.color }} />
          <h3>{c.name}</h3>
          <span className="muted">
            {notes.length} note{notes.length === 1 ? '' : 's'}
          </span>
          <span className="flex1" />
          <div className="seg cl-views" role="group" aria-label="View">
            {VIEWS.map((v) => (
              <button key={v.id} className={`tb-seg ${view === v.id ? 'on' : ''}`} title={v.label} aria-label={v.label} aria-pressed={view === v.id} onClick={() => setUi('notes.collView', v.id)}>
                <ViewIcon v={v.id} />
              </button>
            ))}
          </div>
          <button className="btn ghost small" onClick={onOpen}>
            Open collection
          </button>
          <button className="tb-btn" onClick={onClose} aria-label="Close">
            <Icon name="x" size={15} />
          </button>
        </header>
        {notes.length > 6 && <input className="cl-q" autoFocus placeholder="Find a note" value={q} onChange={(e) => setQ(e.target.value)} />}
        <div className={`cl-list ${view}`}>
          {shown.map((n) =>
            view === 'list' ? (
              <button key={n.id} className="cl-row" onClick={() => onPick(n.id)}>
                <b>{n.title}</b>
                <span>{snippet(n.content, n.title, 120) || 'Empty note'}</span>
                <small className="muted">{timeAgo(n.updatedAt)}</small>
              </button>
            ) : (
              <button key={n.id} className="cl-tile" onClick={() => onPick(n.id)}>
                {view === 'large' ? (
                  <div className="cl-thumb">
                    <Md className="cl-page" src={`# ${n.title}\n\n${(n.content ?? '').replace(/^#\s+.*\n+/, '').slice(0, 900)}`} />
                  </div>
                ) : (
                  <span className="cl-snip">{snippet(n.content, n.title, 160) || 'Empty note'}</span>
                )}
                <span className="cl-tile-text">
                  <b>{n.title}</b>
                  <small className="muted">{timeAgo(n.updatedAt)}</small>
                </span>
              </button>
            ),
          )}
          {!shown.length && <p className="muted cl-none">{q ? 'Nothing matches.' : 'No notes in this collection yet.'}</p>}
        </div>
      </div>
    </div>,
    document.body,
  );
}

/* --------------------------------------------------------------- opened from anywhere (the Notes sidebar, search) */

const listeners = new Set<(id: string) => void>();
/** show the "All n" window of a collection */
export const openCollectionList = (id: string) => listeners.forEach((l) => l(id));
/** NotesHome listens for this to switch to a collection's own view */
export const COLLECTION_EVENT = 'mystudy:open-collection';

export function CollectionListHost() {
  const { data } = useStore();
  const nav = useNav();
  const [id, setId] = useState('');
  useEffect(() => {
    listeners.add(setId);
    return () => void listeners.delete(setId);
  }, []);
  const c = id ? data.folders.find((f) => f.id === id) : undefined;
  if (!c) return null;
  const close = () => setId('');
  return (
    <CollectionList
      c={c}
      notes={notesIn(data, c.id).filter((i) => isNote(i) && !(i.draft && isEmptyNote(i)))}
      onClose={close}
      onPick={(nid) => (close(), nav.openPage(nid))}
      onOpen={() => {
        close();
        sessionStorage.setItem('mystudy/collection', c.id);
        nav.openPage('');
        window.dispatchEvent(new CustomEvent(COLLECTION_EVENT, { detail: c.id }));
      }}
    />
  );
}
