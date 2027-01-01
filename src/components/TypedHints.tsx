/**
 * Short explanations that type themselves out while the pointer rests on an option. Any element inside `root` with a
 * `data-hint` attribute gets one (the innermost wins, so a button inside a row can say more than the row). The bubble
 * is portalled to <body> and sits under the element's label; touch devices and keyboard users get nothing extra.
 */
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

/** letters per second while typing */
export const HINT_SPEED = 140;
/** how long the pointer must rest before a hint starts */
export const HINT_DELAY = 280;

type Shown = { text: string; x: number; y: number; w: number; key: number };

export function TypedHints({ root }: { root: HTMLElement | null }) {
  const [shown, setShown] = useState<Shown | null>(null);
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
      if (!el || !text) return;
      timer.current = window.setTimeout(() => {
        if (current.current !== el || !el.isConnected) return;
        // under the label (or the element itself when it has none), kept inside the window
        const anchor = (el.querySelector(':scope > .so-label') ?? el).getBoundingClientRect();
        const box = el.getBoundingClientRect();
        const w = Math.min(320, window.innerWidth - 24);
        const x = Math.max(12, Math.min(anchor.left, window.innerWidth - w - 12));
        const below = box.bottom + 6;
        const y = below + 60 > window.innerHeight ? box.top - 6 : below;
        setShown({ text, x, y, w, key: Date.now() });
      }, HINT_DELAY);
    };
    const leave = () => hide();
    const down = () => hide();
    root.addEventListener('pointerover', over);
    root.addEventListener('pointerleave', leave);
    root.addEventListener('pointerdown', down);
    root.addEventListener('scroll', down, true);
    return () => {
      hide();
      root.removeEventListener('pointerover', over);
      root.removeEventListener('pointerleave', leave);
      root.removeEventListener('pointerdown', down);
      root.removeEventListener('scroll', down, true);
    };
  }, [root]);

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

  if (!shown) return null;
  const up = shown.y < (current.current?.getBoundingClientRect().top ?? 0);
  const typing = n < shown.text.length;
  return createPortal(
    <div
      key={shown.key}
      className={`typed-hint ${up ? 'up' : ''} ${typing ? 'typing' : ''}`}
      role="tooltip"
      style={{ left: shown.x, top: shown.y, maxWidth: shown.w }}
    >
      {/* the full text holds the size, so the bubble doesn't grow line by line */}
      <span className="th-full" aria-hidden>
        {shown.text}
      </span>
      <span className="th-typed">
        {shown.text.slice(0, n)}
        <i className="th-caret" />
      </span>
    </div>,
    document.body,
  );
}
