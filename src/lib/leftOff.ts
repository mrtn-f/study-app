/*
 * "Where you left off" (pure): the spot a document was read to when it was last closed or its tab was left. Saved as
 * `Item.leftOff` by components/LeftOff.tsx, drawn there as a highlighted line with a bubble, and jumped to with the
 * pill / ⌘K "Jump to where you left off". Notes and Library pages remember a text block (its words, so the Read view,
 * the Text editor and the Notes editor all find the same one), PDFs and notebooks a page; both plus how far down it.
 */
import type { Item, LeftOff } from '../types';

/** ui key: '0' hides the marker (it is still saved) */
export const LEFT_OFF_KEY = 'leftoff.show';
export const leftOffShown = (ui: Record<string, string>) => ui[LEFT_OFF_KEY] !== '0';

/** the reading line: this share of the pane's height from its top (PdfView's current page uses the same) */
export const READ_LINE = 1 / 3;

/** a block's words, as compared between views: whitespace folded, at most 80 characters */
export const snippet = (s: string) => s.replace(/[\s\u200b\u00a0]+/g, ' ').trim().slice(0, 80);

/** the box under the reading line `y` (or the first one below it; the last one past the end) */
export function blockAt(boxes: { top: number; height: number }[], y: number): number {
  if (!boxes.length) return -1;
  const i = boxes.findIndex((b) => b.top + b.height > y);
  return i < 0 ? boxes.length - 1 : i;
}

/** how far down a box the line is, 0–1 */
export const within = (b: { top: number; height: number }, y: number) => (b.height > 0 ? Math.min(1, Math.max(0, (y - b.top) / b.height)) : 0);

/**
 * The block a saved spot points to in a list of block texts: the same words nearest the saved position, else a block
 * starting with the same words (edited since), else the same position, else -1.
 */
export function findBlock(texts: string[], lo: Pick<LeftOff, 'block' | 'text'>): number {
  const at = lo.block ?? 0;
  const near = (hits: number[]) => (hits.length ? hits.reduce((a, b) => (Math.abs(b - at) < Math.abs(a - at) ? b : a)) : -1);
  const want = snippet(lo.text ?? '');
  if (want) {
    const norm = texts.map(snippet);
    const same = near(norm.flatMap((t, i) => (t === want ? [i] : [])));
    if (same >= 0) return same;
    const head = want.slice(0, 24);
    if (head.length >= 8) {
      const start = near(norm.flatMap((t, i) => (t.startsWith(head) ? [i] : [])));
      if (start >= 0) return start;
    }
  }
  return at < texts.length ? at : texts.length ? texts.length - 1 : -1;
}

/** the line keeps this far from what is above / below it when there is room (px) */
const CLEAR = 14;

/**
 * Where the line can go: `busy[r]` = how much is drawn in pixel row r (0 = nothing), `at` = the row it wants to be at.
 * The nearest free strip of at least `min` rows wins, a wider one (between paragraphs) over a slightly nearer narrow
 * one. `gap` = the strip's height, for the bubble. With `reach` (handwriting, whose lines run into each other) a strip
 * further away than that loses against the emptiest row nearby; rows of `SOLID` (pictures, text) are never crossed.
 */
export const SOLID = 1e6;
export function freeSpot(busy: ArrayLike<number>, at: number, { min = 3, reach = Infinity } = {}): { y: number; gap: number } | null {
  let best: { y: number; gap: number } | null = null;
  let cost = Infinity;
  for (let r = 0; r < busy.length; ) {
    if (busy[r] > 0) {
      r++;
      continue;
    }
    const from = r;
    while (r < busy.length && !(busy[r] > 0)) r++;
    const gap = r - from;
    if (gap < min) continue;
    const pad = Math.min(gap / 2, CLEAR);
    const y = Math.min(r - pad, Math.max(from + pad, at));
    const c = Math.abs(y - at) - Math.min(gap, 24) / 2;
    if (c < cost) (cost = c), (best = { y, gap });
  }
  if (best && Math.abs(best.y - at) <= reach) return best;
  let low = SOLID;
  let near: number | null = null;
  for (let r = Math.max(0, Math.floor(at - reach)); r < Math.min(busy.length, at + reach); r++)
    if (busy[r] < low || (busy[r] === low && near !== null && Math.abs(r - at) < Math.abs(near - at))) (low = busy[r]), (near = r);
  return near !== null && reach !== Infinity ? { y: near + 0.5, gap: 1 } : best;
}

