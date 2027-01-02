/**
 * Short explanations that type themselves out while the pointer rests on an option. Any element inside `root` with a
 * `data-hint` attribute gets one (the innermost wins, so a button inside a row can say more than the row). The text
 * appears in the row itself, on its own line under the setting's name and its control (the row wraps), so only what
 * is below it moves; a section header's hint goes under the header. Touch devices get nothing extra; reduced motion shows it at once.
 */
import { useEffect, useRef, useState } from 'react';

/** letters per second while typing */
export const HINT_SPEED = 140;
/** how long the pointer must rest before a hint starts */
export const HINT_DELAY = 280;

/** where a hint of this element is written: under the row's name, or under a section header */
const hostOf = (el: Element): Element | null => {
  return el.closest('.so-row') ?? el.closest('.so-group > header');
};

/** the nearest ancestor that scrolls */
const scrollerOf = (el: Element): HTMLElement | null => {
  for (let e = el.parentElement; e; e = e.parentElement) {
    const o = getComputedStyle(e).overflowY;
    if ((o === 'auto' || o === 'scroll') && e.scrollHeight > e.clientHeight) return e;
  }
  return null;
};

/**
 * Keeps the row of a hint where it is on screen while the hint's line grows, types and folds away: whatever the
 * browser does with the scroll position (scroll anchoring, a scroll box that gets taller), the scroll box is moved
 * back so only what is below the line shifts. Returns a function that stops it.
 */
export function pinRow(host: Element, box: Element): () => void {
  const scroller = scrollerOf(host);
  if (!scroller || typeof ResizeObserver === 'undefined') return () => {};
  const top0 = host.getBoundingClientRect().top;
  const fix = () => {
    const d = host.getBoundingClientRect().top - top0;
    if (Math.abs(d) >= 0.5) scroller.scrollTop += d;
  };
  const ro = new ResizeObserver(fix);
  ro.observe(box);
  ro.observe(scroller);
  scroller.addEventListener('scroll', fix);
  const stopOnWheel = () => stop();
  // the person scrolling themselves ends the pin
  scroller.addEventListener('wheel', stopOnWheel, { passive: true });
  scroller.addEventListener('touchmove', stopOnWheel, { passive: true });
  scroller.addEventListener('pointerdown', stopOnWheel);
  function stop() {
    ro.disconnect();
    scroller!.removeEventListener('scroll', fix);
    scroller!.removeEventListener('wheel', stopOnWheel);
    scroller!.removeEventListener('touchmove', stopOnWheel);
    scroller!.removeEventListener('pointerdown', stopOnWheel);
  }
  return stop;
}

export function TypedHints({ root }: { root: HTMLElement | null }) {
  const [shown, setShown] = useState<{ text: string; box: HTMLElement; unpin: () => void } | null>(null);
  const [n, setN] = useState(0);
  const timer = useRef(0);
  const current = useRef<Element | null>(null);

  useEffect(() => {
    if (!root) return;
    const hide = () => {
      window.clearTimeout(timer.current);
      current.current = null;
      setShown(null);
    };
    const over = (e: PointerEvent) => {
      if (e.pointerType === 'touch') return;
      const el = (e.target as Element | null)?.closest?.('[data-hint]') ?? null;
      if (el === current.current) return;
      window.clearTimeout(timer.current);
      current.current = el;
      setShown(null);
      const text = el?.getAttribute('data-hint')?.trim();
      const host = el && hostOf(el);
      if (!el || !text || !host) return;
      timer.current = window.setTimeout(() => {
        if (current.current !== el || !el.isConnected) return;
        const box = document.createElement('span');
        box.className = 'typed-hint';
        box.setAttribute('role', 'note');
        const unpin = pinRow(host, box);
        host.appendChild(box);
        setShown({ text, box, unpin });
      }, HINT_DELAY);
    };
    const leave = () => hide();
    root.addEventListener('pointerover', over);
    root.addEventListener('pointerleave', leave);
    return () => {
      hide();
      root.removeEventListener('pointerover', over);
      root.removeEventListener('pointerleave', leave);
    };
  }, [root]);

  // the line goes away with the hint
  useEffect(() => {
    if (!shown) return;
    const { box, unpin } = shown;
    return () => {
      // fold the line away instead of letting the rows below jump up
      if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) { box.remove(); return unpin(); }
      box.style.height = `${box.offsetHeight}px`;
      void box.offsetHeight;
      box.classList.add('out');
      window.setTimeout(() => { box.remove(); unpin(); }, 180);
    };
  }, [shown]);

  // type the text out quickly; all at once with reduced motion
  useEffect(() => {
    if (!shown) return;
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return void setN(shown.text.length);
    setN(0);
    const t0 = performance.now();
    let raf = 0;
    const step = (t: number) => {
      const k = Math.min(shown.text.length, Math.ceil(((t - t0) / 1000) * HINT_SPEED));
      setN(k);
      if (k < shown.text.length) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [shown]);

  // written straight into the line (not through React), so the text stays while the line folds away
  useEffect(() => {
    if (!shown) return;
    shown.box.textContent = shown.text.slice(0, n);
    if (n < shown.text.length) {
      const caret = document.createElement('i');
      caret.className = 'th-caret';
      shown.box.appendChild(caret);
    }
  }, [shown, n]);

  return null;
}
