/*
 * "On this page" beside a Library page: by default a slim column of bars on the right (one per heading, longer for
 * bigger headings, the section in view lit), which opens into the heading list while hovered. The toolbar button pins
 * the list open instead (`ui['note.outlinePin']`). The section in view follows the scroll of the read pane.
 */
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type RefObject } from 'react';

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

/**
 * the page's heading elements in order (the read view's `.note-md` or the Text editor's `.rt`), matching `headingsOf`
 * of the shown text one to one. Looked up by position, since headings typed in the editor have no `h-` ids yet.
 */
export function headingElements(scroller: HTMLElement | null): HTMLElement[] {
  if (!scroller) return [];
  return [...scroller.querySelectorAll<HTMLElement>('.note-md :is(h1,h2,h3,h4,h5,h6), .rt :is(h1,h2,h3,h4,h5,h6)')].filter(
    (h) => !h.closest('.ne-title-row, pre, code'),
  );
}

/** the element of heading `i` (by id when it has one, else by position) */
export function headingElement(scroller: HTMLElement | null, headings: MapHeading[], i: number): HTMLElement | null {
  if (!scroller || i < 0) return null;
  const els = headingElements(scroller);
  const byId = scroller.querySelector<HTMLElement>(`#h-${CSS.escape(headings[i].slug)}`);
  if (byId && (els.length !== headings.length || els[i] === byId)) return byId;
  return els.length === headings.length ? els[i] : (byId ?? els[i] ?? null);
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
      const els = headingElements(el);
      const tops = headings.map((h, i) => {
        const hEl = els.length === headings.length ? els[i] : el.querySelector<HTMLElement>(`#h-${CSS.escape(h.slug)}`);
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

/** px between bars: roomy for a few headings, closer the more there are, never under 6 */
export function barStep(n: number): number {
  return Math.max(6, Math.min(22, Math.round(260 / Math.max(1, n))));
}

/**
 * The bars are laid over the scroller's right edge, left of its scroll bar (so the scroll bar stays outermost): follow
 * the scroller's box inside the positioned parent, and give the scroller `--pm-room` as extra right padding.
 */
function useOverlay(scroller: RefObject<HTMLElement>, nav: RefObject<HTMLElement>, on: boolean) {
  useLayoutEffect(() => {
    const el = scroller.current;
    const me = nav.current;
    if (!on || !el || !me) return;
    const place = () => {
      const parent = me.offsetParent as HTMLElement | null;
      if (!parent) return;
      const pb = parent.getBoundingClientRect();
      const sb = el.getBoundingClientRect();
      const bar = el.offsetWidth - el.clientWidth; // the scroll bar's width (0 for overlay scroll bars)
      me.style.top = `${sb.top - pb.top}px`;
      me.style.height = `${sb.height}px`;
      me.style.right = `${pb.right - sb.right + Math.max(bar, 8)}px`;
    };
    place();
    el.style.setProperty('--pm-room', '36px');
    const ro = new ResizeObserver(place);
    ro.observe(el);
    if (me.offsetParent) ro.observe(me.offsetParent);
    return () => {
      ro.disconnect();
      el.style.removeProperty('--pm-room');
    };
  }, [scroller, nav, on]);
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
  onJump: (slug: string, index: number) => void;
}) {
  const active = useActive(scroller, headings);
  const nav = useRef<HTMLElement>(null);
  useOverlay(scroller, nav, !pinned);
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
          onClick={() => onJump(h.slug, i)}
        >
          {clean(h.text)}
        </button>
      ))}
    </div>
  );
  if (pinned) return <nav className="note-outline pinned" aria-label="On this page">{list}</nav>;
  return (
    <nav ref={nav} className="note-outline mini" aria-label="On this page">
      <div className="pm-bars" aria-hidden="true" style={{ '--pm-step': `${barStep(headings.length)}px` } as CSSProperties}>
        {headings.map((h, i) => (
          <span key={h.slug} className={`pm-bar${i === active ? ' on' : ''}`} data-depth={Math.min(3, h.level - top)} onClick={() => onJump(h.slug, i)} />
        ))}
      </div>
      <div className="pm-pop">{list}</div>
    </nav>
  );
}
