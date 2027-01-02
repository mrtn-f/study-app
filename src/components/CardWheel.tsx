/*
 * The folder wheel of the Cards and the Quizzes page: the supersets (or Library folders with quizzes) stand on a ring at the page's left edge. Pointing at one fans out
 * what is inside on the next ring, over the sets, so any depth is one movement away; a click shows its sets beside the
 * wheel, a click on a set goes to where it lies. Nothing else on the page moves.
 *   - moving outwards never catches the neighbours on the way (`aim`), a full ring turns with the scroll wheel
 *   - a dragged set or superset opens the rings too and can be dropped on any folder
 *   - fingers: the first tap fans out, the second one on the same folder shows its sets
 *   - keys: arrows along the rings, ↵ shows, Esc folds the wheel up
 * What is on it comes from `folderTree` (lib/supersets.ts) or `quizTree` (lib/quizPage.ts). Looks: styles/wheel.css.
 */
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type DragEvent, type KeyboardEvent, type MouseEvent, type PointerEvent, type ReactNode } from 'react';
import { Icon } from './Icon';
import '../styles/wheel.css';

/** what stands on the rings: folders (`group`) and what lies in them (`decks`: card sets, quizzes) */
export interface WheelItem {
  id: string;
  title: string;
  color: string;
  /** not studied at the moment: drawn greyed out */
  off?: boolean;
}
export interface WheelNode<G extends WheelItem = WheelItem, K extends WheelItem = WheelItem> {
  group: G;
  folders: WheelNode<G, K>[];
  decks: K[];
}
type Entry<G extends WheelItem, K extends WheelItem> = { id: string; group?: WheelNode<G, K>; deck?: K };
/** the stage at rest: room for the longest name on the first ring (96 from the edge + at most 176) */
const REST = 276;
/** the rings: their centre lies left of the page, this far from the first one */
const RADIUS = 410;

const inside = <G extends WheelItem, K extends WheelItem>(n: WheelNode<G, K>): Entry<G, K>[] => [...n.folders.map((g) => ({ id: g.group.id, group: g })), ...n.decks.map((k) => ({ id: k.id, deck: k }))];
function wayTo<G extends WheelItem, K extends WheelItem>(folders: WheelNode<G, K>[], id: string | null): WheelNode<G, K>[] {
  if (!id) return [];
  for (const f of folders) {
    if (f.group.id === id) return [f];
    const below = wayTo(f.folders, id);
    if (below.length) return [f, ...below];
  }
  return [];
}
const fullest = (folders: WheelNode[]): number => Math.max(folders.length, ...folders.map((f) => Math.max(f.folders.length + f.decks.length, fullest(f.folders))));
/** how wide a name is at its boldest; `fonts`: the page's and design B's fat one */
let pen: CanvasRenderingContext2D | null | undefined;
const textWidth = (text: string, fonts: string[]) => {
  if (pen === undefined) pen = document.createElement('canvas').getContext('2d');
  return Math.max(
    ...fonts.map((f) => {
      if (!pen) return text.length * 9;
      pen.font = `600 15px ${f}`;
      return pen.measureText(text).width;
    }),
  );
};
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));

