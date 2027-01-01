/*
 * "Where you left off": a highlighted line across the text / page with a bubble ("You left off here · 2 h ago") at the
 * spot a document was read to when it was last closed, its tab was left or the app went to the background. A pill at
 * the pane's edge ("↓ Where you left off") jumps there while the line is out of sight and hasn't been seen yet; ⌘K
 * "Jump to where you left off" does the same any time, and so does ↓ as the first thing after opening. Pure parts in lib/leftOff.ts.
 *
 * Saving: only after the reader moved in the document (wheel, touch, keys, a click, a jump), so opening a file and
 * closing it again keeps the old spot; leaving within the first screen clears it.
 */
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import type { InkStroke, Item, LeftOff as Spot } from '../types';
import { useStore, useUi } from '../store';
import { READ_LINE, SOLID, ago, arrowJumps, blockAt, busyRows, findBlock, freeSpot, leftOffShown, nearTop, snippet, withLeftOff, within } from '../lib/leftOff';
import { Icon } from './Icon';

/** px between the bubble in the margin and the text (keep in step with .lo-mark.side in features.css) */
const SIDE_GAP = 14;

type Mode = { kind: 'text'; root: HTMLElement | null; skip?: string } | { kind: 'pages'; sel: string };

/* ---------------------------------------------------------------- the views on screen, for ⌘K */
interface View {
  pane: () => HTMLElement | null;
  jump: () => boolean;
  has: () => boolean;
  used: number;
}
const views = new Set<View>();
const visible = (v: View) => {
  const p = v.pane();
  return !!p && p.isConnected && p.getClientRects().length > 0;
};
/** the view in front: the one holding the focus, else the one used last */
function front(): View | null {
  const list = [...views].filter(visible);
  const act = document.activeElement;
  return list.find((v) => act && v.pane()?.contains(act)) ?? list.sort((a, b) => b.used - a.used)[0] ?? null;
}
export const canJumpToLeftOff = () => !!front()?.has();
export const jumpToLeftOff = () => !!front()?.jump();

/** ↓ belongs to something else: a text field, a list or menu that has the focus, an open window or menu */
const arrowTaken = () =>
  !!document.activeElement?.closest('input, textarea, select, video, audio, iframe, [contenteditable="true"], [role="menu"], [role="listbox"], [role="slider"], [role="radiogroup"], [role="tablist"]') ||
  !!document.querySelector('[role="dialog"][aria-modal="true"], [role="menu"]');

/* ---------------------------------------------------------------- DOM helpers */
const topIn = (el: Element, pane: HTMLElement) => el.getBoundingClientRect().top - pane.getBoundingClientRect().top + pane.scrollTop;
const boxOf = (el: Element, pane: HTMLElement) => ({ top: topIn(el, pane), height: el.getBoundingClientRect().height });

function blocksOf(mode: Mode, pane: HTMLElement): HTMLElement[] {
  if (mode.kind === 'pages') return Array.from(pane.querySelectorAll<HTMLElement>(mode.sel));
  if (!mode.root) return [];
  const skip = mode.skip;
  return Array.from(mode.root.children).filter(
    (c): c is HTMLElement =>
      c instanceof HTMLElement &&
      !(skip && c.matches(skip)) &&
      !c.matches('[data-find-skip], [aria-hidden="true"]') &&
      c.getClientRects().length > 0 &&
      (!!snippet(c.textContent ?? '') || /^(IMG|PRE|TABLE|HR|FIGURE)$/.test(c.tagName) || !!c.querySelector('img, canvas, svg')),
  );
}

/** the spot under the reading line now; null = near the top (nothing worth marking) */
function capture(mode: Mode, pane: HTMLElement): Spot | null {
  if (nearTop(pane.scrollTop, pane.clientHeight)) return null;
  const y = pane.scrollTop + pane.clientHeight * READ_LINE;
  const els = blocksOf(mode, pane);
  const boxes = els.map((e) => boxOf(e, pane));
  const i = blockAt(boxes, y);
  const frac = pane.scrollHeight > 0 ? y / pane.scrollHeight : 0;
  if (i < 0) return { at: Date.now(), f: 0, frac };
  const f = within(boxes[i], y);
  return mode.kind === 'pages' ? { at: Date.now(), page: i + 1, f, frac } : { at: Date.now(), block: i, text: snippet(els[i].textContent ?? ''), f, frac };
}

