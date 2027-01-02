/*
 * Comments on a spot of a handwritten notebook or a picture (lib/pins.ts): numbered pins on the page and the same
 * comment column as beside notes and PDFs (components/Comments.tsx).
 *
 *   usePins   one per view: the comment tool, the unsaved pin, the column beside the pages and the room it takes.
 *   PinLayer  inside every element with `data-pin-surface` (a notebook page's id, '' for a picture): its pins and,
 *             while the tool is on, the sheet that takes the click (so it never reaches the ink).
 *
 * A new pin is only kept once its comment has text: Escape, an empty field or leaving it empty drops it.
 */
import { onScreen } from '../lib/onScreen';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type PointerEvent as RPointerEvent } from 'react';
import type { Item, NoteComment } from '../types';
import { useStore, useUi } from '../store';
import { uid } from '../lib/ids';
import { addComment, patchComment, RESOLVED_KEY, shown, SHOW_KEY, SIDE_KEY } from '../lib/comments';
import { clamp01, newPin, pinLabel, pinNumbers } from '../lib/pins';
import { inFocusedWindow } from '../lib/windowUi';
import { CommentColumn, COMMENT_KEY, isCommentKey, MINI_ROOM, roomFor, useJump } from './Comments';
import { toast } from './Toast';
import '../styles/pins.css';

/** ⌘K "Add a comment on a spot": the view in the window used last starts the comment tool */
export const SPOT_EVENT = 'mystudy:comment-spot';
export const startSpotComment = () => window.setTimeout(() => window.dispatchEvent(new CustomEvent(SPOT_EVENT)), 40);

export interface Pins {
  /** the comment tool is on: the next click places a pin */
  placing: boolean;
  stop: () => void;
  /** px the column takes on the right of the scroller */
  space: number;
  /** the comment history is open */
  side: boolean;
  /** the tool's button for the top bar */
  button: ReactNode;
  column: ReactNode;
  /** for PinLayer */
  list: NoteComment[];
  numbers: Record<string, number>;
  active: string | null;
  pulse: string | null;
  drag: { id: string; sheet: string; x: number; y: number } | null;
  place: (sheet: string, x: number, y: number) => void;
  grab: (e: RPointerEvent, c: NoteComment) => void;
  pick: (id: string) => void;
}

const surfaceOf = (host: HTMLElement, sheet: string) => host.querySelector<HTMLElement>(`[data-pin-surface="${CSS.escape(sheet)}"]`);

