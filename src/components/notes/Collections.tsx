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
import { snippet } from '../../lib/notes';
import { timeAgo } from '../../lib/actions';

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
}: {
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
      style={{ '--cc': c.color } as CSSProperties}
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

/** every note of a collection: headline + first line, pick one */
export function CollectionList({ c, notes, onPick, onClose, onOpen }: { c: Folder; notes: Item[]; onPick: (id: string) => void; onClose: () => void; onOpen: () => void }) {
  const [q, setQ] = useState('');
  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === 'Escape' && (e.stopPropagation(), onClose());
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [onClose]);
  const shown = q.trim() ? notes.filter((n) => `${n.title} ${n.content ?? ''}`.toLowerCase().includes(q.trim().toLowerCase())) : notes;
  return createPortal(
    <div className="nc-back" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="cl-win" role="dialog" aria-label={`Notes in ${c.name}`} style={{ '--cc': c.color } as CSSProperties}>
        <header>
          <span className="dot" style={{ background: c.color }} />
          <h3>{c.name}</h3>
          <span className="muted">{notes.length} notes</span>
          <span className="flex1" />
          <button className="btn ghost small" onClick={onOpen}>
            Open collection
          </button>
          <button className="tb-btn" onClick={onClose} aria-label="Close">
            <Icon name="x" size={15} />
          </button>
        </header>
        {notes.length > 6 && <input className="cl-q" autoFocus placeholder="Find a note" value={q} onChange={(e) => setQ(e.target.value)} />}
        <div className="cl-list">
          {shown.map((n) => (
            <button key={n.id} className="cl-row" onClick={() => onPick(n.id)}>
              <b>{n.title}</b>
              <span>{snippet(n.content, n.title, 120) || 'Empty note'}</span>
              <small className="muted">{timeAgo(n.updatedAt)}</small>
            </button>
          ))}
        </div>
      </div>
    </div>,
    document.body,
  );
}
