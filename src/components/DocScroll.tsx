/*
 * The scroll bar of an open document on the iPad and iPhone, like the system's own: a slim bar at the right edge that
 * shows where you are while the document scrolls and fades away after it, stays clear of the bars and the keyboard, and
 * gets thicker when it is held, to be dragged through the document. It moves outside React: one style per frame.
 */
import { useEffect, useRef } from 'react';
import { NATIVE } from '../native/platform';
import { KEYBOARD_EVENT } from '../lib/viewport';
import { thumbAt } from '../lib/docScroll';
import '../styles/docScroll.css';

const FADE_AFTER = 1000;

/** `pane`: which element beside it scrolls */
export function DocScroll({ pane }: { pane: string }) {
  return NATIVE ? <Bar pane={pane} /> : null;
}

function Bar({ pane: sel }: { pane: string }) {
  const track = useRef<HTMLDivElement>(null);
  const thumb = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const t = track.current, b = thumb.current;
    const pane = t?.parentElement?.querySelector<HTMLElement>(`:scope > ${sel}`);
    if (!pane || !t || !b) return;
    pane.classList.add('dscroll-host');
    let room = 0, view = 0, full = 0, raf = 0, idle = 0, held = false;
    const place = () => {
      raf = 0;
      const { size, at } = thumbAt(room, view, full, pane.scrollTop);
      b.style.height = `${size}px`;
      b.style.transform = `translate3d(0, ${at}px, 0)`;
    };
    const measure = () => {
      const p = pane.getBoundingClientRect(), o = (t.offsetParent ?? document.body).getBoundingClientRect();
      Object.assign(t.style, { top: `${p.top - o.top}px`, height: `${p.height}px`, right: `${o.right - p.right}px` });
      const c = getComputedStyle(t);
      room = p.height - parseFloat(c.paddingTop) - parseFloat(c.paddingBottom);
      (view = pane.clientHeight), (full = pane.scrollHeight);
      t.hidden = full <= view + 4;
      place();
    };
    const wake = () => {
      if (!t.classList.contains('on')) measure(), t.classList.add('on');
      window.clearTimeout(idle);
      if (!held) idle = window.setTimeout(() => t.classList.remove('on'), FADE_AFTER);
    };
    let last = pane.scrollTop;
    const scrolled = () => {
      // sideways, or a new layout: no need to show it
      if (pane.scrollTop === last) return;
      last = pane.scrollTop;
      wake();
      raf ||= requestAnimationFrame(place);
    };
    const down = (e: PointerEvent) => {
      e.preventDefault();
      e.stopPropagation();
      try {
        b.setPointerCapture(e.pointerId);
      } catch {
        /* the finger has gone already */
      }
      held = true;
      t.classList.add('held');
      wake();
      const y0 = e.clientY, s0 = pane.scrollTop, free = Math.max(1, room - thumbAt(room, view, full, 0).size);
      const move = (m: PointerEvent) => void (pane.scrollTop = s0 + ((m.clientY - y0) / free) * (full - view));
      const up = () => {
        held = false;
        t.classList.remove('held');
        for (const [n, f] of ends) b.removeEventListener(n, f as EventListener);
        wake();
      };
      const ends = [['pointermove', move], ['pointerup', up], ['pointercancel', up]] as const;
      for (const [n, f] of ends) b.addEventListener(n, f as EventListener);
    };
    // a drag of the bar must not also scroll the page or write on it
    const still = (e: TouchEvent) => (e.preventDefault(), e.stopPropagation());
    const ro = new ResizeObserver(measure);
    ro.observe(pane);
    for (const c of Array.from(pane.children)) ro.observe(c);
    pane.addEventListener('scroll', scrolled, { passive: true });
    b.addEventListener('pointerdown', down);
    b.addEventListener('touchstart', still, { passive: false });
    window.addEventListener(KEYBOARD_EVENT, measure);
    measure();
    return () => {
      pane.classList.remove('dscroll-host');
      ro.disconnect();
      cancelAnimationFrame(raf);
      window.clearTimeout(idle);
      pane.removeEventListener('scroll', scrolled);
      b.removeEventListener('pointerdown', down);
      b.removeEventListener('touchstart', still);
      window.removeEventListener(KEYBOARD_EVENT, measure);
    };
  }, [sel]);
  return (
    <div className="dscroll" ref={track} aria-hidden>
      <div className="dscroll-thumb" ref={thumb} />
    </div>
  );
}
