/*
 * The tool bubble of the PDF view: floats over the page, is dragged by its grip (or by any button) to an edge, and lies
 * flat at the bottom / top and upright at the sides. Hovering it (or its ··· button) unfolds more tools at its free end:
 * the buttons already there never move, so a click always hits what was aimed at.
 * `at` = "<edge>:<0..1 along it>" (settings.ui['pdf.dock']).
 */
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type PointerEvent as RPointerEvent, type ReactNode, type RefObject } from 'react';
import { calm } from '../../lib/motion';
import { Icon } from '../Icon';

type Edge = 'bottom' | 'top' | 'left' | 'right';
const GAP = 14;
export const dockAt = (s: string | undefined, f = 0.5): { edge: Edge; f: number } => {
  const m = /^(bottom|top|left|right):([01](?:\.\d+)?)$/.exec(s ?? '');
  return m ? { edge: m[1] as Edge, f: Number(m[2]) } : { edge: 'bottom', f };
};

export function Dock({ host, at, middle, main, extra, colors, keepOpen, onMove }: { host: RefObject<HTMLElement | null>; at: string | undefined; /** where along the bottom it lies until it is moved */ middle: number; main: ReactNode; extra: ReactNode; colors: ReactNode; keepOpen: boolean; onMove: (at: string) => void }) {
  const place = dockAt(at, middle);
  const [size, setSize] = useState({ w: 0, h: 0 });
  /** lengths along the bubble: the fixed part, and what unfolds */
  const [len, setLen] = useState({ main: 0, extra: 0 });
  const [drag, setDrag] = useState<{ x: number; y: number; edge: Edge } | null>(null);
  const [hover, setHover] = useState(false);
  const [pinned, setPinned] = useState(false);
  const el = useRef<HTMLDivElement>(null);
  const mainEl = useRef<HTMLDivElement>(null);
  const extraEl = useRef<HTMLDivElement>(null);
  const timer = useRef(0);
  const edge = drag?.edge ?? place.edge;
  const flat = edge === 'bottom' || edge === 'top';
  const open = !drag && (hover || pinned || keepOpen);

  useEffect(() => {
    const h = host.current;
    if (!h) return;
    const ro = new ResizeObserver(() => h.clientWidth && setSize({ w: h.clientWidth, h: h.clientHeight }));
    ro.observe(h);
    return () => (ro.disconnect(), window.clearTimeout(timer.current));
  }, [host]);
  useLayoutEffect(() => {
    const m = mainEl.current, x = extraEl.current;
    if (!m || !x) return;
    const n = flat ? { main: m.offsetWidth, extra: x.scrollWidth } : { main: m.offsetHeight, extra: x.scrollHeight };
    if (n.main !== len.main || n.extra !== len.extra) setLen(n);
  });

  // the folded tools can't be reached with Tab either (React 18 has no `inert` prop)
  useLayoutEffect(() => {
    if (extraEl.current) extraEl.current.inert = !open;
  }, [open]);

  /* where it lies: the fixed part is centred on its place, the rest unfolds towards the side with room for it */
  const room = flat ? size.w : size.h;
  const c = Math.max(len.main / 2 + 8, Math.min(room - len.main / 2 - 8, place.f * room));
  const after = room - (c + len.main / 2) - 8, before = c - len.main / 2 - 8;
  const flip = after < len.extra && before > after;
  const show = Math.min(len.extra, Math.max(0, flip ? before : after));
  const style: CSSProperties = drag
    ? { left: drag.x, top: drag.y, transform: 'translate(-50%, -50%) scale(1.04)' }
    : { [edge]: GAP, [flat ? (flip ? 'right' : 'left') : flip ? 'bottom' : 'top']: flip ? room - (c + len.main / 2) : c - len.main / 2 };

  /* put down: it glides from the hand to its edge */
  const from = useRef<DOMRect | null>(null);
  useLayoutEffect(() => {
    const a = from.current, m = mainEl.current;
    from.current = null;
    if (!a || !m || drag || calm()) return;
    const b = m.getBoundingClientRect();
    el.current?.animate([{ transform: `translate(${a.left + a.width / 2 - b.left - b.width / 2}px, ${a.top + a.height / 2 - b.top - b.height / 2}px) scale(1.04)` }, { transform: 'none' }], { duration: 320, easing: 'cubic-bezier(.3,1.35,.5,1)' });
  }, [drag]);
  // turned from flat to upright while it is dragged: a short squash
  const was = useRef(flat);
  useLayoutEffect(() => {
    if (was.current !== flat && !calm()) mainEl.current?.animate([{ scale: flat ? '0.5 1.3' : '1.3 0.5' }, { scale: '1' }], { duration: 240, easing: 'cubic-bezier(.3,1.4,.5,1)' });
    was.current = flat;
  }, [flat]);

  const down = (e: RPointerEvent) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.stopPropagation();
    const id = e.pointerId, x0 = e.clientX, y0 = e.clientY;
    const m = mainEl.current!.getBoundingClientRect();
    const dx = m.left + m.width / 2 - x0, dy = m.top + m.height / 2 - y0;
    let now: { x: number; y: number; edge: Edge } | null = null;
    const mv = (ev: PointerEvent) => {
      const h = host.current;
      if (ev.pointerId !== id || !h || (!now && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 7)) return;
      const r = h.getBoundingClientRect();
      // the grip stays under the pointer until the bubble turns
      const px = ev.clientX - r.left, py = ev.clientY - r.top;
      const near: [Edge, number][] = [['bottom', r.height - py], ['left', px], ['right', r.width - px], ['top', py + 30]];
      const e2 = near.reduce((p, q) => (q[1] < p[1] ? q : p))[0];
      const same = (e2 === 'bottom' || e2 === 'top') === (place.edge === 'bottom' || place.edge === 'top');
      now = { x: px + (same ? dx : 0), y: py + (same ? dy : 0), edge: e2 };
      setPinned(false);
      setDrag(now);
    };
    const up = (ev: PointerEvent) => {
      if (ev.pointerId !== id) return;
      window.removeEventListener('pointermove', mv);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      if (!now) return;
      const eat = (c: Event) => (c.stopPropagation(), c.preventDefault());
      window.addEventListener('click', eat, { capture: true, once: true });
      window.setTimeout(() => window.removeEventListener('click', eat, true), 60);
      from.current = mainEl.current!.getBoundingClientRect();
      setDrag(null);
      if (ev.type === 'pointercancel') return;
      const h = host.current!;
      const f = now.edge === 'bottom' || now.edge === 'top' ? now.x / h.clientWidth : now.y / h.clientHeight;
      onMove(`${now.edge}:${Math.max(0, Math.min(1, f)).toFixed(3)}`);
    };
    window.addEventListener('pointermove', mv);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  };
  const over = (on: boolean, e: RPointerEvent) => {
    window.clearTimeout(timer.current);
    // not for fingers, and not while a line is drawn across it
    if (e.pointerType === 'touch' || (on && e.buttons)) return;
    timer.current = window.setTimeout(() => setHover(on), on ? 110 : 420);
  };

  return (
    <div
      ref={el}
      className={`pdf-dock ${edge} ${flat ? 'flat' : 'tall'} ${open ? 'open' : ''} ${flip ? 'flip' : ''} ${drag ? 'dragging' : ''}`}
      style={{ ...style, visibility: len.main && size.w ? undefined : 'hidden' }}
      role="toolbar"
      aria-label="PDF tools"
      aria-orientation={flat ? 'horizontal' : 'vertical'}
      onPointerDown={down}
      onPointerEnter={(e) => over(true, e)}
      onPointerLeave={(e) => over(false, e)}
      onContextMenu={(e) => e.preventDefault()}
    >
      <div className="dk-main" ref={mainEl}>
        <span className="dk-grip" title="Drag the tools to another edge" aria-hidden />
        {main}
        <button className="tb-btn dk-more" aria-label={open ? 'Fewer tools' : 'More tools'} title="More tools" aria-expanded={open} onClick={() => setPinned((p) => !p)}>
          <Icon name="more" size={16} />
        </button>
      </div>
      <div className="dk-extra" ref={extraEl} style={{ [flat ? 'maxWidth' : 'maxHeight']: open ? show : 0 }}>
        {extra}
      </div>
      {colors && !drag && <div className="dk-colors">{colors}</div>}
    </div>
  );
}
