/*
 * How a collection on the Notes screen opens when it is pointed at: its notes on a half circle around it (default) or in a
 * row above it, and the sizes of the half circle (Settings → Notes, per device). `fan` places the cards. Pure
 * (tests/collectionFan.test.ts).
 */
type Ui = Record<string, string>;

export const COLL_OPEN = 'notes.collOpen';
export const collOpen = (ui: Ui): 'circle' | 'row' => (ui[COLL_OPEN] === 'row' ? 'row' : 'circle');

export interface FanPrefs {
  /** degrees from the first to the last card */
  spread: number;
  /** width of a card in px */
  size: number;
  /** notes on the circle, besides "All n" */
  count: number;
}
export const FAN_FIELDS: { id: keyof FanPrefs; key: string; label: string; min: number; max: number; step: number; std: number; text: (v: number) => string }[] = [
  { id: 'spread', key: 'notes.fanSpread', label: 'Spread', min: 90, max: 200, step: 5, std: 170, text: (v) => `${v}°` },
  { id: 'size', key: 'notes.fanSize', label: 'Note size', min: 130, max: 240, step: 5, std: 180, text: (v) => `${v} px` },
  { id: 'count', key: 'notes.fanCount', label: 'Notes shown', min: 2, max: 7, step: 1, std: 4, text: (v) => String(v) },
];
export const fanPrefs = (ui: Ui): FanPrefs =>
  Object.fromEntries(
    FAN_FIELDS.map((f) => {
      const v = Number(ui[f.key]);
      return [f.id, ui[f.key] && Number.isFinite(v) ? Math.min(f.max, Math.max(f.min, v)) : f.std];
    }),
  ) as unknown as FanPrefs;

export interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}
export interface Fan {
  w: number;
  h: number;
  /** the pointer may be this far from the middle before the circle closes */
  reach: number;
  /** middle of each card from the middle of the stack, and its tilt in degrees */
  cards: { x: number; y: number; r: number }[];
}

const GAP = 8;
/** degrees between two cards at most: two or three notes stay above the stack instead of going to its sides */
const WIDEST = 52;

/** in a corner the circle may be drawn together to this share of its spread */
const SQUEEZE = [1, 0.85, 0.7, 0.55];

/**
 * `n` cards around `stack`. The circle turns to where there is room in `room`; in a corner, where a half circle can't fit, it also
 * narrows. What still sticks out sideways is pushed inside.
 */
export function fan(stack: Box, room: Box, n: number, p: FanPrefs): Fan {
  const w = Math.min(p.size, (room.right - room.left) * 0.42);
  const h = Math.round(w * 0.68);
  const sw = stack.right - stack.left;
  const sh = stack.bottom - stack.top;
  const cx = stack.left + sw / 2;
  const cy = stack.top + sh / 2;
  let best: { bad: number; rx: number; ry: number; at: { x: number; y: number; a: number }[] } | undefined;
  for (const q of n > 1 ? SQUEEZE : [1]) {
    const S = (q * Math.min(p.spread, (n - 1) * WIDEST) * Math.PI) / 180;
    const step = S / Math.max(1, n - 1);
    const ry = Math.max(sh / 2 + h / 2 + 14, n > 1 ? (h * 0.98) / step : 0);
    const rx = Math.max(sw / 2 + w * 0.46, n > 1 ? (w * 0.98) / step : 0);
    for (let d = 0; d <= 180; d += 15)
      for (const turn of d ? [d, -d] : [0]) {
        let bad = d * 0.25 + (1 - q) * 160;
        const at = Array.from({ length: n }, (_, j) => {
          const a = (turn * Math.PI) / 180 + (n > 1 ? step * j - S / 2 : 0);
          const x = Math.sin(a) * rx;
          const y = -Math.cos(a) * ry;
          bad += Math.max(0, room.left + GAP - (cx + x - w / 2)) + Math.max(0, cx + x + w / 2 - room.right + GAP);
          bad += (Math.max(0, room.top + GAP - (cy + y - h / 2)) + Math.max(0, cy + y + h / 2 - room.bottom + GAP)) * 0.9;
          return { x, y, a };
        });
        if (!best || bad < best.bad) best = { bad, rx, ry, at };
      }
  }
  const { rx, ry, at } = best!;
  const lo = room.left + GAP + w / 2 - cx;
  const hi = room.right - GAP - w / 2 - cx;
  return {
    w,
    h,
    reach: Math.max(rx + w / 2, ry + h / 2) + 26,
    cards: at.map(({ x, y, a }) => ({ x: Math.max(lo, Math.min(hi, x)), y, r: Math.sin(a) * 9 * (Math.cos(a) < -0.2 ? -1 : 1) })),
  };
}
