/*
 * "On this page" beside a Library page: by default a slim column of bars on the right (one per heading, longer for
 * bigger headings, the section in view lit), which opens into the heading list while hovered. The toolbar button pins
 * the list open instead (`ui['note.outlinePin']`). Works in Read, Split (read pane) and the Text editor: the headings
 * are read from the page on screen, so headings typed in the editor show up at once.
 */
import type React from 'react';
import { useEffect, useLayoutEffect, useState } from 'react';

/** room the collapsed bars take on the right of the pane (`--pm-room`): the text and the comment column keep clear of it */
export const PM_ROOM = 24;

export type MapHeading = { level: number; text: string; el: HTMLElement };

/** the heading whose section is in view: the last one above a line a little below the pane's top */
export function currentSection(tops: (number | null)[], line: number): number {
  let cur = -1;
  tops.forEach((t, i) => {
    if (t != null && t <= line) cur = i;
  });
  // above the first heading: light the first one
  if (cur < 0) cur = tops.findIndex((t) => t != null);
  return cur;
}

/** distance between two bars: roomy for a few headings, closer the more there are, never below 9 px */
export function barPitch(n: number): number {
  return Math.round(Math.max(9, Math.min(24, 24 - (n - 6) * 1.1)) * 10) / 10;
}

const HEADS = 'h1, h2, h3, h4, h5, h6';
const clean = (t: string) => t.replace(/[\u200b$=*`]/g, '').replace(/\s+/g, ' ').trim();

/** the page's headings + which one's section is in view, kept up to date on scroll, resize and edits */
function useHeadings(scroller: HTMLElement | null, rootSel: string) {
  const [heads, setHeads] = useState<MapHeading[]>([]);
  const [active, setActive] = useState(-1);
  // where the bars sit: over the pane's right edge, just left of its scroll bar
  const [place, setPlace] = useState<{ top: number; height: number; right: number } | null>(null);
  useEffect(() => {
    if (!scroller) return;
    let raf = 0;
    let known: MapHeading[] = [];
    const measure = () => {
      raf = 0;
      const root = scroller.querySelector<HTMLElement>(rootSel);
      const list: MapHeading[] = root
        ? [...root.querySelectorAll<HTMLElement>(HEADS)]
            .filter((el) => !el.closest('pre, .g-bar, [data-find-skip]'))
            .map((el) => ({ level: Number(el.tagName[1]), text: clean(el.textContent ?? ''), el }))
            .filter((h) => h.text)
        : [];
      if (list.length !== known.length || list.some((h, i) => h.el !== known[i].el || h.text !== known[i].text || h.level !== known[i].level)) {
        known = list;
        setHeads(list);
      }
      const box = scroller.getBoundingClientRect();
      const host = (scroller.offsetParent as HTMLElement | null)?.getBoundingClientRect();
      if (host) {
        const cs = getComputedStyle(scroller);
        const bar = scroller.offsetWidth - scroller.clientWidth - parseFloat(cs.borderLeftWidth) - parseFloat(cs.borderRightWidth);
        const next = { top: Math.round(box.top - host.top), height: Math.round(scroller.clientHeight), right: Math.round(host.right - box.right + parseFloat(cs.borderRightWidth) + Math.max(0, bar)) };
        setPlace((p) => (p && p.top === next.top && p.height === next.height && p.right === next.right ? p : next));
      }
      // a heading inside a folded section has no box
      const tops = list.map((h) => (h.el.offsetParent ? h.el.getBoundingClientRect().top - box.top : null));
      let cur = currentSection(tops, Math.min(120, scroller.clientHeight * 0.3));
      // at the very bottom the last section counts, even when its heading can't reach the line
      if (scroller.scrollTop > 0 && scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 2) {
        for (let i = tops.length - 1; i >= 0; i--)
          if (tops[i] != null && tops[i]! < scroller.clientHeight) {
            cur = i;
            break;
          }
      }
      setActive(cur);
    };
    const queue = () => void (raf ||= requestAnimationFrame(measure));
    measure();
    scroller.addEventListener('scroll', queue, { passive: true });
    window.addEventListener('resize', queue);
    // typing, folds, pictures loading
    const ro = new ResizeObserver(queue);
    ro.observe(scroller);
    const mo = new MutationObserver(queue);
    mo.observe(scroller, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['class'] });
    return () => {
      scroller.removeEventListener('scroll', queue);
      window.removeEventListener('resize', queue);
      mo.disconnect();
      ro.disconnect();
      if (raf) cancelAnimationFrame(raf);
    };
  }, [scroller, rootSel]);
  return { heads, active, place };
}

export function PageMinimap({
  scroller,
  rootSel,
  pinned,
  onJump,
  onCount,
}: {
  /** the scrolling pane */
  scroller: HTMLElement | null;
  /** where the page's text is inside it (`.note-md` in Read, `.rt` in the editor) */
  rootSel: string;
  pinned: boolean;
  onJump: (el: HTMLElement) => void;
  /** how many headings there are (the toolbar button shows from two) */
  onCount?: (n: number) => void;
}) {
  const { heads, active, place } = useHeadings(scroller, rootSel);
  useEffect(() => onCount?.(heads.length), [heads.length, onCount]);
  // collapsed bars sit over the pane's edge: tell the pane (and the comment column in it) to keep clear
  const mini = !pinned && heads.length >= 2;
  useLayoutEffect(() => {
    if (!scroller || !mini) return;
    scroller.style.setProperty('--pm-room', `${PM_ROOM}px`);
    return () => void scroller.style.removeProperty('--pm-room');
  }, [scroller, mini]);
  if (heads.length < 2) return null;
  const top = Math.min(...heads.map((h) => h.level));
  const list = (
    <div className="pm-list">
      <p className="eyebrow">ON THIS PAGE</p>
      {heads.map((h, i) => (
        <button
          key={i}
          className={i === active ? 'on' : ''}
          aria-current={i === active ? 'location' : undefined}
          style={{ paddingLeft: 8 + (h.level - top) * 10 }}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => onJump(h.el)}
        >
          {h.text}
        </button>
      ))}
    </div>
  );
  if (pinned) return <nav className="note-outline pinned" aria-label="On this page">{list}</nav>;
  return (
    <nav
      className="note-outline mini"
      aria-label="On this page"
      style={place ? { top: place.top, height: place.height, right: place.right } : { visibility: 'hidden' }}
    >
      <div className="pm-bars" aria-hidden="true" style={{ '--pm-pitch': `${barPitch(heads.length)}px` } as React.CSSProperties}>
        {heads.map((h, i) => (
          <span key={i} className={`pm-bar${i === active ? ' on' : ''}`} data-depth={Math.min(3, h.level - top)} />
        ))}
      </div>
      <div className="pm-pop">{list}</div>
    </nav>
  );
}
