/*
 * The workspace beside a PDF (LiquidText-style): a big canvas you pan and zoom, with cards (Card.tsx), groups of cards
 * stuck together, and ink. Works the same with mouse, finger and Pencil:
 *   - drag a card anywhere; near another card's top or bottom edge it snaps to it and they become a group. Dragging a
 *     card out of a group takes it out, dragging the group's title bar moves all of it. Ink on a card moves with it.
 *   - tap an excerpt → its passage; tap a note → write; the picked card shows colours, link knob, width handle, bin.
 *   - pinch / ⌃ wheel zooms; the Pencil draws on the canvas at any time.
 *   - a double click on the empty canvas makes a note there (left empty, it goes away again); a right click or a held finger
 *     opens the + menu there. A double click on a card takes a link string from it (PdfView gesture).
 *   - several at once: drag over the canvas with the mouse, ⇧-click, or the lasso (cards and ink).
 */
import { useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as RPointerEvent, type RefObject } from 'react';
import type { Excerpt, InkStroke, LinkEnd, WsGroup } from '../../types';
import { flushSync } from 'react-dom';
import { usePinchZoom, zoomAtCentre } from '../../lib/pinch';
import { CARD_COLORS, CARD_W, dropCard, groupCards, MAX_W, membersOf, MIN_W, moveStrokes, removeCards, strokesIn, ungroup, WS_H, WS_W, type Board } from '../../lib/pdfWorkspace';
import { uid } from '../../lib/ids';
import { InkSurface, type InkTool } from '../InkSurface';
import { appear, settle, vanish } from '../../lib/motion';
import { Icon } from '../Icon';
import { CardBody } from './Card';

type B = { x: number; y: number; w: number; h: number };
const hits = (a: B, b: B) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const SNAP = 26;
/** a file dragged out of the navigator (WindowManager.tsx ITEM_MIME) */
const ITEM_MIME = 'application/x-mystudy-item';

export interface WsApi {
  /** client point → canvas px */
  toWorld: (x: number, y: number) => { x: number; y: number };
  /** a free place in the visible part for a card of this size */
  freeSpot: (h?: number) => { x: number; y: number };
  zoom: (to: 'in' | 'out' | 'fit') => void;
  /** the drawn strokes that are picked (lasso, frame) */
  pickedInk: () => number[];
}

interface Drag {
  cards: string[];
  groups: string[];
  dx: number;
  dy: number;
  /** a single card: where it is while it moves (it leaves its group) */
  solo?: { id: string; x: number; y: number; w: number };
  to?: { card: string; place: 'before' | 'after' } | null;
  ink: number[];
}

