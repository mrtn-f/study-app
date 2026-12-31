/*
 * The buttons at the top right of a document, with a box that folds some of them away (lib/toolbox.ts).
 *   - the box has its own tint and an arrow; its buttons slide out beside the arrow. Lock mode: it stays open or closed
 *     when clicked. Hover mode: it opens under the pointer and closes when the pointer leaves (the small button in the
 *     open box switches, also Settings → Notes and ⌘K). In hover mode it lies over the buttons beside it, so nothing moves;
 *   - drag any button (touch: hold it first) into the box, out of it, or to another spot. While dragging, the box is open
 *     with a dashed outline and the other buttons make room where it would land. Esc puts it back.
 * On the iPad and iPhone a Library document has one row at the top: `ViewBar` puts the buttons into the row of the tabs
 * (WindowManager.tsx gives the place, `BarSlot`). There the box is a menu below the arrow, and what doesn't fit goes into it.
 * A dragged button stays mounted where it was (invisible); a copy follows the pointer and a gap shows the landing spot.
 */
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode, type PointerEvent as RPointerEvent } from 'react';
import { createPortal } from 'react-dom';
import { useUi } from '../store';
import { barLayout, dropIndex, foldAway, moveButton, rowKey, toolboxKey, TOOLBOX_MODE, TOOLBOX_OPEN, type Area, type BarKind } from '../lib/toolbox';
import { Icon } from './Icon';
import '../styles/toolbox.css';

export interface BarItem {
  id: string;
  node: ReactNode;
}

/** the place for a document's buttons in the row of its tabs; `el` is null for a tab that isn't in front */
export const BarSlot = createContext<{ el: HTMLElement | null; window: ReactNode } | null>(null);

/** the row above a document, or its buttons in the row of the tabs. `lead` = what stands at its left end, button `leadId` in the shared row */
export function ViewBar({ kind, items, lead, leadId, mark }: { kind: BarKind; items: (BarItem | false | null | undefined)[]; lead?: ReactNode; leadId?: string; mark?: boolean }) {
  const slot = useContext(BarSlot);
  if (!slot)
    return (
      <div className="view-toolbar">
        {lead}
        <ToolBar kind={kind} items={items} />
      </div>
    );
  if (!slot.el) return null;
  return createPortal(<ToolBar kind={kind} row mark={mark} items={[leadId && lead ? { id: leadId, node: lead } : null, ...items, { id: 'window', node: slot.window }]} />, slot.el);
}

/** the tabs keep at least this much of the row (a notebook on the iPhone less: + Page stays outside the box) */
const TABS_MIN = { phone: 160, phoneNotebook: 116, tablet: 190 };
const HOLD_MS = 280;
const CLOSE_MS = 280;
interface Drag {
  id: string;
  area: Area;
  index: number;
  w: number;
}

/** left edge inside the bar, wherever the button sits (an open hover box floats, so it is its own offset parent) */
const leftIn = (el: HTMLElement, bar: HTMLElement) => {
  let x = 0;
  for (let e: HTMLElement | null = el; e && e !== bar; e = e.offsetParent as HTMLElement | null) x += e.offsetLeft;
  return x;
};
const calm = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