/**
 * Which rows of a drawn page (RGBA pixels) have something on them: a row in one colour is free. A page with a coloured
 * band down its side has no such row; there a row that looks like the one above it is free.
 */
export function busyRows(px: ArrayLike<number>, w: number, h: number, min = 3, tol = 36): Uint8Array {
  const out = new Uint8Array(h);
  const differs = (a: number, b: number) => Math.abs(px[a] - px[b]) > tol || Math.abs(px[a + 1] - px[b + 1]) > tol || Math.abs(px[a + 2] - px[b + 2]) > tol;
  const mark = (like: (r: number, x: number) => number) => {
    let run = 0, free = false;
    for (let r = 0; r < h; r++) {
      out[r] = 0;
      for (let x = 0; x < w; x++)
        if (differs((r * w + x) * 4, like(r, x) * 4)) {
          out[r] = 1;
          break;
        }
      run = out[r] ? 0 : run + 1;
      if (run >= min) free = true;
    }
    return free;
  };
  if (!mark((r) => r * w)) mark((r, x) => Math.max(0, r - 1) * w + x);
  return out;
}

/** a spot within the first screen isn't worth marking: leaving there clears the mark */
export const nearTop = (scrollTop: number, clientHeight: number) => scrollTop < clientHeight * 0.4;

/** ↓ as the first thing after opening goes to the line only when the line is further down than this (px) */
const WORTH = 40;

/**
 * Does this key press jump to the line? Only a plain ↓ that nothing else has used, outside text fields and menus,
 * while the line is still further down; else the arrow does what it always does.
 */
export const arrowJumps = (
  e: Pick<KeyboardEvent, 'key' | 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey' | 'repeat' | 'defaultPrevented'>,
  at: { busy: boolean; y: number; scrollTop: number; clientHeight: number; scrollHeight: number },
) =>
  e.key === 'ArrowDown' &&
  !(e.metaKey || e.ctrlKey || e.altKey || e.shiftKey || e.repeat || e.defaultPrevented) &&
  !at.busy &&
  Math.min(at.y - at.clientHeight * READ_LINE, at.scrollHeight - at.clientHeight) - at.scrollTop > WORTH;

/** "2 h ago" etc. */
export function ago(at: number, now = Date.now()) {
  const s = (now - at) / 1000;
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  const days = Math.round(s / 86400);
  if (days === 1) return 'yesterday';
  if (days < 7) return `${days} days ago`;
  return new Date(at).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
}

/** one line for lists and the connector: "page 12 (halfway down)" or "at “The Calvin cycle…”" */
export function describeLeftOff(lo: LeftOff | undefined): string {
  if (!lo) return '';
  const where = lo.f < 0.25 ? 'top' : lo.f > 0.75 ? 'bottom' : 'middle';
  if (lo.page) return `page ${lo.page} (${where})`;
  if (lo.text) return `at “${lo.text.length > 50 ? lo.text.slice(0, 50) + '…' : lo.text}”`;
  return `${Math.round(lo.frac * 100)} % down`;
}

/** the patch for a spot (or clearing it) without touching `updatedAt`: reading isn't an edit */
export const withLeftOff = (items: Item[], id: string, lo: LeftOff | undefined): Item[] =>
  items.map((i) => {
    if (i.id !== id) return i;
    if (lo) return { ...i, leftOff: lo };
    const { leftOff: _drop, ...rest } = i;
    return rest;
  });
