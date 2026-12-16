/*
 * The knob at the right end of a Notes section heading (Pinned, Latest, Collections). Swipe it to the right (or click
 * it) and the section below pours out into two rows that scroll sideways through every entry; swipe it back and the
 * section is as before. Remembered per section in `settings.ui['notes.shelf.<name>']`.
 */
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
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
 * stays where it is sent. It keeps the momentum of the swipe, so a flick that ends half way still carries it across;
 * a tap sends it to the other end.
 */
export function ShelfKnob({ on, onChange, label }: { on: boolean; onChange: (on: boolean) => void; label: string }) {
  const [x, setX] = useState(on ? T : 0);
  const [dragging, setDragging] = useState(false);
  const xRef = useRef(x);
  xRef.current = x;
  const target = useRef(on ? T : 0);
  const raf = useRef(0);
  const drag = useRef<{ x0: number; k0: number; moved: boolean; samples: { t: number; x: number }[] } | null>(null);

  /** glide to `to`, starting with velocity v (px/ms): a damped spring that doesn't overshoot the ends by much */
  const glide = (to: number, v: number) => {
    cancelAnimationFrame(raf.current);
    target.current = to;
    let pos = xRef.current;
    let vel = v * 1000; // px/s
    let last = performance.now();
    const step = (now: number) => {
      const dt = Math.min(0.032, (now - last) / 1000);
      last = now;
      const k = 260; // stiffness
      const c = 2 * Math.sqrt(k) * 0.82; // a little under critical: one soft settle
      vel += (-k * (pos - to) - c * vel) * dt;
      pos += vel * dt;
      pos = Math.max(-3, Math.min(T + 3, pos));
      if (Math.abs(pos - to) < 0.3 && Math.abs(vel) < 8) {
        setX(to);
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

  const send = (to: number, v: number) => {
    glide(to, v);
    if ((to === T) !== on) onChange(to === T);
  };

  return (
    <div
      role="switch"
      tabIndex={0}
      aria-checked={on}
      aria-label={`${label}: ${on ? 'show less' : 'show everything'}`}
      title={on ? 'Slide back to show less' : 'Slide to the right to show everything'}
      className={`shelf-knob ${on ? 'on' : ''} ${dragging ? 'drag' : ''}`}
      style={{ '--x': `${x}px`, '--p': x / T } as CSSProperties}
      onPointerDown={(e) => {
        cancelAnimationFrame(raf.current);
        e.currentTarget.setPointerCapture(e.pointerId);
        drag.current = { x0: e.clientX, k0: xRef.current, moved: false, samples: [{ t: e.timeStamp, x: xRef.current }] };
        setDragging(true);
      }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (!d) return;
        const dx = e.clientX - d.x0;
        if (Math.abs(dx) > 3) d.moved = true;
        const nx = Math.max(0, Math.min(T, d.k0 + dx));
        d.samples.push({ t: e.timeStamp, x: nx });
        if (d.samples.length > 6) d.samples.shift();
        setX(nx);
      }}
      onPointerUp={(e) => {
        const d = drag.current;
        drag.current = null;
        setDragging(false);
        if (!d) return;
        if (!d.moved) return send(on ? 0 : T, 0);
        // speed over the last few moves; where it would coast to decides the side
        const a = d.samples[0];
        const b = d.samples[d.samples.length - 1];
        const v = b.t - a.t > 0 && e.timeStamp - b.t < 80 ? (b.x - a.x) / (b.t - a.t) : 0;
        const coast = xRef.current + v * 160;
        send(coast > T / 2 ? T : 0, v);
      }}
      onPointerCancel={() => {
        drag.current = null;
        setDragging(false);
        glide(on ? T : 0, 0);
      }}
      onKeyDown={(e) => {
        if ((e.key === 'ArrowRight' || e.key === 'Enter' || e.key === ' ') && !on) (e.preventDefault(), send(T, 0));
        else if ((e.key === 'ArrowLeft' || e.key === 'Enter' || e.key === ' ') && on) (e.preventDefault(), send(0, 0));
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

/** the list under a heading: as before, or (on) two rows that scroll sideways; pours out / flows back when switched */
export function ShelfBox({ on, className, count, children }: { on: boolean; className: string; count: number; children: ReactNode }) {
  const prev = useRef(on);
  const [anim, setAnim] = useState('');
  useEffect(() => {
    if (prev.current === on) return;
    prev.current = on;
    setAnim(on ? 'pour' : 'unpour');
    const t = window.setTimeout(() => setAnim(''), 1100);
    return () => window.clearTimeout(t);
  }, [on]);
  // two rows only when one wouldn't hold them all (more than 4)
  return <div className={`${className} ${on ? `shelf ${count > 4 ? 'rows2' : 'rows1'}` : ''} ${anim}`}>{children}</div>;
}