/* ---------------------------------------------------------------- where the line fits: never on words or pictures */
interface Place {
  y: number;
  /** the element it sits on, for the line's width */
  el: HTMLElement | null;
  /** height of the free strip it is in, for the bubble */
  gap: number;
}
/** the line goes before or after these as a whole */
const WHOLE = 'table, img, figure, picture, video, audio, iframe, canvas, svg, hr, .gallery, .vid-block, .emb-block, .math-block, .math-atom, mermaid-diagram, .linegen, .katex';
const HEADING = /^H[1-6]$/;

/** rows taken by words and pictures in `els`, as px from `from` in the pane's scroll content; only near `at` */
function textRows(els: Element[], pane: HTMLElement, from: number, to: number, at: number): Float64Array {
  const rows = new Float64Array(Math.max(1, Math.ceil(to - from)));
  const off = pane.scrollTop - pane.getBoundingClientRect().top - from;
  const far = pane.clientHeight * 1.5;
  const take = (top: number, bottom: number) => rows.fill(SOLID, Math.max(0, Math.floor(top + off)), Math.max(0, Math.ceil(bottom + off)));
  const range = document.createRange();
  const walk = (el: Element) => {
    if (el.matches('[data-find-skip], [aria-hidden="true"]') && !el.matches(WHOLE)) return;
    const r = el.getBoundingClientRect();
    // a code block is a box too, unless the line goes between two lines of a long one
    const boxed = el.tagName === 'PRE' && !(at > r.top + off + from + 1 && at < r.bottom + off + from - 1);
    if (boxed || el.matches(WHOLE)) return void (r.height && take(r.top, r.bottom));
    // display: contents and the like have no box of their own but still words inside
    if (r.height && (r.bottom + off + from < at - far || r.top + off + from > at + far)) return void take(r.top, r.bottom);
    for (const n of Array.from(el.childNodes)) {
      if (n instanceof Element) walk(n);
      else if (n.nodeType === Node.TEXT_NODE && n.nodeValue?.trim()) {
        range.selectNodeContents(n);
        // the letters are a little lower than the box around them, which can touch the next line's
        for (const q of Array.from(range.getClientRects())) if (q.width) take(q.top + q.height * 0.1, q.bottom - q.height * 0.08);
      }
    }
  };
  els.forEach(walk);
  return rows;
}

function placeInText(els: HTMLElement[], i: number, pane: HTMLElement, f: number): Place {
  const b = boxOf(els[i], pane);
  const want = b.top + f * b.height;
  // the list item, quoted paragraph … it is in
  let el = els[i];
  for (;;) {
    if (el.matches(WHOLE)) break;
    const inner = Array.from(el.children).find((c): c is HTMLElement => {
      if (!(c instanceof HTMLElement) || !/^(UL|OL|LI|P|DIV|BLOCKQUOTE|DETAILS|SECTION|FIGURE|TABLE|PRE)$/.test(c.tagName)) return false;
      const k = boxOf(c, pane);
      return k.height > 0 && want >= k.top && want <= k.top + k.height;
    });
    if (!inner) break;
    el = inner;
  }
  const u = boxOf(el, pane);
  const whole = el.matches(WHOLE) || (!snippet(el.textContent ?? '') && !!el.querySelector(WHOLE));
  let at = whole ? (want < u.top + u.height / 2 ? u.top : u.top + u.height) : u.height < pane.clientHeight / 2 ? u.top : want;
  // a paragraph right under its heading: the line goes above the heading
  let k = i;
  if (at <= b.top + 1) while (k > 0 && HEADING.test(els[k - 1].tagName) && boxOf(els[k - 1], pane).height < pane.clientHeight / 4) at = boxOf(els[--k], pane).top;
  const all = Array.from(els[i].parentElement?.children ?? []).filter((c): c is HTMLElement => c instanceof HTMLElement && c.getClientRects().length > 0);
  const near = all.slice(Math.max(0, all.indexOf(els[k]) - 2), all.indexOf(els[i]) + 3);
  const first = boxOf(near[0], pane), last = boxOf(near[near.length - 1], pane);
  const from = Math.max(0, first.top - 14), to = last.top + last.height + 14;
  const rows = textRows([...near, ...Array.from(pane.querySelectorAll('.nf'))], pane, from, to, at);
  // never between a heading and what it is about
  near.forEach((h, n) => {
    if (!HEADING.test(h.tagName) || !near[n + 1]) return;
    const q = boxOf(h, pane);
    rows.fill(SOLID, Math.max(0, Math.floor(q.top + q.height / 2 - from)), Math.max(0, Math.ceil(boxOf(near[n + 1], pane).top - from) + 2));
  });
  const spot = freeSpot(rows, at - from);
  return { y: spot ? from + spot.y : at, el: els[i], gap: spot?.gap ?? 0 };
}