export function CardWheel<G extends WheelItem, K extends WheelItem>({
  folders,
  openId,
  total,
  wide,
  dueOf,
  pickBox,
  onOpen,
  onSet,
  onGroupMenu,
  onSetMenu,
  drop,
  dropOn,
  label = 'Supersets',
  allLabel = 'All sets',
}: {
  folders: WheelNode<G, K>[];
  openId: string;
  /** cards due on the whole side */
  total: number;
  /** stands beside the sets (else above them, over the full width) */
  wide: boolean;
  /** the small number beside a name (0 = none), or a word such as a score */
  dueOf: (e: { group?: G; deck?: K }) => number | string;
  pickBox?: (e: { group?: G; deck?: K }) => ReactNode;
  onOpen: (id: string) => void;
  onSet: (k: K) => void;
  onGroupMenu: (e: MouseEvent, g: G) => void;
  onSetMenu: (e: MouseEvent, k: K) => void;
  drop?: (id: string | null) => { onDragOver: (e: DragEvent) => void; onDragLeave: (e: DragEvent) => void; onDrop: (e: DragEvent) => void };
  dropOn?: string | null;
  label?: string;
  allLabel?: string;
}) {
  const host = useRef<HTMLDivElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const svg = useRef<SVGSVGElement>(null);
  const [size, setSize] = useState({ w: 900, edge: 36, room: 452 });
  /** the folder pointed at: everything on the way to it is fanned out */
  const [at, setAt] = useState<string | null>(null);
  const [turn, setTurn] = useState<Record<string, number>>({});
  const timer = useRef<number>();
  const fonts = useRef(['sans-serif']);
  const aim = useRef({ want: '', x: 0, y: 0, mute: '', touch: false, calm: 0 });

  // the room: from the page's edge to the end of the sets, down to the end of the window
  useEffect(() => {
    const el = host.current!;
    const box = el.parentElement!;
    const css = getComputedStyle(el);
    fonts.current = [css.fontFamily, css.getPropertyValue('--fat').trim()].filter(Boolean);
    const measure = () => {
      const body = el.closest('.pl-body');
      if (!body) return; // the page is just being left
      const at = el.getBoundingClientRect();
      const page = body.getBoundingClientRect();
      const next = { w: box.clientWidth + Math.round(at.left - page.left), edge: Math.round(at.left - page.left), room: Math.round(page.bottom - at.top) - 10 };
      setSize((s) => (s.w === next.w && s.edge === next.edge && s.room === next.room ? s : next));
    };
    const ro = new ResizeObserver(measure);
    ro.observe(box);
    measure();
    // scrolled up there is more room below; settled once the page stands still
    const body = el.closest('.pl-body')!;
    ro.observe(body);
    let t = 0;
    const scrolled = () => {
      window.clearTimeout(t);
      t = window.setTimeout(measure, 140);
    };
    body.addEventListener('scroll', scrolled, { passive: true });
    return () => {
      ro.disconnect();
      window.clearTimeout(t);
      body.removeEventListener('scroll', scrolled);
    };
  }, [wide]);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  const way = wayTo(folders, at);
  const fanned = way.length > 0;
  const H = clamp(Math.min(fullest(folders) * 42 + 24, size.room), 280, 560);
  const W = size.w;
  /** where a ring passes at this height; the first one is 96 px from the edge in the middle */
  const x = (ring: number, y: number) => 96 - RADIUS + Math.sqrt((RADIUS + out[ring]) ** 2 - (y - H / 2) ** 2);

  /* ------------------------------------------------ where everything stands */
  type Spot = Entry<G, K> & { x: number; y: number; ring: number; from?: WheelNode<G, K> };
  const spots: Spot[] = [];
  const overs: Record<string, number> = {};
  const rings: { id: string; list: Entry<G, K>[]; from?: WheelNode<G, K> }[] = [{ id: '', list: folders.map((g) => ({ id: g.group.id, group: g })) }, ...way.map((f) => ({ id: f.group.id, list: inside(f), from: f }))];
  // each ring stands clear of the longest name on the one before, so names never touch; what doesn't fit slides out at the left
  const room = rings.map(({ list }, ring) => {
    const need = Math.max(0, ...list.map((e) => textWidth(e.group?.group.title ?? e.deck!.title, fonts.current) + (e.group ? 58 : 24) + (dueOf({ group: e.group?.group, deck: e.deck }) ? 40 : 0)));
    return Math.round(clamp(need, 140, ring ? 290 : 176));
  });
  const out = room.reduce<number[]>((o, w) => [...o, o[o.length - 1] + w + 46], [0]);
  rings.forEach(({ id, list, from }, ring) => {
    if (!list.length) return;
    const gap = clamp((H - 12) / list.length, 34, 46);
    const h = gap * list.length;
    const over = Math.max(0, h - H + 12);
    const mid = from ? spots.find((s) => s.id === from.group.id && s.ring === ring - 1)!.y : H / 2;
    if (over) overs[id] = over;
    const top = over ? 6 - clamp(turn[id] ?? 0, 0, over) : clamp(mid - h / 2, 6, H - h - 6);
    list.forEach((e, i) => {
      const y = top + gap * (i + 0.5);
      spots.push({ ...e, x: x(ring, clamp(y, 0, H)), y, ring, from });
    });
  });
  const reach = Math.max(0, ...spots.map((s) => s.x + room[s.ring]));
  const shift = Math.max(0, reach + 20 - W);
  // the rings slid under a resting pointer: what it now happens to be on needs a moment longer
  useEffect(() => void (aim.current.calm = performance.now() + 500), [shift]);

  // the lines run from the end of a folder's name, clear of the names around it, to what is inside in sight
  useLayoutEffect(() => {
    const names = stage.current!.querySelectorAll<HTMLElement>('.cw-node');
    const width = new Map([...names].map((n) => [n.dataset.key!, n.offsetWidth]));
    svg.current!.querySelectorAll<SVGPathElement>('.cw-line').forEach((l) => {
      const [x1, y1, x2, y2, clear] = l.dataset.at!.split(' ').map(Number);
      const a = x1 + (width.get(l.dataset.from!) ?? 120) - 3;
      const b = Math.min(x2 - 20, Math.max(a, clear));
      const m = (b + x2) / 2;
      l.setAttribute('d', `M${a} ${y1}H${b}C${m} ${y1} ${m} ${y2} ${x2} ${y2}`);
    });
  });

  /* ------------------------------------------------ pointing */
  const wait = (ms: number, run: () => void) => {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(run, ms);
  };
  const stop = () => {
    window.clearTimeout(timer.current);
    aim.current.want = '';
  };
  const fold = () => {
    stop();
    setAt(null);
  };
  const point = (cx: number, cy: number, target: Element) => {
    const a = aim.current;
    const dx = cx - a.x;
    const dy = cy - a.y;
    if (!dx && !dy) return;
    a.x = cx;
    a.y = cy;
    const el = target.closest<HTMLElement>('.cw-node');
    if (!el) {
      a.mute = '';
      // far outside the fan it folds up; between two names it waits
      const away = fanned && !!stage.current && cx - stage.current.getBoundingClientRect().left > reach - shift + 60;
      if (away && a.want !== '-') {
        a.want = '-';
        wait(260, fold);
      } else if (!away) stop();
      return;
    }
    const id = el.dataset.id!;
    if (a.mute === id) return;
    a.mute = '';
    const g = way.find((f) => f.group.id === id);
    if (el.classList.contains('set') || at === id || (g && dx >= 0)) return stop();
    const outwards = dx > Math.abs(dy) * 0.5;
    if (a.want === id && outwards) return;
    a.want = id;
    wait(performance.now() < a.calm ? 280 : !fanned ? 130 : outwards ? 190 : 45, () => {
      a.want = '';
      setAt(id);
    });
  };
  const onMove = (e: PointerEvent) => {
    if (e.pointerType !== 'touch') point(e.clientX, e.clientY, e.target as Element);
  };

  const choose = (s: Spot) => {
    if (s.deck) {
      onSet(s.deck);
      if (!pickBox) fold();
      return;
    }
    if (aim.current.touch && at !== s.id && inside(s.group!).length) return setAt(s.id);
    onOpen(s.id);
    if (pickBox) return;
    aim.current.mute = s.id;
    fold();
  };

  // a full ring turns with the scroll wheel (React's own wheel listener can't hold the page) or a finger
  const live = useRef({ spots, overs, shift });
  live.current = { spots, overs, shift };
  useEffect(() => {
    const el = stage.current!;
    let last: number | null = null;
    /** turns the ring under the pointer, if it is a full one */
    const spin = (cx: number, by: number) => {
      const at = cx - el.getBoundingClientRect().left + live.current.shift;
      const ring = Math.max(0, ...live.current.spots.filter((s) => s.x - 40 < at).map((s) => s.ring));
      const id = live.current.spots.find((s) => s.ring === ring)?.from?.group.id ?? '';
      const over = live.current.overs[id];
      if (!over) return false;
      setTurn((t) => ({ ...t, [id]: clamp((t[id] ?? 0) + by, 0, over) }));
      return true;
    };
    const wheel = (e: WheelEvent) => void (!e.ctrlKey && spin(e.clientX, e.deltaY) && e.preventDefault());
    const start = (e: TouchEvent) => (last = e.touches[0].clientY);
    const move = (e: TouchEvent) => {
      const y = e.touches[0].clientY;
      if (last !== null && spin(e.touches[0].clientX, last - y)) e.preventDefault();
      last = y;
    };
    el.addEventListener('wheel', wheel, { passive: false });
    el.addEventListener('touchstart', start, { passive: true });
    el.addEventListener('touchmove', move, { passive: false });
    return () => {
      el.removeEventListener('wheel', wheel);
      el.removeEventListener('touchstart', start);
      el.removeEventListener('touchmove', move);
    };
  }, []);

  // a tap beside the wheel folds it up
  useEffect(() => {
    if (!fanned) return;
    const down = (e: Event) => !stage.current?.contains(e.target as Node) && fold();
    window.addEventListener('pointerdown', down);
    window.addEventListener('dragend', fold);
    return () => {
      window.removeEventListener('pointerdown', down);
      window.removeEventListener('dragend', fold);
    };
  }, [fanned]);

  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape' && fanned) {
      e.stopPropagation();
      return fold();
    }
    const el = (e.target as HTMLElement).closest<HTMLElement>('.cw-node');
    const s = el && spots.find((q) => `${q.ring}:${q.id}` === el.dataset.key);
    if (!s || !e.key.startsWith('Arrow')) return;
    e.preventDefault();
    const focus = (id: string, ring: number) => requestAnimationFrame(() => stage.current?.querySelector<HTMLElement>(`[data-key="${CSS.escape(`${ring}:${id}`)}"]`)?.focus());
    const same = spots.filter((q) => q.ring === s.ring);
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      const next = same[same.indexOf(s) + (e.key === 'ArrowDown' ? 1 : -1)];
      if (!next) return;
      setAt(next.group ? next.id : (next.from?.group.id ?? null));
      focus(next.id, next.ring);
    } else if (e.key === 'ArrowRight' && s.group) {
      const first = inside(s.group)[0];
      setAt(s.id);
      if (first) requestAnimationFrame(() => focus(first.id, s.ring + 1));
    } else if (e.key === 'ArrowLeft' && s.from) {
      setAt(s.from.group.id);
      focus(s.from.group.id, s.ring - 1);
    }
  };

  const shown = wayTo(folders, openId).map((f) => f.group.id);
  const last = way[way.length - 1]?.group.id;
  return (
    <div ref={host} className={`cw ${wide ? '' : 'over'} ${fanned ? 'fanned' : ''}`} style={{ height: H }}>
      <div
        ref={stage}
        className={`cw-stage ${Object.keys(overs).length ? 'turns' : ''}`}
        style={{ left: -size.edge, width: fanned || !wide ? W : REST }}
        role="group"
        aria-label={label}
        onPointerDownCapture={(e) => (aim.current.touch = e.pointerType === 'touch')}
        onPointerMove={onMove}
        onPointerLeave={(e) => {
          aim.current.mute = '';
          if (e.pointerType === 'touch') return;
          aim.current.want = '-';
          wait(260, fold);
        }}
        onDragOverCapture={(e) => {
          e.preventDefault();
          point(e.clientX, e.clientY, e.target as Element);
        }}
        onDragLeave={(e) => !stage.current!.contains(e.relatedTarget as Node) && wait(260, fold)}
        onDrop={fold}
        onKeyDown={onKey}
      >
        <svg ref={svg} className="cw-svg" aria-hidden="true">
          <g className="cw-slide" style={{ transform: `translateX(${-shift}px)` }}>
            {rings.map((_, ring) => (
              <path key={ring} className="cw-ring" d={`M${x(ring, 0) - 10} 0A${RADIUS + out[ring]} ${RADIUS + out[ring]} 0 0 1 ${x(ring, H) - 10} ${H}`} />
            ))}
            {spots
              .filter((s) => s.from && s.y > 0 && s.y < H)
              .map((s) => {
                const f = spots.find((q) => q.id === s.from!.group.id && q.ring === s.ring - 1)!;
                return <path key={`${s.ring}:${s.id}`} className={`cw-line ${way.includes(s.group!) ? 'hot' : ''}`} style={{ ['--c' as string]: s.group?.group.color } as CSSProperties} data-from={`${f.ring}:${f.id}`} data-at={`${f.x} ${f.y} ${s.x} ${s.y} ${x(f.ring, H / 2) + room[f.ring]}`} />;
              })}
          </g>
        </svg>
        <button className={`cw-hub ${openId ? '' : 'on'} ${dropOn === 'root' ? 'drop' : ''}`} style={{ top: H / 2 - 74, transform: `translateX(${-shift}px)` }} aria-label={allLabel} title={allLabel} onClick={() => (onOpen(''), fold())} {...drop?.(null)}>
          <span>
            All
            {total > 0 && <small>{total}</small>}
          </span>
        </button>
        {spots.map((s) => {
          const g = s.group?.group;
          const h = g ? 34 : 30;
          const n = dueOf({ group: g, deck: s.deck });
          const f = s.from && spots.find((q) => q.id === s.from!.group.id && q.ring === s.ring - 1);
          const on = !!g && way.some((q) => q.group.id === g.id);
          const cls = ['cw-node', g ? '' : 'set', on ? 'on' : '', fanned && !on && s.from?.group.id !== last ? 'dim' : '', g && shown.includes(g.id) ? 'here' : '', dropOn === s.id ? 'drop' : '', (g ?? s.deck!).off ? 'off' : ''];
          return (
            <button
              key={`${s.ring}:${s.id}`}
              data-key={`${s.ring}:${s.id}`}
              data-id={s.id}
              className={cls.filter(Boolean).join(' ')}
              style={{ ['--c' as string]: g?.color ?? s.deck!.color, ['--from' as string]: f ? `translate(${f.x - shift + 60}px, ${f.y - h / 2}px)` : `translate(${s.x - shift - 24}px, ${s.y - h / 2}px)`, height: h, maxWidth: room[s.ring], transform: `translate(${s.x - shift}px, ${s.y - h / 2}px)` } as CSSProperties}
              aria-current={g && g.id === openId ? 'page' : undefined}
              aria-expanded={g ? on : undefined}
              title={g ? g.title : s.deck!.title}
              onClick={() => choose(s)}
              onContextMenu={(e) => (g ? onGroupMenu(e, g) : onSetMenu(e, s.deck!))}
              {...(g ? drop?.(g.id) : {})}
            >
              {pickBox?.({ group: g, deck: s.deck }) ?? (g && <span className="pl-dot" style={{ background: g.color }} />)}
              <span className="cw-name">{g?.title ?? s.deck!.title}</span>
              {!!n && <span className={`cw-n ${typeof n === 'string' ? 'word' : ''}`}>{n}</span>}
              {g && s.id === last && <Icon name="chevronRight" size={13} stroke={2.4} />}
            </button>
          );
        })}
      </div>
    </div>
  );
}
