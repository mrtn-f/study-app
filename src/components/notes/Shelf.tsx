/*
 * The knob at the right end of a Notes section heading (Pinned, Latest, Collections).
 * Off: the section shows as many entries as fit in its rows (Pinned 1, Latest 2, Collections 1).
 * On:  every entry, in a box of two rows that scrolls up and down (mouse wheel, trackpad, a slim bar on the right).
 * Remembered per section in `settings.ui['notes.shelf.<name>']`.
 */
import { Children, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type HTMLAttributes, type ReactNode } from 'react';
import { useUi } from '../../store';

export function useShelf(name: string) {
  const { ui, setUi } = useUi();
  const key = `notes.shelf.${name}`;
  return [ui[key] === '1', (on: boolean) => setUi(key, on ? '1' : '')] as const;
}

const W = 104; // track width
const KNOB = 20;
const PAD = 3;
const T = W - KNOB - PAD * 2; // px the knob travels

/**
 * A pill with a round knob, like the slider on MyCalendar's Today page but lying down and not spring-loaded: the knob
 * stays where it is sent. Any pull towards the other end sends it there (a tap too); it glides on with the speed of the
 * swipe, never leaves the pill, and squashes softly against the far end when it lands.
 */
export function ShelfKnob({ on, onChange, label }: { on: boolean; onChange: (on: boolean) => void; label: string }) {
  const [x, setX] = useState(on ? T : 0);
  const [dragging, setDragging] = useState(false);
  const [land, setLand] = useState<'' | 'l' | 'r'>('');
  const xRef = useRef(x);
  xRef.current = x;
  const target = useRef(on ? T : 0);
  const raf = useRef(0);
  const drag = useRef<{ id: number; x0: number; k0: number; moved: boolean; samples: { t: number; x: number }[] } | null>(null);
  const onRef = useRef(on);
  onRef.current = on;

  /** glide to `to` with starting speed v (px/ms): accelerates towards the end, stops exactly there, then squashes */
  const glide = (to: number, v: number) => {
    cancelAnimationFrame(raf.current);
    target.current = to;
    let pos = xRef.current;
    const dir = Math.sign(to - pos) || (to === T ? 1 : -1);
    let vel = Math.max(0, v * dir) * 1000; // px/s, only the part that goes the right way
    let last = performance.now();
    const step = (now: number) => {
      const dt = Math.min(0.032, (now - last) / 1000);
      last = now;
      // a pull towards the end that grows with the distance left, plus a floor so short trips still feel quick
      vel += (Math.abs(to - pos) * 60 + 900) * dt;
      vel = Math.min(vel, 1400);
      pos += vel * dir * dt;
      if ((dir > 0 && pos >= to) || (dir < 0 && pos <= to)) {
        setX(to);
        setLand(to === T ? 'r' : 'l');
        window.setTimeout(() => setLand(''), 420);
        return;
      }
      setX(pos);
      raf.current = requestAnimationFrame(step);
    };
    raf.current = requestAnimationFrame(step);
  };
  useEffect(() => () => cancelAnimationFrame(raf.current), []);
  // switched some other way (search action): follow
  useEffect(() => {
    if (!drag.current && target.current !== (on ? T : 0)) glide(on ? T : 0, 0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [on]);

  const send = (toOn: boolean, v: number) => {
    glide(toOn ? T : 0, v);
    if (toOn !== onRef.current) onChange(toOn);
  };

  /** the pointer is gone (released anywhere, capture lost, window left): decide and let go */
  const finish = (t: number) => {
    const d = drag.current;
    if (!d) return;
    drag.current = null;
    setDragging(false);
    const cur = onRef.current;
    if (!d.moved) return send(!cur, 0);
    const a = d.samples[0];
    const b = d.samples[d.samples.length - 1];
    const v = b.t - a.t > 0 && t - b.t < 100 ? (b.x - a.x) / (b.t - a.t) : 0;
    const dx = xRef.current - d.k0;
    // even a small pull towards the other end sends it there; pulled back home, it stays
    const toward = cur ? dx < -2 : dx > 2;
    send(toward ? !cur : cur, v);
  };
  useEffect(() => {
    if (!dragging) return;
    const up = (e: PointerEvent) => finish(e.timeStamp);
    const blur = () => finish(performance.now());
    window.addEventListener('pointerup', up, true);
    window.addEventListener('pointercancel', up, true);
    window.addEventListener('blur', blur);
    return () => {
      window.removeEventListener('pointerup', up, true);
      window.removeEventListener('pointercancel', up, true);
      window.removeEventListener('blur', blur);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dragging]);

  return (
    <div
      role="switch"
      tabIndex={0}
      aria-checked={on}
      aria-label={`${label}: ${on ? 'show less' : 'show everything'}`}
      title={on ? 'Slide back to show less' : 'Slide to the right to show everything'}
      className={`shelf-knob ${on ? 'on' : ''} ${dragging ? 'drag' : ''} ${land ? `land-${land}` : ''}`}
      style={{ '--x': `${x}px`, '--p': x / T } as CSSProperties}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        cancelAnimationFrame(raf.current);
        e.currentTarget.setPointerCapture(e.pointerId);
        drag.current = { id: e.pointerId, x0: e.clientX, k0: xRef.current, moved: false, samples: [{ t: e.timeStamp, x: xRef.current }] };
        setDragging(true);
      }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (!d || e.pointerId !== d.id) return;
        if (!e.buttons) return finish(e.timeStamp); // the button went up where we couldn't hear it
        const dx = e.clientX - d.x0;
        if (Math.abs(dx) > 2) d.moved = true;
        const nx = Math.max(0, Math.min(T, d.k0 + dx));
        d.samples.push({ t: e.timeStamp, x: nx });
        if (d.samples.length > 6) d.samples.shift();
        setX(nx);
      }}
      onLostPointerCapture={(e) => finish(e.timeStamp)}
      onKeyDown={(e) => {
        if ((e.key === 'ArrowRight' || e.key === 'Enter' || e.key === ' ') && !on) (e.preventDefault(), send(true, 0));
        else if ((e.key === 'ArrowLeft' || e.key === 'Enter' || e.key === ' ') && on) (e.preventDefault(), send(false, 0));
      }}
    >
      <svg className="sk-ico left" width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
        <rect x="1" y="3.5" width="4" height="5" rx="1" />
        <rect x="7" y="3.5" width="4" height="5" rx="1" />
      </svg>
      <svg className="sk-ico right" width="14" height="12" viewBox="0 0 14 12" aria-hidden="true">
        <rect x="0.8" y="1" width="3.4" height="4" rx="0.9" />
        <rect x="5.3" y="1" width="3.4" height="4" rx="0.9" />
        <rect x="9.8" y="1" width="3.4" height="4" rx="0.9" />
        <rect x="0.8" y="7" width="3.4" height="4" rx="0.9" />
        <rect x="5.3" y="7" width="3.4" height="4" rx="0.9" />
        <rect x="9.8" y="7" width="3.4" height="4" rx="0.9" />
      </svg>
      <span className="sk-knob" />
    </div>
  );
}

