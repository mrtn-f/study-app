/*
 * The Exams widget as pictures (components/ExamFigures.tsx): how many exams fit in a box and where each one stands. Pure,
 * in px (tests/examFigures.test.ts). Exams come sorted by date; when there is no room for all, the next ones are shown.
 */

/** "Biology exam" → "Biology": in this widget everything is an exam */
export const examName = (title: string) => title.replace(/[\s,:–-]+(final exam|exam|klausur|prüfung)$/i, '').trim() || title;

export interface Rings { n: number; cols: number; d: number; beside: boolean }
const RING = 64;
/** rings as large as they fit, the name below them; in a low box beside them */
export function ringsFor(all: number, w: number, h: number): Rings {
  let best: Rings = { n: 1, cols: 1, d: Math.max(30, Math.min(h, w * 0.5)), beside: true };
  for (const beside of [false, true])
    for (let n = all; n > 0; n--) {
      let top = 0;
      for (let cols = 1; cols <= n; cols++) {
        const cw = w / cols;
        const ch = h / Math.ceil(n / cols);
        const d = Math.floor(Math.min(150, beside ? Math.min(ch - 8, cw - 112) : Math.min(cw - 16, ch - 36)));
        if (d > top) (top = d), (best = { n, cols, d, beside });
      }
      if (top >= (beside ? 40 : RING)) return best;
      best = { n: 1, cols: 1, d: Math.max(30, Math.min(h, w * 0.5)), beside: true };
    }
  return best;
}

export interface Tiles { n: number; cols: number; w: number; h: number }
export const TILE_GAP = 10;
/** glasses that fill the box, as close to a square as they get */
export function tilesFor(all: number, w: number, h: number): Tiles {
  for (let n = all; n > 0; n--) {
    let best: Tiles | null = null;
    let off = Infinity;
    for (let cols = 1; cols <= n; cols++) {
      const rows = Math.ceil(n / cols);
      const t = { n, cols, w: (w - TILE_GAP * (cols - 1)) / cols, h: (h - TILE_GAP * (rows - 1)) / rows };
      const o = Math.abs(Math.log(t.w / t.h / 1.15)) + (cols * rows - n) * 0.4;
      if (t.w >= 96 && t.h >= 84 && o < off) (best = t), (off = o);
    }
    if (best) return best;
  }
  // a low box: side by side
  const cols = Math.max(1, Math.min(all, Math.floor((w + TILE_GAP) / (150 + TILE_GAP))));
  return { n: cols, cols, w: (w - TILE_GAP * (cols - 1)) / cols, h };
}
/** the surface of the glass as a CSS path: full below a small wave, `known` % high */
export function wave(w: number, h: number, known: number): string {
  const r = (v: number) => Math.round(v * 10) / 10;
  const a = known <= 0 || known >= 100 ? 0 : Math.min(4, h * 0.04);
  const y = r(known >= 100 ? 0 : h * (1 - known / 100));
  const q = w / 4;
  return `M0 ${y}Q${r(q / 2)} ${r(y - 2 * a)} ${r(q)} ${y}Q${r(q * 1.5)} ${r(y + 2 * a)} ${r(q * 2)} ${y}Q${r(q * 2.5)} ${r(y - 2 * a)} ${r(q * 3)} ${y}Q${r(q * 3.5)} ${r(y + 2 * a)} ${r(w)} ${y}V${r(h)}H0Z`;
}

/** moved apart to at least `gap`, as little as needed, inside lo … hi; `xs` are sorted */
export function spread(xs: number[], gap: number, lo: number, hi: number): number[] {
  const out = xs.map((x) => Math.max(lo, Math.min(hi, x)));
  for (let i = 1; i < out.length; i++) out[i] = Math.max(out[i], out[i - 1] + gap);
  for (let i = out.length - 1, top = hi; i >= 0; i--, top = out[i + 1] - gap) out[i] = Math.min(out[i], top);
  return out;
}
export interface Road { pin: number; names: boolean; ticks: boolean; weeks: number[]; stops: { at: number; x: number; room: number }[] }
const STOP = 88;
/** one line from today to the last exam shown: `at` = its day on the line, `x` = where its pin has room, `room` = for its name */
export function roadFor(days: number[], w: number, h: number): Road {
  const names = h >= 112;
  const ticks = h >= 84;
  const pin = Math.max(32, Math.min(80, h - 22 - (names ? 26 : 0) - (ticks ? 24 : 0)));
  const gap = names ? STOP : pin + 8;
  const shown = days.slice(0, Math.max(1, Math.floor(w / gap)));
  const last = Math.max(7, ...shown);
  const end = w - gap / 2;
  const at = shown.map((d) => (Math.max(0, d) / last) * end);
  const xs = spread(at, gap, gap / 2, end);
  const weeks = end / (last / 7) >= 9 ? Array.from({ length: Math.floor(last / 7) + 1 }, (_, i) => ((i * 7) / last) * end) : [];
  return {
    pin, names, ticks, weeks,
    stops: xs.map((x, i) => ({ at: at[i], x, room: Math.min(190, 2 * Math.min(x, w - x, ...[xs[i - 1], xs[i + 1]].flatMap((o) => (o === undefined ? [] : [Math.abs(o - x) / 2 - 3])))) })),
  };
}
