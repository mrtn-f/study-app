/*
 * A scrollbar that is only a slim white rounded bar at the right edge of a scrolling area: no track, no arrows. It
 * fades in while the area scrolls (or the pointer is near the edge), grows a little under the pointer, can be dragged,
 * and fades out again. The area's own scrollbar is hidden (`.ovs-host`).
 */
import { useEffect, useRef, useState, type RefObject } from 'react';
import { createPortal } from 'react-dom';

/**
 * `bar={false}`: only hide the area's own scrollbar (scrolling still works with the wheel / trackpad).
 * `always`: the bar stays faintly visible, just outside the area's right edge (for the small scrolling sections).
 */
export function OverlayScroll({ target, bar = true, always = false }: { target: RefObject<HTMLElement | null>; bar?: boolean; always?: boolean }) {
  const [box, setBox] = useState<{ top: number; left: number; h: number; y: number } | null>(null);
  const [live, setLive] = useState(false);
  const [held, setHeld] = useState(false);
  const idle = useRef(0);

  useEffect(() => {
    const el = target.current;
    if (!el) return;
    el.classList.add('ovs-host');
    const measure = () => {
      const r = el.getBoundingClientRect();
      const { scrollHeight: sh, clientHeight: ch, scrollTop: st } = el;
      if (sh <= ch + 2 || !r.height) return setBox(null);
      const inset = 8;
      const track = r.height - inset * 2;
      const h = Math.max(36, (ch / sh) * track);
      const y = (st / (sh - ch)) * (track - h);
      setBox({ top: r.top + inset, left: always ? r.right + 3 : r.right - 9, h, y });
    };
    const wake = () => {
      measure();
      setLive(true);
      window.clearTimeout(idle.current);
      idle.current = window.setTimeout(() => setLive(false), 1100);
    };
    const near = (e: PointerEvent) => {
      const r = el.getBoundingClientRect();
      if (e.clientX > r.right - 26 && e.clientX <= r.right && e.clientY > r.top && e.clientY < r.bottom) wake();
    };
    measure();
    if (!bar) return () => el.classList.remove('ovs-host');
    // the area moves with the page around it
    const moved = () => measure();
    window.addEventListener('scroll', moved, true);
    el.addEventListener('scroll', wake, { passive: true });
    window.addEventListener('pointermove', near, { passive: true });
    window.addEventListener('resize', measure);
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    if (el.firstElementChild) ro.observe(el.firstElementChild);
    const mo = new MutationObserver(measure);
    mo.observe(el, { childList: true, subtree: true });
    return () => {
      el.classList.remove('ovs-host');
      el.removeEventListener('scroll', wake);
      window.removeEventListener('scroll', moved, true);
      window.removeEventListener('pointermove', near);
      window.removeEventListener('resize', measure);
      ro.disconnect();
      mo.disconnect();
      window.clearTimeout(idle.current);
    };
  }, [target, bar, always]);

  if (!box || !bar) return null;
  return createPortal(
    <div
      className={`ovs-thumb ${live || held ? 'live' : ''} ${held ? 'held' : ''} ${always ? 'always' : ''}`}
      style={{ top: box.top + box.y, left: box.left, height: box.h }}
      onPointerDown={(e) => {
        const el = target.current;
        if (!el) return;
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
        const y0 = e.clientY;
        const s0 = el.scrollTop;
        const r = el.getBoundingClientRect();
        const ratio = (el.scrollHeight - el.clientHeight) / Math.max(1, r.height - 16 - box.h);
        setHeld(true);
        const move = (m: PointerEvent) => (el.scrollTop = s0 + (m.clientY - y0) * ratio);
        const up = () => {
          setHeld(false);
          window.removeEventListener('pointermove', move);
          window.removeEventListener('pointerup', up);
        };
        window.addEventListener('pointermove', move);
        window.addEventListener('pointerup', up);
      }}
    />,
    document.body,
  );
}