export function ToolBar({ kind, items, row = false, mark = false }: { kind: BarKind; items: (BarItem | false | null | undefined)[]; row?: boolean; mark?: boolean }) {
  const { ui, setUi } = useUi();
  const bar = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const saveKey = row ? rowKey(kind) : toolboxKey(kind);
  const layout = barLayout(kind, ui[saveKey], row);
  const nodes = new Map(items.flatMap((i) => (i && i.node ? [[i.id, i.node] as const] : [])));
  const fits = layout.out.filter((id) => nodes.has(id));
  const [folded, setFolded] = useState<string[]>([]);
  const out = fits.filter((id) => !folded.includes(id));
  const inside = [...layout.box.filter((id) => nodes.has(id)), ...fits.filter((id) => folded.includes(id))];
  const hover = ui[TOOLBOX_MODE] === 'hover';
  // a notebook's bar is one full row (InkToolbar.tsx): the box always opens over its neighbours, and a press elsewhere closes it
  const floats = hover || row || kind === 'notebook';
  const [over, setOver] = useState(false);
  const [drag, setDrag] = useState<Drag | null>(null);
  const open = !!drag || (floats ? over : ui[TOOLBOX_OPEN] === '1');
  // menus of a button in the box may only leave it once it is fully open
  const [settled, setSettled] = useState(open);
  useEffect(() => {
    if (!open) return setSettled(false);
    const t = window.setTimeout(() => setSettled(true), 230);
    return () => window.clearTimeout(t);
  }, [open]);

  /* ---------------------------------------------------------------- one row: what doesn't fit goes into the box */
  const widths = useRef(new Map<string, number>());
  const fit = useRef(() => {});
  fit.current = () => {
    const b = bar.current;
    const line = b?.closest<HTMLElement>('.wm-tabs');
    if (!b || !line || drag) return;
    for (const el of Array.from(b.querySelectorAll<HTMLElement>(':scope > [data-tbi]'))) widths.current.set(el.dataset.tbi!, el.offsetWidth + 2);
    const cs = getComputedStyle(line);
    let room = line.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight) - TABS_MIN[document.documentElement.dataset.device !== 'phone' ? 'tablet' : kind === 'notebook' ? 'phoneNotebook' : 'phone'];
    for (const el of Array.from(line.children) as HTMLElement[]) if (el.offsetWidth && !el.matches('.wm-tablist, .wm-pick') && !el.contains(b)) room -= el.offsetWidth + 6;
    room -= (box.current?.offsetWidth ?? 0) + 12;
    const next = foldAway(fits, (id) => widths.current.get(id) ?? 46, room);
    if (next.join() !== folded.join()) setFolded(next);
  };
  useLayoutEffect(() => {
    if (row) fit.current();
  });
  useEffect(() => {
    const line = row && bar.current?.closest('.wm-tabs');
    if (!line) return;
    const ro = new ResizeObserver(() => fit.current());
    ro.observe(line);
    return () => ro.disconnect();
  }, [row]);

  const leave = useRef(0);
  const enter = (e: RPointerEvent) => {
    window.clearTimeout(leave.current);
    if (hover && e.pointerType !== 'touch') setOver(true);
  };
  const left = (e: RPointerEvent) => {
    if (!hover || e.pointerType === 'touch') return;
    window.clearTimeout(leave.current);
    leave.current = window.setTimeout(() => setOver(false), CLOSE_MS);
  };
  useEffect(() => () => window.clearTimeout(leave.current), []);
  // hover mode by touch: opened with a tap, closed by a tap anywhere else
  useEffect(() => {
    if (!floats || !over) return;
    const away = (e: PointerEvent) => (!hover || e.pointerType === 'touch') && !box.current?.contains(e.target as Node) && setOver(false);
    document.addEventListener('pointerdown', away, true);
    return () => document.removeEventListener('pointerdown', away, true);
  }, [hover, floats, over]);

  /* ---------------------------------------------------------------- the others slide out of the way */
  const spots = useRef(new Map<string, number>());
  const moving = drag ? `${drag.area}${drag.index}` : '';
  const xs = useCallback(() => {
    const m = new Map<string, number>();
    const b = bar.current;
    if (!b) return m;
    for (const el of Array.from(b.querySelectorAll<HTMLElement>('[data-tbi]'))) m.set(el.dataset.tbi!, leftIn(el, b) - b.offsetWidth);
    return m;
  }, []);
  useLayoutEffect(() => {
    const now = xs();
    if (drag && !calm())
      for (const [id, x] of now) {
        const d = (spots.current.get(id) ?? x) - x;
        const el = d && id !== drag.id ? bar.current?.querySelector<HTMLElement>(`[data-tbi="${id}"]`) : null;
        el?.animate([{ transform: `translateX(${d}px)` }, { transform: 'none' }], { duration: 190, easing: 'cubic-bezier(.2,.8,.3,1)' });
      }
    spots.current = now;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [moving]);

  /* ---------------------------------------------------------------- dragging */
  const live = useRef({ layout, out, inside, setUi });
  live.current = { layout, out, inside, setUi };
  const stop = useRef<(() => void) | null>(null);
  useEffect(() => () => stop.current?.(), []);

  const press = (e: RPointerEvent, id: string) => {
    if (e.button !== 0 || stop.current) return;
    const t = e.target as HTMLElement;
    if (t.closest('input, textarea, select, .nb-pop')) return;
    const el = e.currentTarget as HTMLElement;
    // a menu the button opened lies elsewhere on the page, but its presses arrive here too
    if (!el.contains(t)) return;
    const b = bar.current!;
    const touch = e.pointerType === 'touch';
    const pid = e.pointerId;
    const x0 = e.clientX;
    const y0 = e.clientY;
    const r = el.getBoundingClientRect();
    let ghost: HTMLElement | null = null;
    let at: Drag | null = null;
    let timer = 0;

    const target = (x: number, y: number): Drag => {
      const rest = (ids: string[]) => ids.filter((i) => i !== id);
      const br = b.getBoundingClientRect();
      const bx = box.current!.getBoundingClientRect();
      if (row) {
        // the box hangs below the row and its buttons can take several lines
        const area: Area = y > br.bottom + 4 || x >= bx.left - 4 ? 'box' : 'out';
        const spots = rest(area === 'box' ? live.current.inside : live.current.out).map((i) => b.querySelector(`[data-tbi="${i}"]`)!.getBoundingClientRect());
        const at = spots.findIndex((s) => (area === 'box' && y < s.top) || (y <= s.bottom && x < s.left + s.width / 2) || (area === 'out' && x < s.left + s.width / 2));
        return { id, area, index: at < 0 ? spots.length : at, w: r.width };
      }
      const area: Area = x >= bx.left - 4 && x <= bx.right + 12 ? 'box' : 'out';
      const ids = rest(area === 'box' ? live.current.inside : live.current.out);
      // offsetLeft: where a button is headed, not where its slide is right now; the gap doesn't count
      const gap = b.querySelector<HTMLElement>('.tbi-gap');
      const mids = ids.map((i) => {
        const o = b.querySelector<HTMLElement>(`[data-tbi="${i}"]`)!;
        const shift = gap && gap.parentElement === o.parentElement && gap.offsetLeft < o.offsetLeft ? r.width / 2 : gap && gap.parentElement === o.parentElement ? -r.width / 2 : 0;
        return br.left + leftIn(o, b) + o.offsetWidth / 2 - shift;
      });
      return { id, area, index: dropIndex(x, mids), w: r.width };
    };
    const place = (x: number, y: number) => {
      const br = b.getBoundingClientRect();
      const dy = row ? y - y0 : Math.max(-14, Math.min(46, y - y0));
      ghost!.style.transform = `translate(${r.left - br.left + x - x0}px, ${r.top - br.top + dy}px)`;
      const n = target(x, y);
      if (!at || n.area !== at.area || n.index !== at.index) setDrag((at = n));
    };
    const begin = (x: number, y: number) => {
      window.clearTimeout(timer);
      spots.current = xs();
      ghost = el.cloneNode(true) as HTMLElement;
      ghost.removeAttribute('data-tbi');
      ghost.className = 'tbi tbi-ghost';
      ghost.style.width = `${r.width}px`;
      ghost.setAttribute('aria-hidden', 'true');
      b.appendChild(ghost);
      if (touch) navigator.vibrate?.(8);
      document.body.classList.add('tb-dragging');
      place(x, y);
    };
    const end = (drop: boolean) => {
      window.clearTimeout(timer);
      stop.current = null;
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', cancel);
      window.removeEventListener('keydown', key, true);
      el.removeEventListener('touchmove', still);
      document.body.classList.remove('tb-dragging');
      if (!ghost) return;
      // the click that follows the lift is part of the drag
      const eat = (ev: MouseEvent) => (ev.preventDefault(), ev.stopPropagation());
      window.addEventListener('click', eat, { capture: true, once: true });
      window.setTimeout(() => window.removeEventListener('click', eat, true), 60);
      ghost.remove();
      if (drop && at) {
        const l = live.current;
        const next = moveButton(l.layout, id, at.area, at.index, at.area === 'box' ? l.inside : l.out);
        if (JSON.stringify(next) !== JSON.stringify(l.layout)) l.setUi(saveKey, JSON.stringify(next));
      }
      setDrag(null);
    };
    const move = (ev: PointerEvent) => {
      if (ev.pointerId !== pid) return;
      if (ghost) return place(ev.clientX, ev.clientY);
      const far = Math.hypot(ev.clientX - x0, ev.clientY - y0);
      if (touch) return far > 8 ? end(false) : undefined;
      if (far > 6) begin(ev.clientX, ev.clientY);
    };
    const up = (ev: PointerEvent) => ev.pointerId === pid && end(true);
    const cancel = (ev: PointerEvent) => ev.pointerId === pid && end(false);
    const key = (ev: KeyboardEvent) => {
      if (ev.key !== 'Escape' || !ghost) return;
      ev.preventDefault();
      ev.stopPropagation();
      end(false);
    };
    // on the button itself: iOS keeps sending a touch to where it began
    const still = (ev: TouchEvent) => ghost && ev.cancelable && ev.preventDefault();
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', cancel);
    window.addEventListener('keydown', key, true);
    if (touch) {
      el.addEventListener('touchmove', still, { passive: false });
      timer = window.setTimeout(() => begin(x0, y0), HOLD_MS);
    }
    stop.current = () => end(false);
  };

  const list = (area: Area, ids: string[]) => {
    const cells: ReactNode[] = [];
    let k = 0;
    const gap = drag?.area === area ? <span key=":gap" className="tbi-gap" style={{ width: drag.w }} aria-hidden /> : null;
    for (const id of ids) {
      if (gap && id !== drag!.id && k === drag!.index) cells.push(gap);
      cells.push(
        <div key={id} data-tbi={id} className={`tbi ${drag?.id === id ? 'gone' : ''}`} onPointerDown={(e) => press(e, id)}>
          {nodes.get(id)}
        </div>,
      );
      if (id !== drag?.id) k++;
    }
    if (gap && k <= drag!.index) cells.push(gap);
    return cells;
  };

  const label = open ? 'Fold these buttons away' : `More buttons${inside.length ? ` (${inside.length})` : ''}`;
  return (
    <div className={`tbar ${row ? 'in-row' : ''} ${drag ? 'dragging' : ''}`} ref={bar}>
      {list('out', out)}
      <div className={`tbox ${open ? 'open' : ''} ${settled && open ? 'settled' : ''} ${drag ? 'target' : floats ? 'floats' : ''}`} ref={box} role="group" aria-label="Folded buttons" onPointerEnter={enter} onPointerLeave={left}>
        <div className="tbox-fold" {...(open ? {} : ({ inert: '' } as object))}>
          <div className="tbox-row">
            {list('box', inside)}
            {!inside.some((i) => i !== drag?.id) && drag?.area !== 'box' && <span className="tbox-hint">Drag buttons in here</span>}
            {!drag && !row && (
              <button
                className="tbox-mode"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  // it stays as it is now: open
                  setUi(TOOLBOX_MODE, hover ? 'lock' : 'hover');
                  if (hover) setUi(TOOLBOX_OPEN, '1');
                  else setOver(true);
                }}
                title={hover ? 'Opens when you point at it. Click: stay open or closed until the arrow is clicked' : 'Stays open or closed until you click the arrow. Click: open by pointing at it'}
                aria-label={hover ? 'Opens on hover: switch to locked' : 'Locked: switch to opening on hover'}
              >
                <Icon name={hover ? 'cursor' : 'lock'} size={12} stroke={2} />
              </button>
            )}
          </div>
        </div>
        <button
          className="tbox-arrow"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => {
            if (!floats) setUi(TOOLBOX_OPEN, open ? '0' : '1');
            else setOver((o) => !o);
          }}
          title={label}
          aria-label={label}
          aria-expanded={open}
        >
          <Icon name="chevronLeft" size={14} stroke={2.2} />
          {mark && !open && <i className="tbox-mark" />}
        </button>
      </div>
    </div>
  );
}
