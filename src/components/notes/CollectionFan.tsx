/*
 * A collection's notes on a half circle around its stack (the default way a stack opens when it is pointed at; the other is the row in
 * Collections.tsx). Where the cards go: lib/collectionFan.ts. The circle is a copy of the stack in the browser's top layer
 * (`popover`), so no scrolling box cuts it off; the stack below stays in its place, unseen, until the circle has closed again.
 * `FanSettings` = Settings → Notes: half circle or row, the three sliders and a stack that shows at once what they do.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from 'react';
import type { Folder, Item } from '../../types';
import { useStore, useUi } from '../../store';
import { COLL_OPEN, collOpen, fan, FAN_FIELDS, fanPrefs, type Box, type Fan, type FanPrefs } from '../../lib/collectionFan';
import { inPages } from '../../lib/spaces';
import { isEmptyNote, isNote, notesIn, snippet } from '../../lib/notes';

type Note = Pick<Item, 'id' | 'title' | 'content' | 'autoTitle'>;

export function Mini({ n, className, style, onClick }: { n?: Note; className: string; style?: CSSProperties; onClick?: (e: React.MouseEvent) => void }) {
  return (
    <div className={`cs-card ${className}`} style={style} onClick={onClick} role={onClick ? 'button' : undefined}>
      {n && (
        <>
          <b>{n.title}</b>
          <span>{snippet(n.content, n.title, 220, n.autoTitle) || 'Empty note'}</span>
        </>
      )}
    </div>
  );
}

/** the top card: the collection's name is its headline; the newest note stands below it, lighter */
export function CoverText({ name, notes, heads }: { name: string; notes: Note[]; heads?: boolean }) {
  const top = notes[0];
  return (
    <>
      <b>{name}</b>
      {!heads && top && (
        <>
          <em>{top.title}</em>
          <span>{snippet(top.content, top.title, 260, top.autoTitle) || 'Empty note'}</span>
        </>
      )}
      <small>{!top ? 'Empty. Drop notes here' : `${notes.length} note${notes.length === 1 ? '' : 's'}`}</small>
    </>
  );
}

const px = (n: number) => `${n.toFixed(1)}px`;
const place = (f: Fan, j: number) =>
  ({ '--j': j, '--x': px(f.cards[j].x), '--y': px(f.cards[j].y), '--w': px(f.w), '--h': px(f.h), '--r': `${f.cards[j].r.toFixed(1)}deg` }) as CSSProperties;

/** the cards around the stack, the newest note first, "All n" last when there are more than fit */
function Cards({ notes, shown, at, onNote, onAll, tab }: { notes: Note[]; shown: number; at: Fan; onNote?: (id: string) => void; onAll?: () => void; tab?: number }) {
  return (
    <>
      {notes.slice(0, shown).map((n, j) => (
        <button key={n.id} type="button" tabIndex={tab} className={`cs-card cf-card ${j > 1 ? 'far' : ''}`} style={place(at, j)} onClick={() => onNote?.(n.id)}>
          <b>{n.title}</b>
          <span>{snippet(n.content, n.title, 220, n.autoTitle) || 'Empty note'}</span>
        </button>
      ))}
      {notes.length > shown && (
        <button type="button" tabIndex={tab} className="cs-card cf-card cf-all far" style={place(at, shown)} onClick={onAll}>
          <b>All {notes.length}</b>
        </button>
      )}
    </>
  );
}
const cardsOf = (notes: Note[], p: FanPrefs) => Math.min(notes.length, p.count + 1);

const boxOf = (r: DOMRect): Box => ({ left: r.left, top: r.top, right: r.right, bottom: r.bottom });
/** the page beside the sidebar: the circle stays inside it */
const roomOf = (el: Element): Box => {
  const r = el.closest('.stage')?.getBoundingClientRect();
  return { left: Math.max(0, r?.left ?? 0), top: Math.max(0, r?.top ?? 0), right: Math.min(window.innerWidth, r?.right ?? 1e5), bottom: Math.min(window.innerHeight, r?.bottom ?? 1e5) };
};
/** the box that scrolls the stack; the wheel over the circle still moves it */
const scrollerOf = (el: Element | null): Element | null => {
  for (let e = el; e; e = e.parentElement) if (e.scrollHeight > e.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(e).overflowY)) return e;
  return null;
};

/** one circle at a time */
let closeOpen: (() => void) | undefined;

