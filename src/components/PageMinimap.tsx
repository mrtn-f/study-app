/*
 * "On this page" beside a Library page: by default a slim column of bars on the right (one per heading, longer for
 * bigger headings, the section in view lit), which opens into the heading list while hovered. The toolbar button pins
 * the list open instead (`ui['note.outlinePin']`). The section in view follows the scroll of the read pane.
 */
import { useEffect, useState, type RefObject } from 'react';

export type MapHeading = { level: number; text: string; slug: string };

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

function useActive(scroller: RefObject<HTMLElement>, headings: MapHeading[]) {
  const [active, setActive] = useState(-1);
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    let raf = 0;
    const measure = () => {
      raf = 0;
      const box = el.getBoundingClientRect();
      const tops = headings.map((h) => {
        const hEl = el.querySelector<HTMLElement>(`#h-${CSS.escape(h.slug)}`);
        // a heading inside a folded section has no box
        if (!hEl || !hEl.offsetParent) return null;
        return hEl.getBoundingClientRect().top - box.top;
      });
      // at the very bottom the last section counts, even when its heading can't reach the line
      const atEnd = el.scrollTop + el.clientHeight >= el.scrollHeight - 2 && el.scrollTop > 0;
      let cur = currentSection(tops, Math.min(120, el.clientHeight * 0.3));
      if (atEnd) {
        for (let i = tops.length - 1; i >= 0; i--) if (tops[i] != null && tops[i]! < el.clientHeight) { cur = i; break; }
      }
      setActive(cur);
    };
    const queue = () => void (raf ||= requestAnimationFrame(measure));
    measure();
    el.addEventListener('scroll', queue, { passive: true });
    window.addEventListener('resize', queue);
    // the rendered page changes (folds, pictures loading) without scrolling
    const mo = new MutationObserver(queue);
    mo.observe(el, { subtree: true, childList: true, attributes: true, attributeFilter: ['class'] });
    return () => {
      el.removeEventListener('scroll', queue);
      window.removeEventListener('resize', queue);
      mo.disconnect();
      if (raf) cancelAnimationFrame(raf);
    };
  }, [scroller, headings]);
  return active;
}

const clean = (t: string) => t.replace(/[$=*`]/g, '');

export function PageMinimap({
  headings,
  scroller,
  pinned,
  onJump,
}: {
  headings: MapHeading[];
  scroller: RefObject<HTMLElement>;
  pinned: boolean;
  onJump: (slug: string) => void;
}) {
  const active = useActive(scroller, headings);
  const top = Math.min(...headings.map((h) => h.level));
  const list = (
    <div className="pm-list">
      <p className="eyebrow">ON THIS PAGE</p>
      {headings.map((h, i) => (
        <button
          key={h.slug}
          className={i === active ? 'on' : ''}
          aria-current={i === active ? 'location' : undefined}
          style={{ paddingLeft: 8 + (h.level - top) * 10 }}
          onClick={() => onJump(h.slug)}
        >
          {clean(h.text)}
        </button>
      ))}
    </div>
  );
  if (pinned) return <nav className="note-outline pinned" aria-label="On this page">{list}</nav>;
  return (
    <nav className="note-outline mini" aria-label="On this page">
      <div className="pm-bars" aria-hidden="true">
        {headings.map((h, i) => (
          <span key={h.slug} className={`pm-bar${i === active ? ' on' : ''}`} data-depth={Math.min(3, h.level - top)} onClick={() => onJump(h.slug)} />
        ))}
      </div>
      <div className="pm-pop">{list}</div>
    </nav>
  );
}