export function Workspace({
  excerpts,
  groups,
  ink,
  tool,
  carrying,
  inkColor,
  selected,
  focus,
  recording,
  api,
  style,
  sourceOf,
  onSelect,
  onEdit,
  onPatch,
  onPatchGroup,
  onJump,
  onLinkStart,
  onOpenItem,
  onDropFiles,
  onDropText,
  onDropHtml,
  onCopy,
  onDropItem,
  onTap,
  onEmpty,
  onMenu,
  onStopRecording,
  onInk,
  onLive,
  onClose,
}: {
  excerpts: Excerpt[];
  groups: WsGroup[];
  ink: InkStroke[];
  tool: InkTool;
  /** a link string hangs on the pointer */
  carrying: boolean;
  inkColor: string;
  selected: string[];
  focus: { id: string; n: number } | null;
  recording: number | null;
  api: RefObject<WsApi | null>;
  style?: CSSProperties;
  sourceOf: (e: Excerpt) => string;
  onSelect: (ids: string[]) => void;
  onEdit: (fn: (b: Board) => Board, ink?: (i: InkStroke[]) => InkStroke[]) => void;
  onPatch: (id: string, patch: Partial<Excerpt>) => void;
  onPatchGroup: (id: string, patch: Partial<WsGroup>) => void;
  onJump: (e: Excerpt) => void;
  onLinkStart: (from: LinkEnd, e: PointerEvent) => void;
  onOpenItem: (id: string) => void;
  onDropFiles: (files: File[], at: { x: number; y: number }) => void;
  onDropText: (text: string, at: { x: number; y: number }) => void;
  /** something dragged over from a web page or another app: `html` may hold pictures */
  onDropHtml: (html: string, text: string, at: { x: number; y: number }) => void;
  /** the picked cards and drawing go to the clipboard */
  onCopy: () => void;
  onDropItem: (id: string, at: { x: number; y: number }) => void;
  /** a double click on the empty canvas: makes a note, returns its id */
  onTap: (at: { x: number; y: number }) => string;
  /** a note was left without a word */
  onEmpty: (id: string) => void;
  /** the + menu, at a button or at a point of the canvas */
  onMenu: (at: DOMRect, pos?: { x: number; y: number }) => void;
  onStopRecording: () => void;
  onInk: (next: InkStroke[], el: HTMLElement) => void;
  /** a drag or zoom changed where things are */
  onLive: () => void;
  onClose: () => void;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  const world = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLDivElement>(null);
  const [zoom, setZoom] = useState(1);
  const z = useRef(zoom);
  z.current = zoom;
  const [over, setOver] = useState(false);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [size, setSize] = useState<{ id: string; w: number } | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [lasso, setLasso] = useState(false);
  const [rubber, setRubber] = useState<B | null>(null);
  const [selInk, setSelInk] = useState<number[]>([]);
  const st = useRef({ excerpts, groups, ink, selected, selInk });
  st.current = { excerpts, groups, ink, selected, selInk };
  usePinchZoom(scroller, world, zoom, setZoom, [], 0.25, 3, { onLive });
  useEffect(onLive);
  useEffect(() => setSelInk([]), [ink.length]);

  /* ---------------------------------------------------------------- places */
  const toWorld = useCallback((x: number, y: number) => {
    const r = canvas.current!.getBoundingClientRect();
    return { x: (x - r.left) / z.current, y: (y - r.top) / z.current };
  }, []);
  const boxOf = useCallback(
    (el: Element): B => {
      const r = el.getBoundingClientRect();
      const p = toWorld(r.left, r.top);
      return { ...p, w: r.width / z.current, h: r.height / z.current };
    },
    [toWorld],
  );
  const cardEl = (id: string) => canvas.current?.querySelector<HTMLElement>(`[data-x="${id}"]`) ?? null;
  const allBoxes = () => Array.from(canvas.current?.querySelectorAll<HTMLElement>('[data-free]') ?? []).map(boxOf);
  useImperativeHandle(api, () => ({
    toWorld,
    pickedInk: () => st.current.selInk,
    freeSpot: (h = 130) => {
      const s = scroller.current!;
      const v = { x: s.scrollLeft / z.current, y: s.scrollTop / z.current, w: s.clientWidth / z.current, h: s.clientHeight / z.current };
      const taken = allBoxes();
      for (let y = v.y + 20; y < WS_H - h; y += 20)
        for (let x = v.x + 20; x === v.x + 20 || x + CARD_W + 12 < v.x + v.w; x += 20) {
          const b = { x: x - 10, y: y - 10, w: CARD_W + 20, h: h + 20 };
          if (!taken.some((t) => hits(t, b))) return { x, y };
        }
      return { x: v.x + 20, y: v.y + 20 };
    },
    zoom: (to) => {
      const s = scroller.current, w = world.current;
      if (!s || !w) return;
      if (to !== 'fit') return zoomAtCentre(s, w, z.current, Math.max(0.25, Math.min(3, +(z.current * (to === 'in' ? 1.2 : 1 / 1.2)).toFixed(3))), setZoom);
      const bs = allBoxes();
      if (!bs.length) return zoomAtCentre(s, w, z.current, 1, setZoom);
      const x0 = Math.min(...bs.map((b) => b.x)) - 24, y0 = Math.min(...bs.map((b) => b.y)) - 30;
      const x1 = Math.max(...bs.map((b) => b.x + b.w)) + 24, y1 = Math.max(...bs.map((b) => b.y + b.h)) + 24;
      const f = Math.max(0.25, Math.min(1.2, s.clientWidth / (x1 - x0), s.clientHeight / (y1 - y0)));
      zoomAtCentre(s, w, z.current, f, setZoom);
      s.scrollTo({ left: x0 * f, top: y0 * f });
    },
  }));

  // new cards and groups grow out of their place (a whole workspace arriving, e.g. by sync, just appears)
  const born = useRef(new Set<string>());
  const known = useRef(new Set([...excerpts, ...groups].map((x) => x.id)));
  useLayoutEffect(() => {
    const now = [...excerpts, ...groups].map((x) => x.id);
    const fresh = now.filter((id) => !known.current.has(id));
    known.current = new Set(now);
    if (!fresh.length || fresh.length > 3) return;
    for (const id of fresh) {
      appear(canvas.current?.querySelector<HTMLElement>(`[data-x="${id}"], [data-g="${id}"]`) ?? null);
      born.current.add(id);
      window.setTimeout(() => born.current.delete(id), 600);
    }
  }, [excerpts, groups]);

  // show the card asked for (its passage was tapped, or it is new)
  useEffect(() => {
    if (!focus) return;
    const e = st.current.excerpts.find((x) => x.id === focus.id);
    if (!e) return;
    const g = e.group && st.current.groups.find((x) => x.id === e.group);
    if (g && g.closed) onPatchGroup(g.id, { closed: undefined });
    const t = window.setTimeout(() => {
      const el = cardEl(focus.id), s = scroller.current;
      if (!el || !s) return;
      const r = el.getBoundingClientRect(), v = s.getBoundingClientRect();
      if (r.top < v.top + 8 || r.bottom > v.bottom - 8 || r.left < v.left + 8 || r.right > v.right - 8)
        s.scrollBy({ left: r.left + r.width / 2 - v.left - v.width / 2, top: r.top + Math.min(r.height, v.height) / 2 - v.top - v.height / 2, behavior: 'smooth' });
      if (!born.current.has(focus.id)) {
        el.classList.remove('pulse');
        void el.offsetWidth;
        el.classList.add('pulse');
      }
      if (e.kind === 'note' && !e.text) setEditing(e.id);
    }, 40);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focus]);

  /* ---------------------------------------------------------------- dragging */
  const inkOn = tool !== 'none' || lasso;
  /** follow a pointer: `move` gets every step (also while the canvas scrolls at an edge), `end` whether it moved */
  const track = (e: RPointerEvent, move: (x: number, y: number) => void, end: (moved: boolean, x: number, y: number, cancelled: boolean) => void, edge = true) => {
    const id = e.pointerId;
    const sx = e.clientX, sy = e.clientY;
    let x = sx, y = sy, moved = false, raf = 0;
    const loop = () => {
      const s = scroller.current;
      if (!s) return;
      const r = s.getBoundingClientRect();
      const near = (p: number, a: number, b: number) => (p < a + 36 ? -Math.min(14, (a + 36 - p) / 3) : p > b - 36 ? Math.min(14, (p - b + 36) / 3) : 0);
      // only over the workspace: on the way to the PDF it stays put
      if (moved && x > r.left - 4 && x < r.right + 4 && y > r.top - 4 && y < r.bottom + 4) {
        const l = s.scrollLeft, t = s.scrollTop;
        s.scrollLeft += near(x, r.left, r.right);
        s.scrollTop += near(y, r.top, r.bottom);
        if (s.scrollLeft !== l || s.scrollTop !== t) move(x, y);
      }
      raf = requestAnimationFrame(loop);
    };
    const mv = (ev: PointerEvent) => {
      if (ev.pointerId !== id) return;
      (x = ev.clientX), (y = ev.clientY);
      if (!moved && Math.hypot(x - sx, y - sy) < (ev.pointerType === 'mouse' ? 4 : 8)) return;
      moved = true;
      move(x, y);
    };
    const stop = (cancelled: boolean) => {
      window.removeEventListener('pointermove', mv);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', cancel);
      window.removeEventListener('pointerdown', second, true);
      cancelAnimationFrame(raf);
      end(moved, x, y, cancelled);
    };
    const up = (ev: PointerEvent) => ev.pointerId === id && stop(false);
    const cancel = (ev: PointerEvent) => ev.pointerId === id && stop(true);
    // a second finger: it is a pinch, not a drag
    const second = (ev: PointerEvent) => ev.pointerId !== id && ev.pointerType === 'touch' && e.pointerType === 'touch' && stop(true);
    window.addEventListener('pointermove', mv);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', cancel);
    window.setTimeout(() => window.addEventListener('pointerdown', second, true));
    if (edge) raf = requestAnimationFrame(loop);
  };

  /** move free cards, whole groups and ink together */
  const dragMany = (e: RPointerEvent, cards: string[], gs: string[], inkIdx: number[], onTap: () => void) => {
    const from = toWorld(e.clientX, e.clientY);
    const boxes = [...cards.map(cardEl), ...gs.map((g) => canvas.current?.querySelector(`[data-g="${g}"]`))].filter((x): x is HTMLElement => !!x).map(boxOf);
    const idx = [...new Set([...inkIdx, ...boxes.flatMap((b) => strokesIn(st.current.ink, b))])];
    const minX = Math.min(...boxes.map((b) => b.x), WS_W), minY = Math.min(...boxes.map((b) => b.y), WS_H);
    const delta = (x: number, y: number) => {
      const p = toWorld(x, y);
      return { dx: Math.max(boxes.length ? -minX : -WS_W, p.x - from.x), dy: Math.max(boxes.length ? -minY : -WS_H, p.y - from.y) };
    };
    track(
      e,
      (x, y) => setDrag({ cards, groups: gs, ink: idx, ...delta(x, y) }),
      (moved, x, y, cancelled) => {
        setDrag(null);
        if (cancelled) return;
        if (!moved) return onTap();
        const { dx, dy } = delta(x, y);
        onEdit(
          (b) => ({
            ...b,
            excerpts: b.excerpts.map((c) => (cards.includes(c.id) && !c.group ? { ...c, x: Math.min(WS_W - 60, c.x + dx), y: Math.min(WS_H - 60, c.y + dy) } : c)),
            groups: b.groups.map((g) => (gs.includes(g.id) ? { ...g, x: Math.min(WS_W - 60, g.x + dx), y: Math.min(WS_H - 60, g.y + dy) } : g)),
          }),
          idx.length ? (l) => moveStrokes(l, idx, dx, dy) : undefined,
        );
      },
    );
  };

  const jumping = useRef(0);
  const linking = useRef(carrying);
  linking.current = carrying;
  // a string is taken from the card: it isn't being written on
  useEffect(() => void (carrying && setEditing(null)), [carrying]);
  const dragCard = (e: RPointerEvent, c: Excerpt) => {
    if (inkOn || (e.pointerType === 'mouse' && e.button !== 0)) return;
    if ((e.target as Element).closest('textarea,input,button,a,audio,video,iframe,.wc-bar')) return;
    e.stopPropagation();
    const target = e.target as Element;
    const add = e.shiftKey || e.metaKey;
    const el = cardEl(c.id)!;
    const b0 = boxOf(el);
    const p0 = toWorld(e.clientX, e.clientY);
    const others = Array.from(canvas.current!.querySelectorAll<HTMLElement>('[data-x]'))
      .filter((o) => o !== el)
      .map((o) => ({ id: o.dataset.x!, b: boxOf(o) }));
    const idx = strokesIn(st.current.ink, b0);
    const at = (x: number, y: number) => {
      const p = toWorld(x, y);
      const box = { x: Math.max(0, Math.min(WS_W - 60, b0.x + p.x - p0.x)), y: Math.max(0, Math.min(WS_H - 60, b0.y + p.y - p0.y)), w: b0.w, h: b0.h };
      // stick to a card whose top / bottom edge is near, or that lies under the pointer
      let to: Drag['to'] = null, best = SNAP;
      for (const o of others) {
        const side = Math.min(box.x + box.w, o.b.x + o.b.w) - Math.max(box.x, o.b.x);
        if (side < 0.4 * Math.min(box.w, o.b.w)) continue;
        const under = p.x > o.b.x && p.x < o.b.x + o.b.w && p.y > o.b.y && p.y < o.b.y + o.b.h;
        const after = under ? (p.y > o.b.y + o.b.h / 2 ? 0 : Infinity) : Math.abs(box.y - (o.b.y + o.b.h));
        const before = under ? (p.y > o.b.y + o.b.h / 2 ? Infinity : 0) : Math.abs(box.y + box.h - o.b.y);
        if (after < best) (best = after), (to = { card: o.id, place: 'after' });
        if (before < best) (best = before), (to = { card: o.id, place: 'before' });
      }
      return { box, to };
    };
    track(
      e,
      (x, y) => {
        const { box, to } = at(x, y);
        setDrag({ cards: [], groups: [], dx: box.x - b0.x, dy: box.y - b0.y, solo: { id: c.id, x: box.x, y: box.y, w: c.group ? box.w : (c.w ?? CARD_W) }, to, ink: idx });
      },
      (moved, x, y, cancelled) => {
        setDrag(null);
        if (cancelled) return;
        if (moved) {
          // let go over the PDF: back to where it was
          if (!document.elementFromPoint(x, y)?.closest('.ws-scroll')) return;
          const { box, to } = at(x, y);
          onEdit((b) => dropCard(b, c.id, Math.round(box.x), Math.round(box.y), to, () => uid('g')), idx.length ? (l) => moveStrokes(l, idx, box.x - b0.x, box.y - b0.y) : undefined);
          return void requestAnimationFrame(() => settle(cardEl(c.id)));
        }
        const sel = st.current.selected;
        if (add) return onSelect(sel.includes(c.id) ? sel.filter((s) => s !== c.id) : [...sel, c.id]);
        onSelect([c.id]);
        if (c.kind === 'note' || target.closest('[data-edit]')) setEditing(c.id);
        else if (c.page) {
          // a moment later: a double click links it instead of scrolling the PDF away
          window.clearTimeout(jumping.current);
          jumping.current = window.setTimeout(() => !linking.current && onJump(c), 240);
        }
      },
    );
  };

  const resize = (e: RPointerEvent, c: Excerpt) => {
    e.stopPropagation();
    e.preventDefault();
    const x0 = e.clientX, w0 = c.w ?? CARD_W;
    const at = (x: number) => Math.round(Math.max(MIN_W, Math.min(MAX_W, w0 + (x - x0) / z.current)));
    track(e, (x) => setSize({ id: c.id, w: at(x) }), (moved, x, _y, cancelled) => (setSize(null), moved && !cancelled && onEdit((b) => ({ ...b, excerpts: b.excerpts.map((k) => (k.id === c.id ? { ...k, w: at(x) } : k)) }))), false);
  };

  /* ---------------------------------------------------------------- several at once */
  const pickIn = (inside: (x: number, y: number) => boolean) => {
    const cards = Array.from(canvas.current!.querySelectorAll<HTMLElement>('[data-x]'))
      .filter((el) => {
        const b = boxOf(el);
        return inside(b.x + b.w / 2, b.y + b.h / 2);
      })
      .map((el) => el.dataset.x!);
    const strokes = st.current.ink
      .map((s, i) => (s.pts.filter((p) => inside(p[0] * WS_W, p[1] * WS_H)).length > s.pts.length * 0.6 ? i : -1))
      .filter((i) => i >= 0);
    onSelect(cards);
    setSelInk(strokes);
  };
  const lastTap = useRef({ t: 0, x: 0, y: 0 });
  const background = (e: RPointerEvent) => {
    if (inkOn || (e.target as Element).closest('[data-free],.ws-frame')) return;
    // ends the writing first (an empty note goes away then)
    canvas.current?.querySelector<HTMLElement>('.wc-input')?.blur();
    setEditing(null);
    if (!e.shiftKey) onSelect([]), setSelInk([]);
    if (e.button !== 0 || e.ctrlKey || e.pointerType === 'pen') return;
    const tap = (x: number, y: number) => {
      const t = performance.now(), l = lastTap.current;
      lastTap.current = { t, x, y };
      if (t - l.t > 420 || Math.hypot(x - l.x, y - l.y) > (e.pointerType === 'touch' ? 28 : 10)) return;
      lastTap.current.t = 0;
      const id = onTap(toWorld(x, y));
      // at once, still inside the tap: only then does the iPad bring up its keyboard
      flushSync(() => setEditing(id));
      if (e.pointerType !== 'touch') return;
      // the mouse press browsers send after a tap would take the keyboard away again
      const keep = (ev: Event) => ev.preventDefault();
      window.addEventListener('mousedown', keep, { capture: true, once: true });
      window.setTimeout(() => window.removeEventListener('mousedown', keep, true), 400);
    };
    if (e.pointerType === 'touch') {
      const { clientX, clientY } = e;
      let held = false;
      const hold = window.setTimeout(() => {
        held = true;
        onMenu(new DOMRect(clientX, clientY, 0, 0), toWorld(clientX, clientY));
      }, 480);
      return track(e, () => window.clearTimeout(hold), (moved, x, y, cancelled) => (window.clearTimeout(hold), !moved && !cancelled && !held && tap(x, y)), false);
    }
    const a = toWorld(e.clientX, e.clientY);
    const rect = (x: number, y: number) => {
      const b = toWorld(x, y);
      return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y) };
    };
    track(e, (x, y) => setRubber(rect(x, y)), (moved, x, y, cancelled) => {
      setRubber(null);
      if (cancelled) return;
      if (!moved) return e.shiftKey ? undefined : tap(x, y);
      const r = rect(x, y);
      pickIn((px, py) => px > r.x && px < r.x + r.w && py > r.y && py < r.y + r.h);
    });
  };
  const many = selected.length > 1 || (selInk.length > 0 && selected.length + selInk.length > 0);
  const [frame, setFrame] = useState<B | null>(null);
  useEffect(() => {
    if (!many) return void (frame && setFrame(null));
    const bs = selected.map(cardEl).filter((x): x is HTMLElement => !!x).map(boxOf);
    for (const i of selInk) {
      const s = ink[i];
      if (!s) continue;
      const xs = s.pts.map((p) => p[0] * WS_W), ys = s.pts.map((p) => p[1] * WS_H);
      bs.push({ x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) });
    }
    if (!bs.length) return void (frame && setFrame(null));
    const x = Math.min(...bs.map((b) => b.x)) - 10, y = Math.min(...bs.map((b) => b.y)) - 10;
    const f = { x, y, w: Math.max(...bs.map((b) => b.x + b.w)) + 10 - x, h: Math.max(...bs.map((b) => b.y + b.h)) + 10 - y };
    if (!drag && (!frame || (['x', 'y', 'w', 'h'] as const).some((k) => Math.abs(frame[k] - f[k]) > 0.5))) setFrame(f);
  });

  const inkSel = useMemo(() => new Set(drag ? drag.ink : selInk), [drag, selInk]);
  const soloCard = drag?.solo ? excerpts.find((c) => c.id === drag.solo!.id) : null;

  /** the bar of a picked card stays inside the visible part: below the card at the top edge, pushed left at the right one */
  const inSight = (el: HTMLElement | null) => {
    const v = scroller.current?.getBoundingClientRect();
    if (!el || !v) return;
    el.style.marginLeft = '';
    delete el.dataset.below;
    const r = el.getBoundingClientRect();
    if (r.top < v.top + 4) el.dataset.below = '';
    const over = Math.min(r.right - v.right + 6, r.left - v.left - 6);
    if (over > 0) el.style.marginLeft = `${-over / z.current}px`;
  };

  /* ---------------------------------------------------------------- drawing one card */
  const card = (c: Excerpt, opts: { x?: number; y?: number; w?: number; solo?: boolean; inGroup?: boolean; last?: boolean }) => {
    const on = selected.length === 1 && selected[0] === c.id && !drag && !lasso;
    const w = size?.id === c.id ? size.w : (opts.w ?? c.w ?? CARD_W);
    const to = drag?.to?.card === c.id && !opts.solo ? drag.to.place : '';
    return (
      <div
        key={opts.solo ? 'solo' : c.id}
        data-x={opts.solo ? undefined : c.id}
        data-solo={opts.solo ? c.id : undefined}
        data-free={opts.inGroup || opts.solo ? undefined : ''}
        {...(tool === 'none' && !lasso ? { 'data-ink-ignore': '' } : {})}
        className={`ws-card k-${c.kind} ${selected.includes(c.id) ? 'sel' : ''} ${opts.solo ? 'dragging' : ''} ${drag?.solo?.id === c.id && !opts.solo ? 'ghost' : ''} ${to ? `snap-${to}` : ''} ${c.color === '#ffffff' ? 'white' : ''}`}
        style={{ ...(opts.inGroup ? {} : { left: opts.x, top: opts.y, width: w }), ['--xc' as string]: c.color } as CSSProperties}
        onPointerDown={(e) => dragCard(e, c)}
      >
        <CardBody
          e={c}
          source={sourceOf(c)}
          editing={editing === c.id && !opts.solo}
          onEdit={() => (onSelect([c.id]), setEditing(c.id))}
          onDone={(text, leave) => (setEditing((x) => (x === c.id ? null : x)), leave && onSelect([]), c.kind === 'note' && !text.trim() && onEmpty(c.id))}
          onSave={(p) => onPatch(c.id, p)}
          onJump={() => (onSelect([c.id]), onJump(c))}
          onOpenItem={onOpenItem}
        />
        {!opts.solo && !drag && (
          <button className="wc-knob" title="Drag to another card or into the PDF to link them" aria-label="Link this card" style={{ transform: `translate(50%, -50%) scale(${1 / Math.max(0.6, zoom)})` }} onPointerDown={(e) => (e.preventDefault(), e.stopPropagation(), onLinkStart({ card: c.id }, e.nativeEvent))}>
            <Icon name="link" size={12} stroke={2.2} />
          </button>
        )}
        {on && (
          <>
            <div className="wc-bar" ref={inSight} style={{ transform: `scale(${1 / zoom})` }}>
              {CARD_COLORS.map((k) => (
                <button key={k} className={`dot ${c.color === k ? 'on' : ''}`} style={{ background: k }} aria-label={`Colour ${k}`} onClick={() => onEdit((b) => ({ ...b, excerpts: b.excerpts.map((x) => (x.id === c.id ? { ...x, color: k } : x)) }))} />
              ))}
              <button className="ic" title="Write on this card" aria-label="Write on this card" onClick={() => setEditing(c.id)}>
                <Icon name="edit" size={14} />
              </button>
              <button className="ic" title="Copy (⌘C)" aria-label="Copy this card" onClick={onCopy}>
                <Icon name="copy" size={14} />
              </button>
              <button className="ic" title="Remove" aria-label="Remove this card" onClick={() => (vanish(cardEl(c.id)), onSelect([]), onEdit((b) => removeCards(b, [c.id])))}>
                <Icon name="trash" size={14} />
              </button>
            </div>
            {!opts.inGroup && <span className="wc-size" title="Drag to change the width" onPointerDown={(e) => resize(e, c)} />}
          </>
        )}
      </div>
    );
  };

  const canvasTool: InkTool = lasso ? 'lasso' : tool;
  return (
    <aside className="pdf-ws" aria-label="Workspace" style={style}>
      <div className="ws-head">
        <b>Workspace</b>
        <span className="flex1" />
        {recording !== null && (
          <button className="ws-rec" onClick={onStopRecording} title="Stop and keep the recording">
            <i /> {Math.floor(recording / 60)}:{String(recording % 60).padStart(2, '0')} · Stop
          </button>
        )}
        <button className={`tb-btn ${lasso ? 'on' : ''}`} title="Lasso: circle cards and ink to move, group or remove them" aria-label="Lasso" onClick={() => setLasso((l) => !l)}>
          <Icon name="lasso" size={16} />
        </button>
        <button className="tb-text ws-zoom" title="Show everything on the workspace" onClick={() => api.current?.zoom('fit')}>
          {Math.round(zoom * 100)}%
        </button>
        <button className="tb-btn" data-pop-toggle title="Add a note, picture, recording, link or document" aria-label="Add to the workspace" onClick={(e) => onMenu(e.currentTarget.getBoundingClientRect())}>
          <Icon name="plus" size={16} />
        </button>
        <button className="tb-btn" title="Close the workspace" aria-label="Close the workspace" onClick={onClose}>
          <Icon name="x" size={15} />
        </button>
      </div>
      <div
        className={`ws-scroll ${over ? 'over' : ''}`}
        ref={scroller}
        onDragOver={(e) => {
          if (['text/plain', 'Files', 'text/uri-list', 'text/html', ITEM_MIME].some((t) => e.dataTransfer.types.includes(t))) {
            e.preventDefault();
            e.stopPropagation();
            setOver(true);
          }
        }}
        onContextMenu={(e) => {
          const t = e.target as Element;
          if (t.closest('textarea, input, a, audio, video')) return;
          e.preventDefault();
          const card = t.closest<HTMLElement>('[data-x]');
          if (card) return onSelect([card.dataset.x!]);
          // a held finger has its own timer (background)
          if ((e.nativeEvent as PointerEvent).pointerType !== 'touch') onMenu(new DOMRect(e.clientX, e.clientY, 0, 0), toWorld(e.clientX, e.clientY));
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          setOver(false);
          const files = Array.from(e.dataTransfer.files);
          const item = e.dataTransfer.getData(ITEM_MIME);
          if (item) return e.preventDefault(), e.stopPropagation(), onDropItem(item, toWorld(e.clientX, e.clientY));
          const t = e.dataTransfer.getData('text/uri-list') || e.dataTransfer.getData('text/plain');
          const html = e.dataTransfer.getData('text/html');
          if (!files.length && !t.trim() && !html) return;
          e.preventDefault();
          e.stopPropagation();
          const p = toWorld(e.clientX, e.clientY);
          if (files.length) onDropFiles(files, p);
          else if (/<img\b/i.test(html)) onDropHtml(html, t, p);
          else onDropText(t, p);
        }}
      >
        <div className="ws-world" ref={world} data-zoom-anchor style={{ width: WS_W * zoom, height: WS_H * zoom }}>
          <div
            className={`ws-canvas ${tool === 'eraser' ? 'tool-eraser' : ''}`}
            ref={canvas}
            style={{ width: WS_W, height: WS_H, transform: `scale(${zoom})` }}
            onPointerDown={background}
          >
            {groups.map((g) => {
              const m = membersOf(excerpts, g.id);
              const d = drag?.groups.includes(g.id) ? drag : null;
              const w = Math.max(...m.map((c) => c.w ?? CARD_W), CARD_W);
              return (
                <div key={g.id} data-g={g.id} data-free="" {...(!inkOn ? { 'data-ink-ignore': '' } : {})} data-holds={g.closed ? m.map((c) => c.id).join(' ') : undefined} className={`ws-group ${g.closed ? 'closed' : ''} ${d ? 'dragging' : ''}`} style={{ left: g.x + (d?.dx ?? 0), top: g.y + (d?.dy ?? 0), width: w + 16 }}>
                  <div
                    className="wg-head"
                    onPointerDown={(e) => {
                      if (inkOn || (e.target as Element).closest('button') || document.activeElement === e.target) return;
                      e.stopPropagation();
                      const field = (e.target as Element).closest('input');
                      if (field) e.preventDefault();
                      dragMany(e, [], [g.id], [], () => (field ? (field as HTMLInputElement).focus() : onSelect(m.map((c) => c.id))));
                    }}
                  >
                    <button aria-label={g.closed ? 'Open the group' : 'Fold the group'} title={g.closed ? 'Open the group' : 'Fold the group'} onClick={() => onPatchGroup(g.id, { closed: g.closed ? undefined : true })}>
                      <Icon name={g.closed ? 'chevronRight' : 'chevronDown'} size={13} stroke={2.2} />
                    </button>
                    <input key={g.title ?? ''} defaultValue={g.title ?? ''} placeholder="Name this group" aria-label="Name of the group" onBlur={(e) => e.target.value.trim() !== (g.title ?? '') && onPatchGroup(g.id, { title: e.target.value.trim() || undefined })} onKeyDown={(e) => (e.stopPropagation(), e.key === 'Enter' && (e.target as HTMLInputElement).blur())} />
                    <span>{m.length}</span>
                    <button
                      aria-label="Take the group apart"
                      title="Take the group apart"
                      onClick={() => onEdit((b) => ungroup(b, g.id, Object.fromEntries(m.map((c) => [c.id, (cardEl(c.id)?.offsetHeight ?? 110)]))))}
                    >
                      <Icon name="layers" size={13} />
                    </button>
                  </div>
                  {!g.closed && m.map((c) => card(c, { inGroup: true }))}
                </div>
              );
            })}
            {excerpts
              .filter((c) => !c.group)
              .map((c) => card(c, { x: c.x + (drag?.cards.includes(c.id) ? drag.dx : 0), y: c.y + (drag?.cards.includes(c.id) ? drag.dy : 0) }))}
            {soloCard && card(soloCard, { solo: true, x: drag!.solo!.x, y: drag!.solo!.y, w: drag!.solo!.w })}
            <InkSurface
              strokes={ink}
              ratio={WS_H / WS_W}
              tool={canvasTool}
              color={inkColor}
              size={0.28}
              opts={{ eraser: { mode: 'stroke', size: 0.3 }, holdToShape: true }}
              onChange={(next) => onInk(next, canvas.current!)}
              onLasso={(poly) => {
                const pts = poly.map(([x, y]) => [x * WS_W, y * WS_H]);
                setLasso(false);
                if (pts.length < 3) return onSelect([]), setSelInk([]);
                pickIn((x, y) => {
                  let ins = false;
                  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++)
                    if (pts[i][1] > y !== pts[j][1] > y && x < ((pts[j][0] - pts[i][0]) * (y - pts[i][1])) / (pts[j][1] - pts[i][1]) + pts[i][0]) ins = !ins;
                  return ins;
                });
              }}
              selected={inkSel.size ? inkSel : undefined}
              preview={drag && drag.ink.length ? [1, 0, 0, 1, drag.dx / WS_W, drag.dy / WS_W] : null}
            />
            {rubber && <div className="ws-rubber" style={{ left: rubber.x, top: rubber.y, width: rubber.w, height: rubber.h }} />}
            {frame && !inkOn && (
              <div
                className="ws-frame"
                data-ink-ignore=""
                style={{ left: frame.x + (drag?.dx ?? 0), top: frame.y + (drag?.dy ?? 0), width: frame.w, height: frame.h }}
                onPointerDown={(e) => {
                  if ((e.target as Element).closest('button')) return;
                  e.stopPropagation();
                  const inGroups = [...new Set(excerpts.filter((c) => selected.includes(c.id) && c.group).map((c) => c.group!))];
                  dragMany(e, excerpts.filter((c) => selected.includes(c.id) && !c.group).map((c) => c.id), inGroups, selInk, () => (onSelect([]), setSelInk([])));
                }}
              >
                <div className="wc-bar" ref={inSight} style={{ transform: `scale(${1 / zoom})` }}>
                  {selected.length > 1 && (
                    <button className="txt" onClick={() => {
                      const top = (id: string) => cardEl(id)?.getBoundingClientRect().top ?? 0;
                      const ids = [...selected].sort((p, q) => top(p) - top(q));
                      const id = uid('g');
                      onEdit((b) => groupCards(b, ids, id, { x: frame.x + 10, y: frame.y + 10 }));
                      onSelect([]);
                    }}>
                      Group {selected.length} cards
                    </button>
                  )}
                  {selected.length > 0 &&
                    CARD_COLORS.map((k) => <button key={k} className="dot" style={{ background: k }} aria-label={`Colour ${k}`} onClick={() => onEdit((b) => ({ ...b, excerpts: b.excerpts.map((x) => (selected.includes(x.id) ? { ...x, color: k } : x)) }))} />)}
                  <button className="ic" title="Copy (⌘C)" aria-label="Copy" onClick={onCopy}>
                    <Icon name="copy" size={14} />
                  </button>
                  <button
                    className="ic"
                    aria-label="Remove"
                    title="Remove"
                    onClick={() => {
                      const cards = selected, strokes = new Set(selInk);
                      cards.forEach((id) => vanish(cardEl(id)));
                      onSelect([]);
                      onEdit((b) => removeCards(b, cards), strokes.size ? (l) => l.filter((_, i) => !strokes.has(i)) : undefined);
                    }}
                  >
                    <Icon name="trash" size={14} />
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
        {!excerpts.length && !ink.length && (
          <div className="ws-empty">
            <p>
              <b>Pull things out of the PDF.</b> Select words, or cut out a figure with the scissors, and drag it here. It stays linked to its page.
            </p>
            <p>Double-click anywhere for a note, or a card to link it. Right-click (or hold a finger) for pictures, recordings, links and other PDFs. Draw anywhere with the pen.</p>
          </div>
        )}
      </div>
    </aside>
  );
}
