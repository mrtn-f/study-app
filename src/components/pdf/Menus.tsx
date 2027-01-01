/* The small menus of the PDF view: what to add to the workspace, picking a Library document, and folding the PDF. */
import { useMemo, useState } from 'react';
import type { Item } from '../../types';
import { useStore } from '../../store';
import { asUrl } from '../../lib/pdfWorkspace';
import { Popover } from '../FolderPicker';
import { Icon, itemIcon } from '../Icon';
import { toast } from '../Toast';

export type AddWhat = 'note' | 'file' | 'record' | 'web' | 'item' | 'pdf' | 'toNote' | 'paste' | 'export';

export function AddMenu({ at, onPick, onClose, hasCards }: { at: DOMRect; onPick: (w: AddWhat) => void; onClose: () => void; hasCards: boolean }) {
  const row = (w: AddWhat, icon: string, label: string) => (
    <button key={w} onClick={() => (onClose(), onPick(w))}>
      <Icon name={icon} size={15} /> {label}
    </button>
  );
  return (
    <Popover at={at} onClose={onClose} width={264} sheet="Add to the workspace" down>
      <div className="ctx-menu">
        {row('paste', 'copy', 'Paste')}
        {row('note', 'text', 'Note')}
        {row('file', 'image', 'Picture, audio or video…')}
        {row('record', 'mic', 'Record a voice note')}
        {row('web', 'link', 'Web link, YouTube or Vimeo…')}
        {row('item', 'page', 'Link to a document…')}
        <hr />
        {row('pdf', 'pdf', 'Read another PDF alongside…')}
        {row('export', 'download', 'Export with the workspace…')}
        {hasCards && row('toNote', 'edit', 'Turn the workspace into a note')}
      </div>
    </Popover>
  );
}

export function ItemPicker({ at, title, filter, onPick, onClose }: { at: DOMRect; title: string; filter: (i: Item) => boolean; onPick: (i: Item) => void; onClose: () => void }) {
  const { data } = useStore();
  const [q, setQ] = useState('');
  const list = useMemo(() => {
    const n = q.trim().toLowerCase();
    return data.items
      .filter((i) => !i.draft && filter(i) && (!n || i.title.toLowerCase().includes(n)))
      .sort((a, b) => (b.lastOpenedAt ?? b.updatedAt) - (a.lastOpenedAt ?? a.updatedAt))
      .slice(0, 60);
  }, [data.items, q, filter]);
  const pick = (i: Item) => (onClose(), onPick(i));
  return (
    <Popover at={at} onClose={onClose} width={300} sheet={title}>
      <p className="fp-k">{title}</p>
      <input className="fp-title" autoFocus placeholder="Search" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && list[0] && pick(list[0])} />
      <div className="fp-list">
        {list.map((i) => (
          <button key={i.id} className="fp-row" onClick={() => pick(i)}>
            <Icon name={itemIcon(i.kind)} size={14} />
            <span className="pdfm-t">{i.title}</span>
          </button>
        ))}
        {!list.length && <p className="muted pdfm-none">Nothing found</p>}
      </div>
    </Popover>
  );
}

export function WebPop({ at, onPick, onClose }: { at: DOMRect; onPick: (url: string, title: string) => void; onClose: () => void }) {
  const [url, setUrl] = useState('');
  const [title, setTitle] = useState('');
  const go = () => {
    const u = asUrl(url);
    if (!u) return toast('That doesn’t look like a web address');
    onClose();
    onPick(u, title.trim());
  };
  const enter = (e: { key: string }) => e.key === 'Enter' && go();
  return (
    <Popover at={at} onClose={onClose} width={300} sheet="Web link">
      <p className="fp-k">Web link, YouTube or Vimeo</p>
      <input className="fp-title" autoFocus inputMode="url" autoCapitalize="off" placeholder="https://…" value={url} onChange={(e) => setUrl(e.target.value)} onKeyDown={enter} />
      <input className="fp-title" placeholder="Name (optional)" value={title} onChange={(e) => setTitle(e.target.value)} onKeyDown={enter} />
      <div className="fp-acts">
        <button className="btn primary small" disabled={!url.trim()} onClick={go}>
          Add
        </button>
      </div>
    </Popover>
  );
}

export function FoldMenu({ at, folded, onAnnotations, onSearch, onTool, onUnfold, onClose, touch }: { at: DOMRect; folded: boolean; touch: boolean; onAnnotations: () => void; onSearch: (q: string) => void; onTool: () => void; onUnfold: () => void; onClose: () => void }) {
  const [q, setQ] = useState('');
  return (
    <Popover at={at} onClose={onClose} width={272} sheet="Squeeze the PDF">
      <div className="ctx-menu">
        <button onClick={() => (onClose(), onAnnotations())}>
          <Icon name="marker" size={15} /> Show only my annotations
        </button>
        <button onClick={() => (onClose(), onTool())}>
          <Icon name="squeeze" size={15} /> Fold away what I drag over
        </button>
        {folded && (
          <button onClick={() => (onClose(), onUnfold())}>
            <Icon name="undo" size={15} /> Show the whole PDF
          </button>
        )}
      </div>
      <form
        className="pdfm-find"
        onSubmit={(e) => {
          e.preventDefault();
          if (q.trim()) onClose(), onSearch(q);
        }}
      >
        <Icon name="search" size={14} />
        <input placeholder="Show only where it says…" value={q} onChange={(e) => setQ(e.target.value)} />
      </form>
      <p className="pdfm-tip">{touch ? 'Pinch two distant places together with two fingers above each other.' : 'Quick way: hold ⌥ and drag down over the part to fold away.'}</p>
    </Popover>
  );
}
