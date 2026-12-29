/*
 * The share button and the document menu (three lines) of a Library document. They sit in the row of the document's own
 * buttons (ToolBox.tsx, ids 'share' and 'more'), so WindowManager.tsx says through `DocTab` which document and tab a view
 * shows; a view outside a Library window (the lecture beside a flashcard) has none.
 */
import { createContext, useContext, useState } from 'react';
import type { Item } from '../types';
import type { BarItem } from './ToolBox';
import { DocMenu } from './DocMenu';
import { ShareMenu } from './notes/ShareMenu';
import { Icon } from './Icon';

export const DocTab = createContext<{ item: Item; tabId: string } | null>(null);

type At = { at: DOMRect; root: HTMLElement | null };

function DocButton({ what, item, tabId }: { what: 'share' | 'more'; item: Item; tabId: string }) {
  const [open, setOpen] = useState<At | null>(null);
  const share = what === 'share';
  return (
    <>
      <button
        data-pop-toggle
        className={`tb-btn ${open ? 'on' : ''}`}
        title={share ? 'Share and export' : 'Menu: rename, move, export, delete…'}
        aria-label={share ? 'Share' : 'Document menu'}
        aria-expanded={!!open}
        onClick={(e) => setOpen(open ? null : { at: e.currentTarget.getBoundingClientRect(), root: e.currentTarget.closest<HTMLElement>('.wm-content') })}
      >
        <Icon name={share ? 'upload' : 'menu'} size={16} />
      </button>
      {open && share && <ShareMenu item={item} at={open.at} page={null} onClose={() => setOpen(null)} />}
      {open && !share && <DocMenu item={item} tabId={tabId} at={open.at} root={open.root} onClose={() => setOpen(null)} />}
    </>
  );
}

/** the two buttons for a view's ToolBar */
export function useDocButtons(): BarItem[] {
  const doc = useContext(DocTab);
  if (!doc) return [];
  return [
    { id: 'share', node: <DocButton what="share" {...doc} /> },
    { id: 'more', node: <DocButton what="more" {...doc} /> },
  ];
}

/** the row for documents without buttons of their own (pictures, other files) */
export function DocBar({ extra = [] }: { extra?: BarItem[] }) {
  const items = [...extra, ...useDocButtons()];
  return (
    <div className="view-toolbar">
      <div className="doc-bar">
        {items.map((i) => (
          <span key={i.id}>{i.node}</span>
        ))}
      </div>
    </div>
  );
}
