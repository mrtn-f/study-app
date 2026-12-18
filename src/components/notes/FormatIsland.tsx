/*
 * A slim pill at the bottom centre of the New note box, always visible (a small "Aa" pill with three dots). The cursor
 * reaching the area the open bar takes (not only the small pill) stretches it open into the format bar: headings,
 * bold / italic / underline / strike, lists, to-do and highlight. The buttons act on the text where the cursor was
 * (RichEditor keeps the last range), so the selection survives the click.
 *
 * Opening is decided from the pointer's position against the open bar's fixed rectangle (measured on the box, which
 * doesn't move), not from :hover on the pill: :hover on an element that grows and shrinks flickers at its edges.
 * It closes only a little outside that rectangle (hysteresis), so it can't jitter.
 */
import { useEffect, useRef, useState, type MutableRefObject, type ReactNode } from 'react';
import type { RichApi } from '../RichEditor';
import { MOD } from '../Search';
import { ListGlyph } from './NoteEditor';

/** size of the open bar and its distance from the box's bottom edge (keep in step with .fn-island.on in notes.css) */
const OPEN_W = 452;
const OPEN_H = 40;
const BOTTOM = 12;
/** the pointer opens it this close to the open bar, and closes it only this far away */
const IN = 6;
const OUT = 18;

export function FormatIsland({ api }: { api: MutableRefObject<RichApi | null> }) {
  const ref = useRef<HTMLDivElement>(null);
  const [on, setOn] = useState(false);
  const onRef = useRef(on);
  onRef.current = on;

  useEffect(() => {
    const host = ref.current?.parentElement;
    if (!host) return;
    const move = (e: PointerEvent) => {
      if (e.pointerType === 'touch') return;
      const r = host.getBoundingClientRect();
      const w = Math.min(OPEN_W, r.width - 8);
      const cx = r.left + r.width / 2;
      const bottom = r.bottom - BOTTOM;
      const m = onRef.current ? OUT : IN;
      const inside = e.clientX >= cx - w / 2 - m && e.clientX <= cx + w / 2 + m && e.clientY >= bottom - OPEN_H - m && e.clientY <= bottom + m;
      if (inside !== onRef.current) setOn(inside);
    };
    const leave = () => setOn(false);
    host.addEventListener('pointermove', move);
    host.addEventListener('pointerleave', leave);
    return () => {
      host.removeEventListener('pointermove', move);
      host.removeEventListener('pointerleave', leave);
    };
  }, []);

  const b = (label: ReactNode, title: string, run: () => void) => (
    <button type="button" className="fi-btn" title={title} aria-label={title} onMouseDown={(e) => e.preventDefault()} onClick={run}>
      {label}
    </button>
  );
  return (
    <div ref={ref} className={`fn-island ${on ? 'on' : ''}`} tabIndex={0} aria-label="Formatting" onClick={() => setOn(true)}>
      <span className="fi-hint" aria-hidden="true">
        <span className="fi-aa">Aa</span>
        <i />
        <i />
        <i />
      </span>
      <div className="fi-bar">
        {b('H1', 'Heading', () => api.current?.block('h1'))}
        {b('H2', 'Subheading', () => api.current?.block('h2'))}
        {b('H3', 'Small heading', () => api.current?.block('h3'))}
        <span className="fi-sep" />
        {b(<b>B</b>, `Bold  ${MOD}B`, () => api.current?.fmt('bold'))}
        {b(<i>I</i>, `Italic  ${MOD}I`, () => api.current?.fmt('italic'))}
        {b(<u>U</u>, `Underline  ${MOD}U`, () => api.current?.fmt('underline'))}
        {b(<s>S</s>, `Strikethrough  ${MOD}⇧X`, () => api.current?.fmt('strikeThrough'))}
        <span className="fi-sep" />
        {b(<ListGlyph kind="ul" />, 'Bulleted list', () => api.current?.block('ul'))}
        {b(<ListGlyph kind="ol" />, 'Numbered list', () => api.current?.block('ol'))}
        {b(<ListGlyph kind="todo" />, 'To-do list', () => api.current?.run('todo'))}
        {b(<span className="nfb-hl">ab</span>, `Highlight  ${MOD}E`, () => api.current?.highlight('yellow'))}
      </div>
    </div>
  );
}
