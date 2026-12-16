/*
 * Pinch to zoom a scrolling column of pages (PDFs, notebooks): two fingers scale the pages live with a CSS transform
 * around the point between the fingers; on release the real zoom is set and the scroll position kept under the
 * fingers. ⌃ + wheel (a trackpad pinch on the Mac) zooms in steps.
 */
import { useEffect, useRef, type RefObject } from 'react';

export function usePinchZoom(scroller: RefObject<HTMLElement | null>, inner: RefObject<HTMLElement | null>, zoom: number, setZoom: (fn: (z: number) => number) => void, deps: unknown[] = [], min = 0.5, max = 4) {
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;
  useEffect(() => {
    const el = scroller.current;
    const pages = inner.current;
    if (!el || !pages) return;
    let start: { d: number; z: number; mx: number; my: number } | null = null;
    let f = 1;
    const dist = (t: TouchList) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
    const ts = (e: TouchEvent) => {
      if (e.touches.length !== 2) return;
      const r = el.getBoundingClientRect();
      start = { d: dist(e.touches), z: zoomRef.current, mx: (e.touches[0].clientX + e.touches[1].clientX) / 2 - r.left, my: (e.touches[0].clientY + e.touches[1].clientY) / 2 - r.top };
      f = 1;
    };
    const tm = (e: TouchEvent) => {
      if (!start || e.touches.length !== 2) return;
      e.preventDefault();
      f = Math.max(min / start.z, Math.min(max / start.z, dist(e.touches) / start.d));
      pages.style.transformOrigin = `${el.scrollLeft + start.mx}px ${el.scrollTop + start.my}px`;
      pages.style.transform = `scale(${f})`;
    };
    const te = () => {
      if (!start) return;
      const s = start;
      start = null;
      pages.style.transform = '';
      if (Math.abs(f - 1) < 0.02) return;
      const top = el.scrollTop;
      const left = el.scrollLeft;
      setZoom(() => +(s.z * f).toFixed(2));
      requestAnimationFrame(() =>
        requestAnimationFrame(() => {
          el.scrollTop = (top + s.my) * f - s.my;
          el.scrollLeft = (left + s.mx) * f - s.mx;
        }),
      );
    };
    const wheel = (e: WheelEvent) => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      setZoom((z) => Math.max(min, Math.min(max, +(z * Math.exp(-e.deltaY / 200)).toFixed(2))));
    };
    el.addEventListener('touchstart', ts, { passive: true });
    el.addEventListener('touchmove', tm, { passive: false });
    el.addEventListener('touchend', te);
    el.addEventListener('touchcancel', te);
    el.addEventListener('wheel', wheel, { passive: false });
    return () => {
      el.removeEventListener('touchstart', ts);
      el.removeEventListener('touchmove', tm);
      el.removeEventListener('touchend', te);
      el.removeEventListener('touchcancel', te);
      el.removeEventListener('wheel', wheel);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
}
