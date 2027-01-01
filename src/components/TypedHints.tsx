/**
 * Short explanations that type themselves out while the pointer rests on an option. Any element inside `root` with a
 * `data-hint` attribute gets one (the innermost wins, so a button inside a row can say more than the row). The text
 * appears in the row itself, on a line under the setting's name (`.so-label`), so the row and its section grow with
 * it; a section header's hint goes under the header. Touch devices get nothing extra; reduced motion shows it at once.
 */
import { useEffect, useRef, useState } from 'react';

/** letters per second while typing */
export const HINT_SPEED = 140;
/** how long the pointer must rest before a hint starts */
export const HINT_DELAY = 280;

/** where a hint of this element is written: under the row's name, or under a section header */
const hostOf = (el: Element): Element | null => {
  const row = el.closest('.so-row');
  if (row) return row.querySelector(':scope > .so-label') ?? row;
  return el.closest('.so-group > header');
};

export function TypedHints({ root }: { root: HTMLElement | null }) {
  const [shown, setShown] = useState<{ text: string; box: HTMLElement } | null>(null);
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
        host.appendChild(box);
        setShown({ text, box });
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
    const box = shown.box;
    return () => {
      // fold the line away instead of letting the rows below jump up
      if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return box.remove();
      box.style.height = `${box.offsetHeight}px`;
      void box.offsetHeight;
      box.classList.add('out');
      window.setTimeout(() => box.remove(), 180);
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