/** what a drawn page has on its rows, kept until it is drawn again */
const drawnRows = new WeakMap<HTMLCanvasElement, { key: string; rows: Uint8Array }>();
function canvasRows(c: HTMLCanvasElement, h: number, fresh: boolean): Uint8Array | null {
  const key = `${c.width}x${c.height}x${h}`;
  const had = drawnRows.get(c);
  if (had && had.key === key && !fresh) return had.rows;
  if (!c.width || !c.height) return null;
  try {
    // a copy at the size on screen; reading the page's own canvas would make it slow
    const w = Math.max(1, Math.min(c.width, Math.round((h * c.width) / c.height)));
    const t = document.createElement('canvas');
    (t.width = w), (t.height = h);
    const g = t.getContext('2d', { willReadFrequently: true })!;
    g.fillStyle = '#fff';
    g.fillRect(0, 0, w, h);
    g.drawImage(c, 0, 0, w, h);
    const rows = busyRows(g.getImageData(0, 0, w, h).data, w, h);
    t.width = t.height = 0;
    drawnRows.set(c, { key, rows });
    return rows;
  } catch {
    return null;
  }
}

function placeOnPage(page: HTMLElement, pane: HTMLElement, f: number, ink: InkStroke[], fresh: boolean): Place {
  const b = boxOf(page, pane);
  const raw = b.top + f * b.height;
  const sheet = page.querySelector<HTMLElement>('.nb-sheet') ?? page;
  const s = boxOf(sheet, pane);
  const h = Math.round(s.height);
  if (h < 1) return { y: raw, el: page, gap: 0 };
  const at = Math.min(h, Math.max(0, raw - s.top));
  const rows = new Float64Array(h);
  const paper = Array.from(sheet.querySelectorAll<HTMLCanvasElement>('canvas')).find((c) => c.parentElement === sheet || c.matches('.nb-bg'));
  const drawn = paper && canvasRows(paper, h, fresh);
  if (drawn) for (let r = 0; r < h; r++) if (drawn[r]) rows[r] = SOLID;
  // handwriting: where the pen went; a filled shape is taken as a whole
  for (const k of ink) {
    const pad = Math.max(1, (k.width * sheet.clientWidth) / 2);
    const ys = k.pts.map((p) => p[1] * h);
    if (k.fill) rows.fill(SOLID, Math.max(0, Math.floor(Math.min(...ys))), Math.max(0, Math.ceil(Math.max(...ys))));
    ys.forEach((y, n) => {
      const y0 = n ? Math.min(y, ys[n - 1]) : y, y1 = n ? Math.max(y, ys[n - 1]) : y;
      for (let r = Math.max(0, Math.floor(y0 - pad)); r < Math.min(h, y1 + pad); r++) rows[r] += 1;
    });
  }
  for (const o of Array.from(sheet.querySelectorAll('.nb-obj'))) {
    const q = boxOf(o, pane);
    rows.fill(SOLID, Math.max(0, Math.floor(q.top - s.top)), Math.max(0, Math.ceil(q.top + q.height - s.top)));
  }
  const spot = freeSpot(rows, at, ink.length ? { reach: h * 0.15 } : {});
  if (spot) return { y: s.top + spot.y, el: page, gap: spot.gap };
  // one picture from top to bottom: before or after the page
  return { y: at < h / 2 ? s.top - 4 : s.top + h + 4, el: page, gap: 0 };
}

/** where a spot is now: y in the pane's scroll content, beside the words and pictures there, never on them */
function locate(mode: Mode, pane: HTMLElement, lo: Spot, item: Item, fresh = false): Place {
  const els = blocksOf(mode, pane);
  const i = mode.kind === 'pages' ? (lo.page ? Math.min(lo.page, els.length) - 1 : -1) : findBlock(els.map((e) => e.textContent ?? ''), lo);
  if (i < 0 || !els[i]) return { y: lo.frac * pane.scrollHeight, el: null, gap: 0 };
  if (mode.kind === 'text') return placeInText(els, i, pane, lo.f);
  return placeOnPage(els[i], pane, lo.f, item.sheets?.[i]?.ink ?? item.ink?.[i + 1] ?? [], fresh);
}

