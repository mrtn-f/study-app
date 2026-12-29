/*
 * Pen points without the digits nobody can see: a touch gives 0.41372549019607844, which is stored as 0.41373 (a fiftieth of
 * a pixel on a page 2000 px wide). About half the size on the disk and in the cloud. Every device rounds the same way, so
 * two that do it on their own still agree. Pure.
 */
import type { InkStroke, Item } from '../types';

// page coordinates are 0..1, drawings on notes are in pixels
const place = (v: number) => (Math.abs(v) < 4 ? Math.round(v * 1e5) / 1e5 : Math.round(v * 100) / 100);
const press = (v: number) => Math.round(v * 1000) / 1000;

export function roundStroke(s: InkStroke): InkStroke {
  if (!Array.isArray(s?.pts) || s.pts.every((p) => p[0] === place(p[0]) && p[1] === place(p[1]) && p[2] === press(p[2]))) return s;
  return { ...s, pts: s.pts.map((p) => [place(p[0]), place(p[1]), press(p[2])]) };
}

/** lists already looked at (they are never changed in place) */
const done = new WeakSet<object>();
const list = <T extends InkStroke[] | undefined>(ink: T): T => {
  if (!Array.isArray(ink) || done.has(ink)) return ink;
  const next = ink.map(roundStroke);
  const out = next.some((s, i) => s !== ink[i]) ? next : ink;
  done.add(out);
  return out as T;
};

/** all drawings of a document; the same object when there is nothing to round */
export function roundInk(i: Item): Item {
  let out = i;
  if (i.sheets?.some((s) => list(s.ink) !== s.ink)) out = { ...out, sheets: i.sheets.map((s) => (list(s.ink) === s.ink ? s : { ...s, ink: list(s.ink) })) };
  if (i.ink && Object.values(i.ink).some((s) => list(s) !== s)) out = { ...out, ink: Object.fromEntries(Object.entries(i.ink).map(([k, s]) => [k, list(s)])) };
  if (i.sketch && list(i.sketch) !== i.sketch) out = { ...out, sketch: list(i.sketch) };
  if (i.wsInk && list(i.wsInk) !== i.wsInk) out = { ...out, wsInk: list(i.wsInk) };
  return out;
}