/** a section heading with the knob at its right end */
export function ShelfHead({ children, on, onChange, label, show = true }: { children: ReactNode; on: boolean; onChange: (on: boolean) => void; label: string; show?: boolean }) {
  return (
    <div className="shelf-head">
      <p className="eyebrow">{children}</p>
      {show && <ShelfKnob on={on} onChange={onChange} label={label} />}
    </div>
  );
}

/**
 * The entries under a heading. Off: only as many as fit in `rows` rows of the grid (the grid's own column count is
 * measured; without `rows` all of them), `tail` (e.g. "New collection") always keeps its place at the end. On: all of
 * them in a box `scrollRows` rows high (two by default) that scrolls vertically. Switching pours the cards in / folds
 * the box back. `strip`: while off, one row that scrolls sideways instead of only what fits.
 */
export function ShelfBox({ on, className, rows, scrollRows = 2, tail, children, box, strip }: { on: boolean; className: string; rows?: number; strip?: boolean; scrollRows?: number; tail?: ReactNode; children: ReactNode; box?: HTMLAttributes<HTMLDivElement> }) {
  const ref = useRef<HTMLDivElement>(null);
  const [cols, setCols] = useState(4);
  const [rowH, setRowH] = useState(0);
  const [gap, setGap] = useState(0);
  const prev = useRef(on);
  const [anim, setAnim] = useState('');
  useEffect(() => {
    if (prev.current === on) return;
    prev.current = on;
    setAnim(on ? 'pour' : 'unpour');
    const t = window.setTimeout(() => setAnim(''), 1000);
    return () => window.clearTimeout(t);
  }, [on]);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => {
      if (el.classList.contains('strip')) return;
      const cs = getComputedStyle(el);
      const n = cs.gridTemplateColumns.split(' ').filter(Boolean).length;
      if (n && n !== cols) setCols(n);
      const first = el.firstElementChild as HTMLElement | null;
      const g = parseFloat(cs.rowGap) || 0;
      setGap(g);
      if (first) setRowH(first.offsetHeight + g);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  });
  const all = Children.toArray(children);
  const room = rows === undefined ? all.length : cols * rows - (tail ? 1 : 0);
  const row = strip && !on;
  const shown = on ? all : all.slice(0, row ? 24 : Math.max(0, room));
  return (
    <div
      {...box}
      ref={ref}
      className={`${className} ${on ? 'shelf' : ''} ${row ? 'strip' : ''} ${anim}`}
      style={on && rowH ? ({ maxHeight: rowH * scrollRows - gap + 8 } as CSSProperties) : undefined}
    >
      {shown}
      {tail}
    </div>
  );
}