/* ---------------------------------------------------------------- the marker */
/** `landed`: opened at a passage (a card's source, a link), so ↓ stays an ordinary arrow there */
export function LeftOff({ item, pane, mode, active = true, landed = false }: { item: Item; pane: HTMLElement | null; mode: Mode; active?: boolean; landed?: boolean }) {
  const { update } = useStore();
  const { ui } = useUi();
  const show = leftOffShown(ui);
  const lo = item.leftOff;
  const [pos, setPos] = useState<{ y: number; left: number; width: number; gap: number } | null>(null);
  const [hidden, setHidden] = useState(false);
  const [seen, setSeen] = useState(false);
  const [away, setAway] = useState<'up' | 'down' | null>(null);
  const [flash, setFlash] = useState(0);
  const [, tick] = useState(0);
  // the bubble goes in the margin left of the text when it fits there, else it sits in a gap it cuts into the line
  const bubble = useRef<HTMLSpanElement>(null);
  const [bw, setBw] = useState(0);
  useLayoutEffect(() => {
    const w = bubble.current?.offsetWidth ?? 0;
    // (its full size: not while it is made small to fit between two lines)
    if (w && !bubble.current?.closest('.slim, .dot') && Math.abs(w - bw) > 0.5) setBw(w);
  });

  // latest values for listeners
  const st = useRef({ item, mode, pane, lo, pos, update });
  st.current = { item, mode, pane, lo, pos, update };
  const moved = useRef(false);
  const cap = useRef<Spot | null | undefined>(undefined);

  /* ---- place the line where the saved spot is now (the text can reflow, pages render, edits move blocks) */
  const place = (fresh = false) => {
    const { pane: p, lo: l, mode: m, item: it } = st.current;
    if (!p || !l) return setPos(null);
    // a tab in the background (display: none) has no layout: keep the last place until it shows again
    if (!p.getClientRects().length) return;
    const { y, el, gap } = locate(m, p, l, it, fresh);
    const pr = p.getBoundingClientRect();
    const host = (m.kind === 'text' ? m.root : el) ?? p;
    const r = host.getBoundingClientRect();
    const left = host === p ? 16 : r.left - pr.left + p.scrollLeft;
    const width = host === p ? p.clientWidth - 32 : r.width;
    setPos((o) => (o && Math.abs(o.y - y) < 0.5 && Math.abs(o.left - left) < 0.5 && Math.abs(o.width - width) < 0.5 && o.gap === gap ? o : { y, left, width, gap }));
  };
  useLayoutEffect(() => {
    place();
    setHidden(false);
    setSeen(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pane, active, lo?.at, lo?.page, lo?.block, lo?.text, lo?.f, mode.kind === 'text' ? mode.root : null]);

  useEffect(() => {
    if (!pane || !lo) return;
    let raf = 0;
    let fresh = false;
    const later = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => (place(fresh), (fresh = false)));
    };
    const ro = new ResizeObserver(later);
    ro.observe(pane);
    if (mode.kind === 'text' && mode.root) ro.observe(mode.root);
    else Array.from(pane.children).forEach((c) => ro.observe(c));
    // a PDF page says when it has been drawn: only then is it known where its words are
    const mo = new MutationObserver((l) => (l.some((m) => m.type === 'attributes') && (fresh = true), later()));
    if (mode.kind === 'text' && mode.root) mo.observe(mode.root, { childList: true, subtree: true, characterData: true });
    else {
      mo.observe(pane, { childList: true, subtree: false });
      Array.from(pane.children).forEach((c) => mo.observe(c, { subtree: true, attributeFilter: ['data-drawn'] }));
    }
    return () => {
      ro.disconnect();
      mo.disconnect();
      cancelAnimationFrame(raf);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pane, !!lo, mode.kind === 'text' ? mode.root : null]);

  /* ---- is the line on screen? (the pill shows until it has been) */
  // the first moments after opening don't count as seeing it (the page is still laying out, the PDF still restoring)
  const settled = useRef(false);
  useEffect(() => {
    settled.current = false;
    const t = window.setTimeout(() => {
      settled.current = true;
      look();
    }, 700);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pane, lo?.at]);
  const look = () => {
    const { pane: p, pos: q } = st.current;
    if (!p || !q || !p.getClientRects().length) return setAway(null);
    const top = p.scrollTop, bottom = top + p.clientHeight;
    if (q.y >= top + 8 && q.y <= bottom - 8) {
      if (settled.current) setSeen(true);
      setAway(null);
    } else setAway(q.y < top ? 'up' : 'down');
  };
  useEffect(look, [pos, pane, active]);

  /* ---- remember the reading spot as the reader moves, save it on leaving */
  useEffect(() => {
    if (!pane) return;
    const view: View = { pane: () => st.current.pane, jump: () => jump(), has: () => !!st.current.lo && !!st.current.pos, used: 0 };
    views.add(view);
    let raf = 0;
    const intent = () => {
      moved.current = true;
      view.used = Date.now();
    };
    const onScroll = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        look();
        const { pane: p, mode: m } = st.current;
        if (moved.current && p && p.getClientRects().length) cap.current = capture(m, p);
      });
    };
    const opts = { passive: true } as const;
    pane.addEventListener('scroll', onScroll, opts);
    for (const ev of ['wheel', 'touchmove', 'keydown', 'pointerdown'] as const) pane.addEventListener(ev, intent, opts);
    view.used = Date.now();
    return () => {
      views.delete(view);
      cancelAnimationFrame(raf);
      pane.removeEventListener('scroll', onScroll);
      for (const ev of ['wheel', 'touchmove', 'keydown', 'pointerdown'] as const) pane.removeEventListener(ev, intent);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pane]);

  const save = () => {
    if (!moved.current || cap.current === undefined) return;
    const { item: it, update: up } = st.current;
    const next = cap.current ?? undefined;
    moved.current = false;
    cap.current = undefined;
    if (!next && !it.leftOff) return;
    up((d) => ({ ...d, items: withLeftOff(d.items, it.id, next) }));
  };
  // leaving: the tab goes to the background, the document closes, or the app / window is hidden
  useEffect(() => {
    if (!active) return;
    const hide = () => document.visibilityState === 'hidden' && save();
    document.addEventListener('visibilitychange', hide);
    // quitting: capture phase, so the spot is in the data before the store's own beforeunload flush sends it
    window.addEventListener('beforeunload', save, true);
    window.addEventListener('pagehide', save);
    return () => {
      document.removeEventListener('visibilitychange', hide);
      window.removeEventListener('beforeunload', save, true);
      window.removeEventListener('pagehide', save);
      save();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, item.id]);

  // "2 h ago" stays current
  useEffect(() => {
    const t = window.setInterval(() => tick((n) => n + 1), 60_000);
    return () => window.clearInterval(t);
  }, []);

  /* ---- ↓ as the first thing after opening jumps to the line, from then on it scrolls as usual */
  const canArrow = useRef(false);
  canArrow.current = show && !hidden && !landed;
  useEffect(() => {
    if (!pane || !active) return;
    const since = performance.now();
    let armed = true, clicked = false, held = false;
    const off = () => void (armed = false);
    const down = () => void (clicked = true);
    // a click alone is fine; a scroll after it (scrollbar, outline, a link) means the reader has gone somewhere
    const scrolled = () => clicked && off();
    const up = () => void (held = false);
    const key = (e: KeyboardEvent) => {
      // still the press that jumped: keep it from scrolling on past the line
      if (held && e.key === 'ArrowDown' && e.repeat) return e.preventDefault();
      // the ↵ that opened the document is still on its way up
      if (e.timeStamp < since) return;
      if (!armed || /^(Meta|Control|Alt|Shift)$/.test(e.key) || e.metaKey || e.ctrlKey) return;
      if (front()?.pane() !== pane) return;
      const q = st.current.pos;
      // still loading: not the first press yet
      if (st.current.lo && !q) return;
      armed = false;
      if (!q || !canArrow.current) return;
      if (!arrowJumps(e, { busy: arrowTaken(), y: q.y, scrollTop: pane.scrollTop, clientHeight: pane.clientHeight, scrollHeight: pane.scrollHeight })) return;
      e.preventDefault();
      held = true;
      jump();
      // the next ↓ scrolls this pane, wherever the focus was after opening
      if (!pane.hasAttribute('tabindex')) pane.tabIndex = -1;
      pane.style.outline = 'none';
      pane.focus({ preventScroll: true });
    };
    const opts = { passive: true } as const;
    window.addEventListener('keydown', key);
    window.addEventListener('keyup', up);
    window.addEventListener('pointerdown', down, true);
    pane.addEventListener('scroll', scrolled, opts);
    pane.addEventListener('wheel', off, opts);
    pane.addEventListener('touchmove', off, opts);
    return () => {
      window.removeEventListener('keydown', key);
      window.removeEventListener('keyup', up);
      window.removeEventListener('pointerdown', down, true);
      pane.removeEventListener('scroll', scrolled);
      pane.removeEventListener('wheel', off);
      pane.removeEventListener('touchmove', off);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pane, active, item.id]);

  /* ---- jump: the line to the reading line, then it pulses */
  function jump() {
    const { pane: p } = st.current;
    place();
    const q = st.current.pos;
    if (!p || !st.current.lo) return false;
    const y = q?.y ?? locate(st.current.mode, p, st.current.lo, st.current.item).y;
    setHidden(false);
    moved.current = true;
    p.scrollTo({ top: Math.max(0, y - p.clientHeight * READ_LINE), behavior: 'smooth' });
    setFlash((n) => n + 1);
    return true;
  }

  if (!show || !lo || !pos || !pane || hidden) return null;
  const when = ago(lo.at);
  const side = bw > 0 && pos.left >= bw + SIDE_GAP + 8;
  // between two lines of text the bubble has to be smaller, or just a dot at the edge that opens when pointed at / tapped
  const fit = side || !bw || pos.gap >= 26 ? '' : pos.gap >= 20 ? 'slim' : 'dot';
  const style = { top: pos.y, left: pos.left, width: pos.width, '--lo-bw': `${bw}px`, '--lo-dx': `${-Math.min(22, Math.max(0, pos.left - 2))}px` } as CSSProperties;
  return (
    <>
      {createPortal(
        // key: a jump remounts it, so the glimmer runs again
        <div key={flash} className={`lo-mark ${side ? 'side' : 'cut'} ${fit}`} style={style} data-find-skip>
          <span className="lo-line" aria-hidden="true">
            <span className="lo-shine" />
          </span>
          <span className="lo-bubble" role="note" ref={bubble} tabIndex={fit === 'dot' ? 0 : undefined} title={fit === 'dot' ? `You left off here · ${when}` : undefined}>
            <Icon name="clock" size={12} />
            <b>You left off here</b>
            <span className="lo-when">{when}</span>
            <button className="lo-x" title="Hide until next time" aria-label="Hide the left-off marker" onClick={() => setHidden(true)}>
              <Icon name="x" size={11} />
            </button>
          </span>
        </div>,
        pane,
      )}
      {active && away && !seen && <JumpPill pane={pane} dir={away} when={when} onJump={jump} onClose={() => setSeen(true)} />}
    </>
  );
}

/** the pill at the pane's top / bottom edge while the line is out of sight */
function JumpPill({ pane, dir, when, onJump, onClose }: { pane: HTMLElement; dir: 'up' | 'down'; when: string; onJump: () => void; onClose: () => void }) {
  const [box, setBox] = useState<DOMRect | null>(null);
  useLayoutEffect(() => {
    let raf = 0;
    const measure = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => setBox(pane.getClientRects().length ? pane.getBoundingClientRect() : null));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(pane);
    window.addEventListener('resize', measure);
    // the pane can move without changing size (sidebar sliding open)
    const t = window.setInterval(measure, 500);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', measure);
      window.clearInterval(t);
      cancelAnimationFrame(raf);
    };
  }, [pane]);
  if (!box || box.height < 120) return null;
  const style = { left: box.left + box.width / 2, ...(dir === 'up' ? { top: box.top + 12 } : { top: box.bottom - 50 }) };
  return createPortal(
    <div className={`lo-pill ${dir}`} style={style}>
      <button className="lo-go" onClick={onJump} title="Jump to where you left off (↓ right after opening)">
        <span aria-hidden="true">{dir === 'up' ? '↑' : '↓'}</span> Where you left off <span className="lo-when">{when}</span>
      </button>
      <button className="lo-x" aria-label="Dismiss" title="Dismiss" onClick={onClose}>
        <Icon name="x" size={11} />
      </button>
    </div>,
    document.body,
  );
}
