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

const TRACK = 26; // px the knob travels

export function ShelfKnob({ on, onChange, label }: { on: boolean; onChange: (on: boolean) => void; label: string }) {
  const [drag, setDrag] = useState<number | null>(null);
  const start = useRef({ x: 0, moved: false });
  const pos = drag ?? (on ? TRACK : 0);
  // the knob stretches like a drop while it is pulled
  const stretch = drag === null ? 0 : Math.min(12, Math.abs(drag - (on ? TRACK : 0)) * 0.45);
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={`${label}: ${on ? 'show less' : 'show all in two rows'}`}
      title={on ? 'Swipe back to show less' : 'Swipe right to show everything in two rows'}
      className={`shelf-knob ${on ? 'on' : ''} ${drag !== null ? 'drag' : ''}`}
      style={{ '--x': `${pos}px`, '--s': `${stretch}px` } as CSSProperties}
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        start.current = { x: e.clientX, moved: false };
        setDrag(on ? TRACK : 0);
      }}
      onPointerMove={(e) => {
        if (drag === null) return;
        const dx = e.clientX - start.current.x;
        if (Math.abs(dx) > 3) start.current.moved = true;
        setDrag(Math.max(-6, Math.min(TRACK + 6, (on ? TRACK : 0) + dx)));
      }}
      onPointerUp={() => {
        if (drag === null) return;
        const next = start.current.moved ? drag > TRACK / 2 : !on;
        setDrag(null);
        if (next !== on) onChange(next);
      }}
      onPointerCancel={() => setDrag(null)}
      onKeyDown={(e) => {
        if (e.key === 'ArrowRight' && !on) onChange(true);
        if (e.key === 'ArrowLeft' && on) onChange(false);
      }}
    >
      <span className="shelf-fill" />
      <span className="shelf-dot" />
    </button>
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
export function ShelfBox({ on, className, children }: { on: boolean; className: string; children: ReactNode }) {
  const prev = useRef(on);
  const [anim, setAnim] = useState('');
  useEffect(() => {
    if (prev.current === on) return;
    prev.current = on;
    setAnim(on ? 'pour' : 'unpour');
    const t = window.setTimeout(() => setAnim(''), 1100);
    return () => window.clearTimeout(t);
  }, [on]);
  return <div className={`${className} ${on ? 'shelf' : ''} ${anim}`}>{children}</div>;
}