/** opens and closes the circle of one stack: give `on` to the stack and render `node` inside it */
export function useFan({ box, c, notes, heads, active, onOpen, onNote, onAll }: { box: RefObject<HTMLDivElement>; c: Folder; notes: Item[]; heads?: boolean; active: boolean; onOpen: () => void; onNote: (id: string) => void; onAll: () => void }) {
  const { ui } = useUi();
  const [at, setAt] = useState<{ stack: Box; room: Box } | null>(null);
  const [out, setOut] = useState(false);
  const wait = useRef(0);
  const ready = active && notes.length > 0;
  const shut = useRef((now?: boolean) => {
    window.clearTimeout(wait.current);
    wait.current = 0;
    if (closeOpen === shut) closeOpen = undefined;
    if (now) setAt(null);
    else setOut(true);
  }).current;
  const open = () => {
    const el = box.current;
    if (!ready || !el) return;
    window.clearTimeout(wait.current);
    wait.current = 0;
    if (closeOpen !== shut) closeOpen?.();
    closeOpen = shut;
    setOut(false);
    setAt((was) => was ?? { stack: boxOf(el.querySelector('.cs-stage')!.getBoundingClientRect()), room: roomOf(el) });
  };
  useEffect(() => {
    if (!ready) setAt(null);
  }, [ready]);
  useEffect(() => () => shut(true), [shut]);
  useEffect(() => {
    if (!at || !out) return;
    const t = window.setTimeout(() => setAt(null), 340);
    return () => window.clearTimeout(t);
  }, [at, out]);

  const prefs = fanPrefs(ui);
  const layout = at && ready ? fan(at.stack, at.room, cardsOf(notes, prefs), prefs) : null;
  const reach = useRef(0);
  reach.current = layout?.reach ?? 0;
  useEffect(() => {
    if (!at || out) return;
    const cx = (at.stack.left + at.stack.right) / 2;
    const cy = (at.stack.top + at.stack.bottom) / 2;
    const move = (e: PointerEvent) => {
      if (e.pointerType === 'touch') return;
      const t = e.target as Element;
      const away = Math.hypot(e.clientX - cx, e.clientY - cy) > reach.current || (!box.current?.contains(t) && !!t.closest?.('.cstack, .modal-back, .popover'));
      if (!away) {
        window.clearTimeout(wait.current);
        wait.current = 0;
      } else if (!wait.current) wait.current = window.setTimeout(shut, 120);
    };
    const down = (e: PointerEvent) => !box.current?.contains(e.target as Node) && shut();
    const key = (e: KeyboardEvent) => e.key === 'Escape' && (e.stopPropagation(), shut());
    const now = () => shut(true);
    const leave = () => shut();
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerdown', down, true);
    window.addEventListener('keydown', key, true);
    window.addEventListener('scroll', now, true);
    window.addEventListener('resize', now);
    document.documentElement.addEventListener('pointerleave', leave);
    return () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerdown', down, true);
      window.removeEventListener('keydown', key, true);
      window.removeEventListener('scroll', now, true);
      window.removeEventListener('resize', now);
      document.documentElement.removeEventListener('pointerleave', leave);
    };
  }, [at, out, box, shut]);

  return {
    open: !!layout,
    on: active
      ? {
          // a finger doesn't point: its tap opens the collection at once. Nor does a card that is being dragged
          onPointerEnter: (e: React.PointerEvent) => e.pointerType !== 'touch' && !e.buttons && open(),
          onFocus: (e: React.FocusEvent) => (e.target as Element).matches('.cs-stage .cs-top:focus-visible') && open(),
          onBlur: (e: React.FocusEvent) => at && e.relatedTarget && !box.current?.contains(e.relatedTarget as Node) && shut(),
        }
      : {},
    node: layout && at && (
      <Layer stack={at.stack} open={!out} from={box}>
        <Cards notes={notes} shown={prefs.count} at={layout} onNote={(id) => (shut(true), onNote(id))} onAll={() => (shut(true), onAll())} />
        <button type="button" tabIndex={-1} aria-hidden="true" className="cs-card cs-top" onClick={() => (shut(true), onOpen())}>
          <CoverText name={c.name} notes={notes} heads={heads} />
        </button>
      </Layer>
    ),
  };
}

function Layer({ stack, open, from, children }: { stack: Box; open: boolean; from: RefObject<HTMLDivElement>; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [out, setOut] = useState(false);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.showPopover?.();
    // first as the stack lies there, then out to the circle
    el.getBoundingClientRect();
    setOut(true);
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      scrollerOf(from.current)?.scrollBy(0, e.deltaY);
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  }, [from]);
  return (
    <div ref={ref} {...{ popover: 'manual' }} className={`cf ${out && open ? 'out' : ''} ${open ? '' : 'closing'}`} style={{ left: stack.left, top: stack.top, width: stack.right - stack.left, height: stack.bottom - stack.top }}>
      {children}
    </div>
  );
}

/* ------------------------------------------------------------------ settings */

