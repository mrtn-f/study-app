/*
 * Links in the Text editor and in Notes (lib/links.ts): the window that makes or changes one (its text and where it
 * leads, apart from each other), and the small card on a link (where it leads, open, change, copy, take away).
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { linkHits, placeOf, shortAddress, webAddress, wikiOf, type LinkPlace } from '../lib/links';
import { Icon, itemIcon } from './Icon';
import { MOD } from './Search';

/** where a link leads: a web address, or what stands in [[…]] */
export type LinkTo = { url: string } | { wiki: string };

export function LinkPop({
  at,
  text: text0,
  to,
  places,
  self,
  onSave,
  onRemove,
  onClose,
}: {
  at: React.CSSProperties;
  text: string;
  /** the link being changed; without it a new one */
  to?: LinkTo;
  places: LinkPlace[];
  self?: string;
  onSave: (text: string, to: LinkTo) => void;
  onRemove?: () => void;
  onClose: () => void;
}) {
  const now = !to ? '' : 'url' in to ? to.url : (placeOf(to.wiki, places, self)?.name ?? '');
  const [text, setText] = useState(text0);
  const [q, setQ] = useState(now || webAddress(text0) || '');
  const [sel, setSel] = useState(0);
  const box = useRef<HTMLFormElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const down = (e: Event) => !box.current?.contains(e.target as Node) && close.current();
    document.addEventListener('pointerdown', down);
    return () => document.removeEventListener('pointerdown', down);
  }, []);
  const same = !!to && q === now && !!now;
  const url = webAddress(q);
  const hits = useMemo(() => (same || url ? [] : linkHits(q, places, self)), [same, url, q, places, self]);
  const hit = hits[sel];
  const save = (h = hit) => {
    if (same) return onSave(text.trim() || now, to!);
    if (url) return onSave(text.trim() || shortAddress(url), { url });
    if (h) onSave(text.trim() || h.label, { wiki: wikiOf(h.id, h.section, text.trim() || h.label) });
  };
  return (
    <form
      ref={box}
      className="rt-pop rt-link"
      style={at}
      onSubmit={(e) => (e.preventDefault(), save())}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Escape') (e.preventDefault(), onClose());
      }}
    >
      <label>
        Text
        <input autoFocus={!!to} value={text} onChange={(e) => setText(e.target.value)} placeholder="Same as the link" onFocus={(e) => to && e.target.select()} />
      </label>
      <label>
        Link to
        <input
          autoFocus={!to}
          value={q}
          placeholder="Web address, page or file"
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          onFocus={(e) => e.target.select()}
          onChange={(e) => (setQ(e.target.value), setSel(0))}
          onKeyDown={(e) => {
            if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
            e.preventDefault();
            setSel(Math.max(0, Math.min(hits.length - 1, sel + (e.key === 'ArrowDown' ? 1 : -1))));
          }}
        />
      </label>
      {hits.length > 0 && (
        <div className="rt-link-hits">
          {hits.map((h, n) => (
            <button type="button" key={`${h.id}#${h.section}`} className={n === sel ? 'on' : ''} onMouseDown={(e) => e.preventDefault()} onClick={() => save(h)}>
              <Icon name={itemIcon(h.kind)} size={14} />
              <span className="rt-lab">
                {h.label}
                <small>{h.sub}</small>
              </span>
            </button>
          ))}
        </div>
      )}
      {!same && !url && !hits.length && <p className="rt-hint">{q.trim() ? 'No page or file with that name, and not a web address.' : 'There is nothing else to link to yet. Paste a web address.'}</p>}
      <div className="rt-link-row">
        {onRemove && (
          <button type="button" className="btn ghost" onClick={onRemove}>
            Remove link
          </button>
        )}
        <button type="submit" className="btn primary" disabled={!same && !url && !hit}>
          {to ? 'Save' : 'Add link'}
        </button>
      </div>
    </form>
  );
}

export function LinkCard({
  at,
  to,
  places,
  self,
  onOpen,
  onEdit,
  onCopy,
  onRemove,
  onEnter,
  onLeave,
  up,
  preview: pv,
}: {
  at: React.CSSProperties;
  to: LinkTo;
  places: LinkPlace[];
  self?: string;
  onOpen: () => void;
  onEdit: () => void;
  onCopy: () => void;
  onRemove: () => void;
  onEnter: () => void;
  onLeave: () => void;
  /** the card stands above the link */
  up?: boolean;
  /** the linked part of a document (DocLinks.tsx) */
  preview?: ReactNode;
}) {
  const place = 'wiki' in to ? placeOf(to.wiki, places, self) : null;
  const gone = 'wiki' in to && !place;
  const name = 'url' in to ? shortAddress(to.url) : (place?.name ?? 'This page isn’t there anymore');
  return (
    <div className={`rt-pop rt-linkcard ${pv ? 'has-pv' : ''} ${up ? 'up' : ''}`} role="group" aria-label="Link" style={at} onMouseDown={(e) => e.preventDefault()} onPointerEnter={onEnter} onPointerLeave={onLeave}>
      <div className="dl-row">
      <button className="rt-linkcard-to" onClick={onOpen} disabled={gone} title={gone ? undefined : `Open (${MOD}click on the link)`}>
        <Icon name={place ? itemIcon(place.place.kind) : 'link'} size={14} />
        <span>{name}</span>
      </button>
      <span className="rt-sep" />
      <button onClick={onEdit} title="Change the text or the link" aria-label="Change the text or the link">
        <Icon name="edit" size={14} />
      </button>
      <button onClick={onCopy} title="Copy the link" aria-label="Copy the link">
        <Icon name="copy" size={14} />
      </button>
      <button onClick={onRemove} title="Remove the link, keep the text" aria-label="Remove the link, keep the text">
        <Icon name="x" size={14} />
      </button>
      </div>
      {pv}
    </div>
  );
}
