/*
 * "Linked from": the quiet line at the end of a note's / page's text, the same list in the document menu of PDFs,
 * notebooks and pictures, and ⌘K "Show what links here" (lib/backlinks.ts finds them). Never part of the text.
 */
import { onScreen } from '../lib/onScreen';
import { useEffect, useRef, useState } from 'react';
import type { Item } from '../types';
import { backlinksOf, type Backlink } from '../lib/backlinks';
import { inFocusedWindow } from '../lib/windowUi';
import { useStore, useUi } from '../store';
import { useNav } from '../nav';
import { Popover } from './FolderPicker';
import '../styles/backlinks.css';

const OPEN_KEY = 'backlinks.open';
const SHOW = 'mystudy:backlinks';
const PLACES = 3;

export const linkedFrom = (n: number) => `Linked from ${n} page${n === 1 ? '' : 's'}`;

/** searched again only when another document (or this one's name) changed: typing in this one costs nothing */
export function useBacklinks(item: Item): Backlink[] {
  const { data } = useStore();
  const cache = useRef<{ id: string; title: string; others: Item[]; list: Backlink[] }>();
  const others = data.items.filter((i) => i.id !== item.id);
  const c = cache.current;
  if (c && c.id === item.id && c.title === item.title && c.others.length === others.length && others.every((o, n) => o === c.others[n])) return c.list;
  cache.current = { id: item.id, title: item.title, others, list: backlinksOf(data, item.id) };
  return cache.current.list;
}

export function BacklinkList({ list, onPick }: { list: Backlink[]; onPick?: () => void }) {
  const nav = useNav();
  return (
    <ul className="bl-list">
      {list.map((b) => (
        <li key={b.itemId}>
          {b.places.slice(0, PLACES).map((p, n) => (
            <button
              key={n}
              type="button"
              onClick={() => {
                onPick?.();
                nav.openItem(b.itemId, p.anchor);
              }}
            >
              {n === 0 && <span className="bl-title">{b.title}</span>}
              {p.context && (
                <span className="bl-ctx">
                  {p.mark ? (
                    <>
                      {p.context.slice(0, p.mark[0])}
                      <em>{p.context.slice(...p.mark)}</em>
                      {p.context.slice(p.mark[1])}
                    </>
                  ) : (
                    p.context
                  )}
                </span>
              )}
            </button>
          ))}
          {b.places.length > PLACES && <span className="bl-more">{b.places.length - PLACES} more in this one</span>}
        </li>
      ))}
    </ul>
  );
}

/** the line at the end of a note's text; nothing at all without links */
export function Backlinks({ item }: { item: Item }) {
  const list = useBacklinks(item);
  const { ui, setUi } = useUi();
  const open = ui[OPEN_KEY] === '1';
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const show = (e: Event) => {
      const el = ref.current;
      if ((e as CustomEvent<string>).detail !== item.id || !onScreen(el) || !inFocusedWindow(el)) return;
      e.preventDefault();
      setUi(OPEN_KEY, '1');
      // after the search box has closed and the list is there
      window.setTimeout(() => el.scrollIntoView({ behavior: 'smooth', block: 'nearest' }), 80);
    };
    window.addEventListener(SHOW, show);
    return () => window.removeEventListener(SHOW, show);
  }, [item.id, setUi]);
  if (!list.length) return null;
  return (
    <div className="bl" ref={ref} data-find-skip contentEditable={false}>
      <button type="button" className="bl-head" aria-expanded={open} onClick={() => setUi(OPEN_KEY, open ? '0' : '1')}>
        {linkedFrom(list.length)}
      </button>
      {open && <BacklinkList list={list} />}
    </div>
  );
}

let openPop: ((id: string) => void) | null = null;
/** ⌘K: the list at the end of the text when it is on screen, else in a small window of its own */
export function showBacklinks(itemId: string) {
  if (window.dispatchEvent(new CustomEvent(SHOW, { detail: itemId, cancelable: true }))) openPop?.(itemId);
}

export function BacklinksHost() {
  const { data } = useStore();
  const [id, setId] = useState('');
  useEffect(() => {
    openPop = setId;
    return () => void (openPop = null);
  }, []);
  const item = data.items.find((i) => i.id === id);
  return item ? <BacklinksPop item={item} onClose={() => setId('')} /> : null;
}

function BacklinksPop({ item, onClose }: { item: Item; onClose: () => void }) {
  const list = useBacklinks(item);
  return (
    <Popover at={{ left: Math.max(8, window.innerWidth / 2 - 170), bottom: 90 }} onClose={onClose} width={340} sheet="Linked from">
      <div className="bl bl-pop">
        <p className="fp-k">{linkedFrom(list.length)}</p>
        <BacklinkList list={list} onPick={onClose} />
      </div>
    </Popover>
  );
}