const SAMPLE: Note[] = [
  ['Questions for the tutorial', 'Why is det(A − λI) = 0 exactly the condition for an eigenvalue?'],
  ['Group project', 'Meet Thursdays 16:00. Slides due in two weeks, Mia writes the introduction.'],
  ['Reading list', 'Axler, Linear Algebra Done Right. Strang, Introduction to Linear Algebra.'],
  ['Office hours', 'Tuesday 14:00, room 2.114. Bring sheet 6.'],
  ['Exam plan', 'Linear Algebra: Feb 12, sheets 1 to 9. Analysis: Feb 19.'],
  ['Packing list', 'Charger, calculator, two pens, water, student card.'],
  ['Botanical garden trip', 'Photos of the carnivorous plants, entry is free on Fridays.'],
  ['Python snippets', 'Power iteration with numpy, and how to plot the result.'],
  ['Ideas for the talk', 'Start with the picture of the two springs.'],
].map(([title, content], i) => ({ id: `s${i}`, title, content }));

const SW = 230;
const SH = 150;
const TALL = 360;

/** a stack that stays open, drawn smaller when the circle is larger than the box */
function Example({ p }: { p: FanPrefs }) {
  const { data } = useStore();
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(600);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const see = new ResizeObserver(() => setWidth(el.clientWidth));
    see.observe(el);
    return () => see.disconnect();
  }, []);
  // the fullest collection, or sample notes while there is none with more notes than the circle can show
  const mine = useMemo(() => {
    const all = data.folders.filter(inPages).map((c) => ({ c, notes: notesIn(data, c.id).filter((i) => isNote(i) && !isEmptyNote(i)) }));
    return all.sort((a, b) => b.notes.length - a.notes.length)[0];
  }, [data]);
  const own = mine && mine.notes.length > 7;
  const notes: Note[] = own ? mine.notes : SAMPLE;
  const wide = 3000;
  const f = fan({ left: wide, top: wide, right: wide + SW, bottom: wide + SH }, { left: 0, top: 0, right: 2 * wide + SW, bottom: 2 * wide + SH }, cardsOf(notes, p), p);
  const xs = Math.max(SW / 2, ...f.cards.map((c) => Math.abs(c.x) + f.w / 2));
  const top = Math.min(-SH / 2, ...f.cards.map((c) => c.y - f.h / 2)) - 12;
  const bottom = Math.max(SH / 2, ...f.cards.map((c) => c.y + f.h / 2)) + 12;
  const k = Math.min(1, (width - 32) / (2 * xs), (TALL - 16) / (bottom - top));
  return (
    <div className="cf-show" ref={ref} style={{ height: TALL }} aria-hidden="true">
      <div className="cf out" style={{ '--cc': own ? mine.c.color : 'var(--accent)', left: width / 2 - SW / 2, top: TALL / 2 - SH / 2, width: SW, height: SH, transform: `scale(${k}) translateY(${-(top + bottom) / 2}px)` } as CSSProperties}>
        <Cards notes={notes} shown={p.count} at={f} tab={-1} />
        <div className="cs-card cs-top">
          <CoverText name={own ? mine.c.name : 'Uni'} notes={notes} />
        </div>
      </div>
    </div>
  );
}

export function FanSettings() {
  const { ui, setUi } = useUi();
  const way = collOpen(ui);
  const p = fanPrefs(ui);
  const changed = FAN_FIELDS.some((f) => p[f.id] !== f.std);
  return (
    <>
      <div className="cf-head">
        <div>
          <b>Collections when you point at them</b>
          <p className="muted">{way === 'circle' ? 'The notes fan out on a half circle. Near an edge it turns to where there is room.' : 'The two newest notes rise into a row above the stack.'} A tap with a finger opens the collection at once.</p>
        </div>
        <div className="seg-pick" role="radiogroup" aria-label="Collections when you point at them">
          {(['circle', 'row'] as const).map((v) => (
            <button key={v} role="radio" aria-checked={way === v} className={way === v ? 'on' : ''} onClick={() => setUi(COLL_OPEN, v)}>
              {v === 'circle' ? 'Half circle' : 'Row'}
            </button>
          ))}
        </div>
      </div>
      {way === 'circle' && (
        <>
          <Example p={p} />
          <div className="cf-set">
            {FAN_FIELDS.map((f) => (
              <label key={f.id}>
                <span>
                  {f.label} <output>{f.text(p[f.id])}</output>
                </span>
                <input type="range" min={f.min} max={f.max} step={f.step} value={p[f.id]} aria-valuetext={f.text(p[f.id])} onChange={(e) => setUi(f.key, e.target.value)} />
              </label>
            ))}
            <button className="btn small" disabled={!changed} onClick={() => FAN_FIELDS.forEach((f) => setUi(f.key, ''))}>
              Reset
            </button>
          </div>
        </>
      )}
    </>
  );
}
