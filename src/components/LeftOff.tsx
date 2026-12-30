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
import type { Item, LeftOff as Spot } from '../types';
import { useStore, useUi } from '../store';
import { READ_LINE, ago, arrowJumps, blockAt, findBlock, leftOffShown, nearTop, snippet, withLeftOff, within } from '../lib/leftOff';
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

/** where a spot is now: y in the pane's scroll content + the element it sits on (for the line's width) */
function locate(mode: Mode, pane: HTMLElement, lo: Spot): { y: number; el: HTMLElement | null } {
  const els = blocksOf(mode, pane);
  let i = mode.kind === 'pages' ? (lo.page ? Math.min(lo.page, els.length) - 1 : -1) : findBlock(els.map((e) => e.textContent ?? ''), lo);
  if (i >= 0 && els[i]) {
    const b = boxOf(els[i], pane);
    // text: the line sits in the gap above the paragraph (like a "new messages" divider), so it never crosses words;
    // only a block taller than half the pane (a long code block, a page) gets it partway down
    if (mode.kind === 'text' && b.height < pane.clientHeight / 2) {
      // a paragraph right under its heading: the line goes above the heading
      if (i > 0 && /^H[1-6]$/.test(els[i - 1].tagName) && boxOf(els[i - 1], pane).height < pane.clientHeight / 4) i -= 1;
      const top = boxOf(els[i], pane).top;
      const prev = i > 0 ? boxOf(els[i - 1], pane) : null;
      const gap = prev ? top - (prev.top + prev.height) : 12;
      return { y: top - Math.max(4, Math.min(gap, 28)) / 2, el: els[i] };
    }
    return { y: b.top + lo.f * b.height, el: els[i] };
  }
  return { y: lo.frac * pane.scrollHeight, el: null };
}

/* ---------------------------------------------------------------- the marker */
/** `landed`: opened at a passage (a card's source, a link), so ↓ stays an ordinary arrow there */
export function LeftOff({ item, pane, mode, active = true, landed = false }: { item: Item; pane: HTMLElement | null; mode: Mode; active?: boolean; landed?: boolean }) {
  const { update } = useStore();
  const { ui } = useUi();
  const show = leftOffShown(ui);
  const lo = item.leftOff;
  const [pos, setPos] = useState<{ y: number; left: number; width: number } | null>(null);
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
    if (w && Math.abs(w - bw) > 0.5) setBw(w);
  });

  // latest values for listeners
  const st = useRef({ item, mode, pane, lo, pos, update });
  st.current = { item, mode, pane, lo, pos, update };
  const moved = useRef(false);
  const cap = useRef<Spot | null | undefined>(undefined);

  /* ---- place the line where the saved spot is now (the text can reflow, pages render, edits move blocks) */
  const place = () => {
    const { pane: p, lo: l, mode: m } = st.current;
    if (!p || !l) return setPos(null);
    // a tab in the background (display: none) has no layout: keep the last place until it shows again
    if (!p.getClientRects().length) return;
    const { y, el } = locate(m, p, l);
    const pr = p.getBoundingClientRect();
    const host = (m.kind === 'text' ? m.root : el) ?? p;
    const r = host.getBoundingClientRect();
    const left = host === p ? 16 : r.left - pr.left + p.scrollLeft;
    const width = host === p ? p.clientWidth - 32 : r.width;
    setPos((o) => (o && Math.abs(o.y - y) < 0.5 && Math.abs(o.left - left) < 0.5 && Math.abs(o.width - width) < 0.5 ? o : { y, left, width }));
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
    const later = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(place);
    };
    const ro = new ResizeObserver(later);
    ro.observe(pane);
    if (mode.kind === 'text' && mode.root) ro.observe(mode.root);
    else Array.from(pane.children).forEach((c) => ro.observe(c));
    const mo = new MutationObserver(later);
    if (mode.kind === 'text' && mode.root) mo.observe(mode.root, { childList: true, subtree: true, characterData: true });
    else mo.observe(pane, { childList: true, subtree: false });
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
    const y = q?.y ?? locate(st.current.mode, p, st.current.lo).y;
    setHidden(false);
    moved.current = true;
    p.scrollTo({ top: Math.max(0, y - p.clientHeight * READ_LINE), behavior: 'smooth' });
    setFlash((n) => n + 1);
    return true;
  }

  if (!show || !lo || !pos || !pane || hidden) return null;
  const when = ago(lo.at);
  const side = bw > 0 && pos.left >= bw + SIDE_GAP + 8;
  const style = { top: pos.y, left: pos.left, width: pos.width, '--lo-bw': `${bw}px` } as CSSProperties;
  return (
    <>
      {createPortal(
        // key: a jump remounts it, so the glimmer runs again
        <div key={flash} className={`lo-mark ${side ? 'side' : 'cut'}`} style={style} data-find-skip>
          <span className="lo-line" aria-hidden="true">
            <span className="lo-shine" />
          </span>
          <span className="lo-bubble" role="note" ref={bubble}>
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
