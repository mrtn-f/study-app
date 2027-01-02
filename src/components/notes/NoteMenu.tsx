/*
 * The menu for one note, wherever notes are listed (Notes start page cards, a collection's view, the "All n" window):
 * right-click a note, or use the ⋯ that fades in on hover next to a trash button (delete asks first).
 * Open, rename, pin, add to / take off the ⌘N sidebar, copy, export… (one window: Markdown / PDF / text and options), share, move to collection /
 * change collection (incl. "No collection"), select (several notes: components/notes/Selection), delete.
 */
import { useState, type CSSProperties, type ReactNode } from 'react';
import type { Item } from '../../types';
import { useStore } from '../../store';
import { ContextMenu, Popover, type MenuItem } from '../FolderPicker';
import { Icon } from '../Icon';
import { toast } from '../Toast';
import { deleteItem } from '../../lib/actions';
import { isCollection, isEmptyNote, renameNote, uncreate } from '../../lib/notes';
import { setSidebar, sidebarIds } from '../../lib/sidebarNotes';
import { pinToSidebar } from './QuickNote';
import { ShareMenu, shareText } from './ShareMenu';
import { openNoteExport } from './ExportDialog';
import { openVersions } from '../Versions';
import { pickNote, useNoteSelection } from './Selection';
import { confirmNote } from './Confirm';

type Sub = { kind: 'share' | 'move' | 'rename'; n: Item; at: DOMRect };

export function useNoteMenu(onOpen: (id: string) => void) {
  const { data, update } = useStore();
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null);
  const [sub, setSub] = useState<Sub | null>(null);
  const sel = useNoteSelection();
  const set = (id: string, patch: Partial<Item>) => update((d) => ({ ...d, items: d.items.map((i) => (i.id === id ? { ...i, ...patch, updatedAt: Date.now() } : i)) }));

  const remove = async (n: Item) => {
    if (isEmptyNote(n)) return update((d) => uncreate(d, n.id));
    if (!(await confirmNote({ title: `Delete “${n.title}”?`, text: 'It goes to the Bin for 14 days.', yes: 'Delete', danger: true }))) return;
    deleteItem(update, n.id, n.title);
  };

  const open = (x: number, y: number, n: Item) => {
    const at = new DOMRect(x, y, 0, 0);
    const coll = data.folders.find((f) => f.id === n.folderId);
    const others = data.folders.filter((f) => isCollection(f) && f.id !== n.folderId);
    setMenu({
      x,
      y,
      items: [
        { label: 'Open', icon: 'page', run: () => onOpen(n.id) },
        { label: 'Rename…', icon: 'edit', run: () => setSub({ kind: 'rename', n, at }) },
        { label: n.pinned ? 'Unpin' : 'Pin to the top of Notes', icon: 'pin', run: () => set(n.id, { pinned: !n.pinned }) },
        sidebarIds(data).includes(n.id)
          ? { label: 'Take off the sidebar', icon: 'pin', run: () => update((d) => setSidebar(d, n.id, false)) }
          : { label: 'Add to the sidebar', icon: 'pin', run: () => pinToSidebar(n.id) },
        { label: 'Copy text', icon: 'copy', run: () => void navigator.clipboard?.writeText(shareText(n)).then(() => toast('Copied. Paste it anywhere'), () => toast('Copying isn’t allowed here')) },
        { label: 'Export…', icon: 'download', run: () => openNoteExport([n.id]) },
        { label: 'Share…', icon: 'upload', run: () => setSub({ kind: 'share', n, at }) },
        { label: 'Earlier versions', icon: 'undo', run: () => openVersions(n.id) },
        // one entry: pick another collection, or "No collection" to take it out
        ...(coll || others.length ? [{ label: coll ? 'Change collection…' : 'Move to collection…', icon: 'folder', run: () => setSub({ kind: 'move', n, at }) }] : []),
        { label: sel.has(n.id) ? 'Deselect' : 'Select', icon: 'check', run: () => void pickNote({ metaKey: true, ctrlKey: false, shiftKey: false }, n.id, [n.id]) },
        { label: 'Delete', icon: 'trash', danger: true, run: () => void remove(n) },
      ],
    });
  };

  const menuFor = (e: React.MouseEvent, n: Item) => {
    e.preventDefault();
    e.stopPropagation();
    open(e.clientX, e.clientY, n);
  };

  const node = (
    <>
      {menu && <ContextMenu {...menu} onClose={() => setMenu(null)} />}
      {sub?.kind === 'share' && <ShareMenu item={sub.n} at={sub.at} page={null} onClose={() => setSub(null)} />}
      {sub?.kind === 'move' && (
        <Popover at={sub.at} onClose={() => setSub(null)} width={240} down>
          <p className="fp-k">{sub.n.folderId ? 'Change collection of' : 'Move'} “{sub.n.title}”{sub.n.folderId ? '' : ' to'}</p>
          <div className="fp-list">
            {sub.n.folderId && (
              <button
                className="fp-row"
                onClick={() => {
                  const was = data.folders.find((f) => f.id === sub.n.folderId)?.name ?? 'its collection';
                  set(sub.n.id, { folderId: null });
                  setSub(null);
                  toast(`“${sub.n.title}” is no longer in ${was}`);
                }}
              >
                <Icon name="x" size={13} /> No collection
              </button>
            )}
            {data.folders
              .filter((f) => isCollection(f) && f.id !== sub.n.folderId)
              .map((f) => (
                <button key={f.id} className="fp-row" onClick={() => (set(sub.n.id, { folderId: f.id }), setSub(null), toast(`Moved to ${f.name}`))}>
                  <span className="dot" style={{ background: f.color }} /> {f.name}
                </button>
              ))}
          </div>
        </Popover>
      )}
      {sub?.kind === 'rename' && <Rename n={sub.n} at={sub.at} onClose={() => setSub(null)} onSave={(t) => t !== sub.n.title && set(sub.n.id, renameNote(sub.n, t))} />}
    </>
  );

  /** the two buttons that fade in on hover: ⋯ (this menu) and delete */
  const hover = (n: Item, style?: CSSProperties): ReactNode => (
    <span className="nm-hover" style={style} onClick={(e) => e.stopPropagation()}>
      <button
        type="button"
        className="nm-btn"
        title="More: rename, export, share, move…"
        aria-label={`More for ${n.title}`}
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          open(r.left, r.bottom + 4, n);
        }}
      >
        <Icon name="more" size={15} stroke={3.2} />
      </button>
      <button type="button" className="nm-btn danger" title="Delete" aria-label={`Delete ${n.title}`} onClick={() => void remove(n)}>
        <Icon name="trash" size={14} />
      </button>
    </span>
  );

  return { menuFor, hover, node, remove };
}

function Rename({ n, at, onClose, onSave }: { n: Item; at: DOMRect; onClose: () => void; onSave: (t: string) => void }) {
  const [v, setV] = useState(n.title);
  const save = () => {
    if (v.trim()) onSave(v.trim());
    onClose();
  };
  return (
    <Popover at={at} onClose={onClose} width={260}>
      <p className="fp-k">Rename</p>
      <input className="fp-title" autoFocus value={v} onChange={(e) => setV(e.target.value)} onFocus={(e) => e.target.select()} onKeyDown={(e) => (e.key === 'Enter' ? save() : e.key === 'Escape' && onClose())} />
      <div className="fp-acts">
        <button className="btn ghost small" onClick={onClose}>
          Cancel
        </button>
        <button className="btn primary small" onClick={save}>
          Rename
        </button>
      </div>
    </Popover>
  );
}
