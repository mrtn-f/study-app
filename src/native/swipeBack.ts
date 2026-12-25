/*
 * iPhone / iPad: swipe from the left edge to the right goes back. First what lies on top is closed (a dialog, the
 * large picture, the More sheet), then the frame's own step (`step`, e.g. a file back to the file list), else the
 * page shown before (nav.back).
 */
import { useEffect, useRef } from 'react';
import { NATIVE } from './platform';

const EDGE = 24;
const DIST = 70;

/** was this a back swipe: started at the left edge, went far enough right, mostly sideways */
export const isBackSwipe = (x0: number, dx: number, dy: number) => x0 <= EDGE && dx >= DIST && Math.abs(dy) < dx * 0.6;

/** closes what is open over the page; false when nothing is */
function closeOverlay(): boolean {
  const more = document.querySelector<HTMLElement>('.phone-more');
  if (more) return (more.click(), true);
  if (!document.querySelector('.modal-back, .gv')) return false;
  (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  return true;
}

export function useSwipeBack(back: () => void, step?: () => boolean) {
  const fns = useRef({ back, step });
  fns.current = { back, step };
  useEffect(() => {
    if (!NATIVE) return;
    let from: { x: number; y: number; id: number } | null = null;
    const start = (e: TouchEvent) => {
      const t = e.touches[0];
      // one finger only, never the Pencil (it writes right up to the edge)
      const pencil = (t as Touch & { touchType?: string }).touchType === 'stylus';
      from = e.touches.length === 1 && t.clientX <= EDGE && !pencil ? { x: t.clientX, y: t.clientY, id: t.identifier } : null;
    };
    const end = (e: TouchEvent) => {
      const t = from && Array.from(e.changedTouches).find((c) => c.identifier === from!.id);
      if (from && t && isBackSwipe(from.x, t.clientX - from.x, t.clientY - from.y)) {
        if (!closeOverlay() && !fns.current.step?.()) fns.current.back();
      }
      from = null;
    };
    const cancel = () => (from = null);
    document.addEventListener('touchstart', start, { capture: true, passive: true });
    document.addEventListener('touchend', end, { capture: true, passive: true });
    document.addEventListener('touchcancel', cancel, { capture: true, passive: true });
    return () => {
      document.removeEventListener('touchstart', start, { capture: true });
      document.removeEventListener('touchend', end, { capture: true });
      document.removeEventListener('touchcancel', cancel, { capture: true });
    };
  }, []);
}
