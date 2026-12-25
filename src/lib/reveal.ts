/*
 * "Show in navigator" while the sidebar only opens on hover (LiquidNav.tsx, BoldShell.tsx): it opens by itself and stays
 * until the pointer has been in it and left again, or until a press somewhere else.
 */
import { useEffect, useRef, type RefObject } from 'react';
import { REVEAL_EVENT } from './explorer';

export function useOpenOnReveal(bar: RefObject<HTMLElement | null>, open: () => void, close: () => void) {
  const fns = useRef({ open, close });
  fns.current = { open, close };
  useEffect(() => {
    let off: (() => void) | null = null;
    const on = (e: Event) => {
      if (!(e as CustomEvent<{ open?: boolean }>).detail?.open) return;
      fns.current.open();
      off?.();
      const away = (ev: PointerEvent) => {
        off?.();
        if (!bar.current?.contains(ev.target as Node)) fns.current.close();
      };
      document.addEventListener('pointerdown', away, true);
      off = () => (document.removeEventListener('pointerdown', away, true), (off = null));
    };
    window.addEventListener(REVEAL_EVENT, on);
    return () => (window.removeEventListener(REVEAL_EVENT, on), off?.());
  }, [bar]);
}