export function usePins(item: Item, host: HTMLElement | null): Pins {
  const { update } = useStore();
  const { ui, setUi } = useUi();
  const on = shown(ui);
  const showResolved = ui[RESOLVED_KEY] === '1';
  const [placing, setPlacing] = useState(false);
  const [draft, setDraft] = useState<NoteComment | null>(null);
  const [active, setActive] = useState<string | null>(null);
  const [flash, setFlash] = useState<string | null>(null);
  const [drag, setDrag] = useState<Pins['drag']>(null);
  const [hostW, setHostW] = useState(0);
  const [tick, setTick] = useState(0);
  const [want, setWant] = useState<Record<string, number | null>>({});
  const [shift, setShift] = useState(0);
  /** zoomed: the page reaches under the column, which then lies over it as small icons until one is in hand */
  const [covers, setCovers] = useState(false);
  const flashTimer = useRef(0);
  const typed = useRef('');
  const draftRef = useRef(draft);
  draftRef.current = draft;

  const stop = useCallback(() => setPlacing(false), []);
  const start = useCallback(() => {
    setPlacing(true);
    setUi(SHOW_KEY, '1');
  }, [setUi]);

  /* ---------------------------------------------------------------- the unsaved pin */
  const save = useCallback(
    (c: NoteComment, text: string) => {
      typed.current = '';
      draftRef.current = null;
      setDraft(null);
      update((d) => addComment(d, item.id, { ...c, text }));
    },
    [item.id, update],
  );
  const discard = () => {
    typed.current = '';
    draftRef.current = null;
    setDraft(null);
    setActive(null);
  };
  // closed, switched off or showing another document with a comment half written: it is kept
  const keep = () => {
    const c = draftRef.current;
    if (c && typed.current.trim()) save(c, typed.current.trim());
    else (draftRef.current = null, setDraft(null));
  };
  const keepRef = useRef(keep);
  keepRef.current = keep;
  // the cleanup is the one of the document being left, so it saves there
  useLayoutEffect(() => () => keep(), [item.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!on) (setPlacing(false), keepRef.current());
  }, [on]);

  /* ---------------------------------------------------------------- what shows */
  const comments = useMemo(() => [...(item.comments ?? []), ...(draft ? [draft] : [])].filter((c) => c.pin), [item.comments, draft]);
  const numbers = useMemo(() => pinNumbers(comments), [comments]);
  const sheets = item.sheets;
  const list = useMemo(
    () => comments.filter((c) => showResolved || !c.resolved).map((c) => ({ ...c, quote: pinLabel({ kind: item.kind, sheets }, c) })),
    [comments, showResolved, item.kind, sheets],
  );
  const room = roomFor(hostW);
  // narrow (iPhone): no room beside the page, so only the comment in hand lies over its edge; slim: small icons
  const over = !room;
  const tight = room > 0 && room < 240;
  const opened = draft?.id ?? (active && list.some((c) => c.id === active) ? active : null);
  const visible = on && list.length > 0 && (!over || !!opened);
  const mini = (tight || covers) && !opened;
  const space = !visible || over ? 0 : tight ? MINI_ROOM : room;
  const width = over ? Math.max(200, Math.min(260, hostW - 32)) : (tight ? 260 : room) - 36;

  useEffect(() => {
    if (!host) return;
    const ro = new ResizeObserver(() => (setHostW(host.clientWidth), setTick((t) => t + 1)));
    ro.observe(host);
    // the pages (or the picture) get their size a moment after the column took its room
    if (host.firstElementChild) ro.observe(host.firstElementChild);
    // scrolled sideways (zoomed in): the column stays in view
    let left = host.scrollLeft;
    const scrolled = () => host.scrollLeft !== left && ((left = host.scrollLeft), setTick((t) => t + 1));
    host.addEventListener('scroll', scrolled, { passive: true });
    return () => (ro.disconnect(), host.removeEventListener('scroll', scrolled));
  }, [host]);
  useLayoutEffect(() => {
    if (!host) return;
    host.style.setProperty('--cm-room', `${space}px`);
    host.style.setProperty('--cm-shift', `${shift}px`);
  }, [host, space, shift]);
  // where each comment's pin is down the scroller, and how far the column moves to sit beside the page
  useLayoutEffect(() => {
    if (!host || !visible) return;
    const hb = host.getBoundingClientRect();
    const next: Record<string, number | null> = {};
    for (const c of list) {
      const r = surfaceOf(host, c.sheet ?? '')?.getBoundingClientRect();
      // over the page (narrow, zoomed in): below the pin, so it doesn't hide it
      next[c.id] = r ? Math.max(0, r.top - hb.top + host.scrollTop + c.pin!.y * r.height + (over || covers ? 18 : -18)) : null;
    }
    setWant((w) => (Object.keys(next).length === Object.keys(w).length && Object.entries(next).every(([k, v]) => w[k] === v) ? w : next));
    let right = 0;
    host.querySelectorAll<HTMLElement>('[data-pin-surface]').forEach((el) => (right = Math.max(right, el.getBoundingClientRect().right - hb.left + host.scrollLeft)));
    // beside the page; never outside the view
    const inView = -Math.round(host.scrollLeft);
    const beside = over || tight || !right ? inView : Math.round(host.clientWidth - 16 - width - (right + 28));
    setCovers(beside < inView - 12);
    setShift(Math.max(beside, inView));
  }, [host, visible, list, tick, sheets, space, width, over, tight, covers]);

  /* ---------------------------------------------------------------- show a spot */
  const blink = useCallback((id: string) => {
    window.clearTimeout(flashTimer.current);
    setFlash(null);
    requestAnimationFrame(() => setFlash(id));
    flashTimer.current = window.setTimeout(() => setFlash(null), 1500);
  }, []);
  useEffect(() => () => window.clearTimeout(flashTimer.current), []);
  const show = (c: NoteComment) => {
    if (!host) return;
    const el = surfaceOf(host, c.sheet ?? '');
    if (!el) return toast('The page this comment was on was deleted');
    const y = el.getBoundingClientRect().top - host.getBoundingClientRect().top + host.scrollTop + c.pin!.y * el.getBoundingClientRect().height;
    if (y < host.scrollTop + 30 || y > host.scrollTop + host.clientHeight - 60) host.scrollTo({ top: Math.max(0, y - host.clientHeight / 3), behavior: 'smooth' });
    blink(c.id);
  };
  useJump(item.id, host, (id) => {
    const c = item.comments?.find((x) => x.id === id) ?? item.deletedComments?.find((x) => x.id === id);
    if (!c?.pin) return;
    show(c);
    if (list.some((x) => x.id === id)) setActive(id);
  });

  /* ---------------------------------------------------------------- place, drag, keys */
  const place = (sheet: string, x: number, y: number) => {
    const c = draftRef.current;
    if (c && typed.current.trim()) save(c, typed.current.trim());
    typed.current = '';
    const next = newPin(item, uid('cm'), { x, y }, sheet || undefined);
    setDraft(next);
    setActive(next.id);
    setPlacing(false);
  };
  const grab = (e: RPointerEvent, c: NoteComment) => {
    if (e.button !== 0 || !host) return;
    e.preventDefault();
    e.stopPropagation();
    const sx = e.clientX, sy = e.clientY, id = e.pointerId;
    let to: { id: string; sheet: string; x: number; y: number } | null = null;
    /** the page under the pointer (between two pages: the nearest) */
    const at = (ev: PointerEvent) => {
      let best: { sheet: string; x: number; y: number; d: number } | null = null;
      for (const el of host.querySelectorAll<HTMLElement>('[data-pin-surface]')) {
        const r = el.getBoundingClientRect();
        const d = Math.max(0, r.top - ev.clientY, ev.clientY - r.bottom);
        if (!best || d < best.d) best = { sheet: el.dataset.pinSurface ?? '', x: clamp01((ev.clientX - r.left) / r.width), y: clamp01((ev.clientY - r.top) / r.height), d };
      }
      return best;
    };
    const move = (ev: PointerEvent) => {
      if (ev.pointerId !== id || (!to && Math.hypot(ev.clientX - sx, ev.clientY - sy) < 5)) return;
      const p = at(ev);
      if (p) setDrag((to = { id: c.id, sheet: p.sheet, x: p.x, y: p.y }));
    };
    const up = (ev: PointerEvent) => {
      if (ev.pointerId !== id) return;
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      setDrag(null);
      if (!to) return ev.type === 'pointerup' ? pick(c.id) : undefined;
      const spot = { pin: { x: to.x, y: to.y }, ...(to.sheet ? { sheet: to.sheet } : {}) };
      const patch = { ...spot, quote: pinLabel(item, spot) };
      if (draftRef.current?.id === c.id) setDraft({ ...draftRef.current, ...patch });
      else update((d) => patchComment(d, item.id, c.id, patch));
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  };
  const pick = (id: string) => setActive(id);

  // a press anywhere on the page but a pin or a comment lets the active one go
  useEffect(() => {
    if (!host) return;
    const down = (e: PointerEvent) => !(e.target as Element).closest('[data-pin], .cm-col') && setActive(null);
    host.addEventListener('pointerdown', down, true);
    return () => host.removeEventListener('pointerdown', down, true);
  }, [host]);

  useEffect(() => {
    if (!host) return;
    const here = () => onScreen(host) && inFocusedWindow(host);
    const spot = () => here() && start();
    const key = (e: KeyboardEvent) => {
      if (isCommentKey(e) && here()) (e.preventDefault(), placing ? setPlacing(false) : start());
      else if (e.key === 'Escape' && placing && here()) setPlacing(false);
    };
    window.addEventListener(SPOT_EVENT, spot);
    window.addEventListener('keydown', key);
    return () => {
      window.removeEventListener(SPOT_EVENT, spot);
      window.removeEventListener('keydown', key);
    };
  }, [host, placing, start]);

  // done, deleted or hidden ones show their pin for a moment when asked for
  const extra = flash && !list.some((c) => c.id === flash && on && !c.resolved) ? (item.comments?.find((c) => c.id === flash) ?? item.deletedComments?.find((c) => c.id === flash)) : undefined;
  const pinList = [...(on ? list.filter((c) => !c.resolved) : []), ...(extra?.pin ? [extra] : [])];

  const button = (
    <button
      className={`tb-btn pin-tool ${placing ? 'on' : ''}`}
      onMouseDown={(e) => e.preventDefault()}
      onClick={() => (placing ? stop() : start())}
      title={placing ? 'Click a spot on the page (Esc cancels)' : `Comment on a spot  ${COMMENT_KEY}`}
      aria-label="Comment on a spot"
      aria-pressed={placing}
    >
      <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        <path d="M12 21s-6.5-5.8-6.5-11a6.5 6.5 0 0 1 13 0c0 5.2-6.5 11-6.5 11z M12 7.5v5 M9.5 10h5" />
      </svg>
    </button>
  );

  const column = visible && host && (
    <CommentColumn
      itemId={item.id}
      comments={list}
      want={want}
      active={opened}
      fresh={draft?.id ?? null}
      width={width}
      mini={mini}
      tapOpens
      numbers={numbers}
      draft={draft ? { id: draft.id, type: (t) => (typed.current = t), save: (t) => save(draft, t), discard } : undefined}
      onActive={setActive}
      onHover={() => undefined}
      onFresh={() => undefined}
      onPick={(id) => {
        const c = list.find((x) => x.id === id);
        if (c) show(c);
        setActive(id);
      }}
    />
  );

  return { placing, stop, space, side: ui[SIDE_KEY] === '1', button, column, list: pinList, numbers, active: opened, pulse: flash, drag, place, grab, pick };
}

