/*
 * Links between documents: where a click on one leads (`useOpenDoc`, setting `links.open`), the small preview of the linked
 * section while the mouse rests on a link (`DocPreview`; in an editor it is part of the link's card, LinkPop.tsx, everywhere
 * else `LinkHover` shows it) and the document beside a note (`DocBody`, `SideDoc`: Notes has no windows of its own).
 */
import { useContext, useEffect, useRef, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import { resolveWiki } from '../lib/links';
import { useNav } from '../nav';
import { useStore, useUi } from '../store';
import type { Item } from '../types';
import { ImageView } from '../views/ImageView';
import { NotebookView } from '../views/NotebookView';
import { NoteView } from '../views/NoteView';
import { PdfView } from '../views/PdfViewLazy';
import { Inside } from './EmbedLayer';
import { Icon, itemIcon } from './Icon';
import { DocLinkCtx, previewSpot, type OpenDoc } from '../lib/docLinks';
import '../styles/docLinks.css';

const nothing = () => {};

/** the linked part of a document, small; a click on it opens the document there */
export function DocPreview({ item, anchor, onOpen }: { item: Item; anchor?: string; onOpen: () => void }) {
  if (item.kind === 'file' || (item.kind !== 'note' && item.kind !== 'notebook' && !item.fileId)) return null;
  return (
    <div className={`dl-pv k-${item.kind}`} onClick={(e) => !(e.target as HTMLElement).closest('a, button, input') && onOpen()}>
      <Inside item={item} anchor={anchor} onAt={nothing} />
    </div>
  );
}

export function WikiPreview({ wiki, self, onOpen }: { wiki: string; self?: string; onOpen: () => void }) {
  const { data } = useStore();
  const to = resolveWiki(data, wiki, self);
  const item = to && data.items.find((i) => i.id === to.itemId);
  return item ? <DocPreview item={item} anchor={to.anchor} onOpen={onOpen} /> : null;
}

/** links in text that isn't being edited (Split's preview, cards, embedded notes): the preview beside the link */
export function LinkHover() {
  const { data } = useStore();
  const [at, setAt] = useState<{ a: HTMLElement; target: string } | null>(null);
  const timer = useRef(0);
  const hide = (ms = 220) => {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setAt(null), ms);
  };
  useEffect(() => {
    const link = (n: EventTarget | null) => {
      const a = n instanceof Element ? n.closest<HTMLElement>('a.wiki') : null;
      // an editor shows its own card, and the preview has no previews inside it
      return a && !a.closest('.rt, .dl-pv') ? a : null;
    };
    const over = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse' || e.buttons) return;
      const a = link(e.target);
      if (!a) return;
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => a.isConnected && setAt({ a, target: a.dataset.wiki ?? '' }), 380);
    };
    const out = (e: PointerEvent) => link(e.target) && hide();
    const gone = (e: Event) => !(e.target instanceof Element && e.target.closest('.dl-hover')) && hide(0);
    document.addEventListener('pointerover', over);
    document.addEventListener('pointerout', out);
    document.addEventListener('pointerdown', gone);
    document.addEventListener('scroll', gone, true);
    return () => {
      window.clearTimeout(timer.current);
      document.removeEventListener('pointerover', over);
      document.removeEventListener('pointerout', out);
      document.removeEventListener('pointerdown', gone);
      document.removeEventListener('scroll', gone, true);
    };
  }, []);
  if (!at || !at.a.isConnected) return null;
  const self = at.a.closest<HTMLElement>('[data-ask-item]')?.dataset.askItem;
  const to = resolveWiki(data, at.target, self);
  const item = to && data.items.find((i) => i.id === to.itemId);
  if (!item) return null;
  const spot = previewSpot(at.a.getClientRects()[0] ?? at.a.getBoundingClientRect(), window.innerWidth, window.innerHeight);
  return createPortal(
    <div className="rt-pop rt-linkcard dl-hover has-pv" style={spot.style as CSSProperties} onPointerEnter={() => window.clearTimeout(timer.current)} onPointerLeave={() => hide()}>
      <p className="dl-title">
        <Icon name={itemIcon(item.kind)} size={14} />
        <span>{item.title || 'Untitled'}</span>
      </p>
      {/* the link itself knows where it opens */}
      <DocPreview item={item} anchor={to.anchor} onOpen={() => (setAt(null), at.a.click())} />
    </div>,
    document.body,
  );
}

/** a document of any kind, filling its box */
export function DocBody({ item, anchor, nonce, onWiki }: { item: Item; anchor?: string; nonce?: number; onWiki: (target: string, from?: string) => void }) {
  if (item.kind === 'pdf') return <PdfView item={item} anchor={anchor} nonce={nonce} active />;
  if (item.kind === 'notebook') return <NotebookView item={item} active />;
  if (item.kind === 'image') return <ImageView key={item.id} item={item} />;
  if (item.kind === 'note') return <NoteView key={item.id} item={item} anchor={anchor} nonce={nonce} onWiki={onWiki} narrow leftOff={false} />;
  return <div className="view-empty">{item.title}</div>;
}

export interface Beside {
  itemId: string;
  anchor?: string;
  nonce: number;
}

const SIDE = 'notes.side';
/** the document a link in a note leads to, beside that note; links in it stay on this side */
export function SideDoc({ at, onOpen, onClose }: { at: Beside; onOpen: OpenDoc; onClose: () => void }) {
  const { data } = useStore();
  const { ui, setUi } = useUi();
  const nav = useNav();
  const box = useRef<HTMLElement>(null);
  const [live, setLive] = useState<number | null>(null);
  const share = live ?? (Number(ui[SIDE]) || 0.5);
  const item = data.items.find((i) => i.id === at.itemId);
  if (!item) return null;
  const drag = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    const row = box.current!.parentElement!.getBoundingClientRect();
    const el = e.currentTarget;
    el.setPointerCapture(e.pointerId);
    let v = share;
    const move = (m: PointerEvent) => setLive((v = Math.min(0.7, Math.max(0.25, (row.right - m.clientX) / row.width))));
    const up = () => {
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
      el.removeEventListener('pointercancel', up);
      setUi(SIDE, v.toFixed(3));
      setLive(null);
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
  };
  return (
    <aside ref={box} className="session-side dl-side" style={{ width: `${share * 100}%` }} aria-label={item.title}>
      <div className="dl-grip" onPointerDown={drag} title="Drag to change the width" />
      <div className="side-head">
        <span>
          <Icon name={itemIcon(item.kind)} size={14} /> {item.title || 'Untitled'}
        </span>
        <button className="btn small" onClick={() => nav.openItem(item.id, at.anchor)}>
          {item.space === 'pages' ? 'Open' : 'Open in Library'}
        </button>
        <button className="icon-btn" aria-label="Close" title="Close" onClick={onClose}>
          <Icon name="x" size={15} />
        </button>
      </div>
      <div className="side-body">
        <DocLinkCtx.Provider value={onOpen}>
          <DocBody
            item={item}
            anchor={at.anchor}
            nonce={at.nonce}
            onWiki={(t, from) => {
              const r = resolveWiki(data, t, from);
              if (r) onOpen(r.itemId, r.anchor);
            }}
          />
        </DocLinkCtx.Provider>
      </div>
    </aside>
  );
}

/** where a link inside a document opens: beside it, in the window it stands in, or (elsewhere in the app) in the Library */
export function useOpenDoc(): OpenDoc {
  const nav = useNav();
  const here = useContext(DocLinkCtx);
  return here ?? nav.openItem;
}
