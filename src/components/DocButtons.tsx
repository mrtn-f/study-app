/*
 * The share button and the document menu (three lines) of a Library document. They sit in the row of the document's own
 * buttons (ToolBox.tsx, ids 'share' and 'more'), so WindowManager.tsx says through `DocTab` which document and tab a view
 * shows; a view outside a Library window (the lecture beside a flashcard) has none.
 */
import { createContext, useContext, useState } from 'react';
import type { Item } from '../types';
import { BarSlot, ViewBar, type BarItem } from './ToolBox';
import { ReviewChip, useFileDue, useReviewShown } from './ReviewStatus';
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

/** "Finish" (a marked document) as one of the document's buttons (iPad, iPhone: in the box of the shared row; elsewhere it is beside the tabs) */
export function useReviewItem(): { item: BarItem | null; mark: boolean } {
  const doc = useContext(DocTab);
  const slot = useContext(BarSlot);
  const due = useFileDue(doc?.item);
  const has = useReviewShown(doc?.item);
  return doc && slot && has ? { item: { id: 'review', node: <ReviewChip item={doc.item} /> }, mark: due } : { item: null, mark: false };
}

/** the row for documents without buttons of their own (pictures, other files) */
export function DocBar({ extra = [] }: { extra?: BarItem[] }) {
  const items = [...extra, ...useDocButtons()];
  const review = useReviewItem();
  if (useContext(BarSlot)) return <ViewBar kind="file" items={[...items, review.item]} mark={review.mark} />;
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