/** a spot inside a surface, never cut off at its edges */
const at = (v: number) => `clamp(13px, ${(v * 100).toFixed(3)}%, calc(100% - 13px))`;

export function PinLayer({ pins, sheet }: { pins: Pins; sheet: string }) {
  const down = useRef<{ x: number; y: number; id: number } | null>(null);
  const here = pins.list.filter((c) => (pins.drag?.id === c.id ? pins.drag.sheet : (c.sheet ?? '')) === sheet);
  return (
    <>
      {pins.placing && (
        <div
          className="pin-place"
          data-ink-ignore
          onPointerDown={(e) => (down.current = e.button === 0 ? { x: e.clientX, y: e.clientY, id: e.pointerId } : null)}
          onPointerUp={(e) => {
            e.stopPropagation();
            const d = down.current;
            down.current = null;
            // a scroll or a drag is not a click
            if (!d || d.id !== e.pointerId || Math.hypot(e.clientX - d.x, e.clientY - d.y) > 8) return;
            const r = e.currentTarget.getBoundingClientRect();
            pins.place(sheet, (e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height);
          }}
        />
      )}
      {here.map((c) => {
        const p = pins.drag?.id === c.id ? pins.drag : c.pin!;
        return (
          <button
            key={c.id}
            data-pin={c.id}
            className={`pin-dot ${pins.active === c.id ? 'on' : ''} ${pins.pulse === c.id ? 'pulse' : ''} ${pins.drag?.id === c.id ? 'drag' : ''} ${c.resolved || c.deletedAt ? 'gone' : ''}`}
            style={{ left: at(p.x), top: at(p.y) }}
            title={c.text || 'New comment'}
            aria-label={`Comment ${pins.numbers[c.id] ?? ''}`}
            onPointerDown={(e) => pins.grab(e, c)}
            onClick={(e) => {
              e.stopPropagation();
              // the keyboard; mouse and finger are handled by grab
              if (e.detail === 0) pins.pick(c.id);
            }}
          >
            {pins.numbers[c.id]}
          </button>
        );
      })}
    </>
  );
}
