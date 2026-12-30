/*
 * The difference between two versions of the dataset as a small patch, so a save or a sync round sends only what changed
 * (window → local server, device ↔ cloud: src/lib/cloudData.ts, server/api.ts, azure/functions). Pure, plain JSON.
 *
 *   diff(a, b)         null when they are the same, else a patch with applyPatch(a, patch) = b
 *   applyPatch(a, p)   parts that didn't change are a's own objects, so comparing versions afterwards costs next to nothing.
 *                      Throws PatchMismatch when `a` is not the version the patch was made from (then send everything)
 *   sameJson(a, b)     same content, whatever the order of the keys (undefined = not there)
 *
 * A patch is one of
 *   {}                         gone
 *   {v}                        a new value
 *   {o: {key: patch}}          some keys of an object
 *   {t: [len, at, cut, text]}  a piece of a longer text (len = length before, checked)
 *   {i: [len, {index: patch}]} some entries of a list, nothing added, removed or moved
 *   {s: [len, at, cut, new]}   a stretch of a list; `new` = {v} added · 12 kept from the old place 12 · "12-40" a run ·
 *                              [12, patch] kept and changed. Things with an id are found again wherever they moved.
 */
export type Patch = { v?: unknown; o?: Record<string, Patch>; t?: [number, number, number, string]; i?: [number, Record<string, Patch>]; s?: [number, number, number, Ref[]] };
type Ref = number | string | [number, Patch] | { v: unknown };
type Obj = Record<string, unknown>;

export class PatchMismatch extends Error {
  constructor() {
    super('This change was made from another version.');
  }
}

const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);
const keyOf = (v: unknown): string | null => (isObj(v) ? (typeof v.id === 'string' ? v.id : v.cardId !== undefined && v.at !== undefined ? `${v.cardId}@${v.at}` : null) : null);
/** shorter texts are sent whole */
const TEXT_MIN = 200;

export function sameJson(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (!sameJson(a[i], b[i])) return false;
    return true;
  }
  const [x, y] = [a as Obj, b as Obj];
  for (const k in x) if (!sameJson(x[k], y[k])) return false;
  for (const k in y) if (y[k] !== undefined && x[k] === undefined) return false;
  return true;
}

export function diff(a: unknown, b: unknown): Patch | null {
  if (Object.is(a, b)) return null;
  if (b === undefined) return {};
  if (typeof a === 'string' && typeof b === 'string' && a.length > TEXT_MIN && b.length > TEXT_MIN) return diffText(a, b);
  if (Array.isArray(a) && Array.isArray(b)) return diffList(a, b);
  if (isObj(a) && isObj(b)) {
    const o: Record<string, Patch> = {};
    let any = false;
    for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
      const p = diff(a[k], b[k]);
      if (p) (o[k] = p), (any = true);
    }
    return any ? { o } : null;
  }
  return { v: b };
}

function diffText(a: string, b: string): Patch {
  const max = Math.min(a.length, b.length);
  let at = 0;
  while (at < max && a.charCodeAt(at) === b.charCodeAt(at)) at++;
  let end = 0;
  while (end < max - at && a.charCodeAt(a.length - 1 - end) === b.charCodeAt(b.length - 1 - end)) end++;
  return { t: [a.length, at, a.length - end - at, b.slice(at, b.length - end)] };
}

/** an entry that changed: its own patch when it is still the same thing, else the new one */
const entry = (x: unknown, y: unknown): Patch | null => {
  const k = keyOf(x);
  if (k !== null && k === keyOf(y)) return diff(x, y);
  return sameJson(x, y) ? null : { v: y };
};

function diffList(a: unknown[], b: unknown[]): Patch | null {
  if (a.length === b.length) {
    const at: Record<string, Patch> = {};
    let n = 0;
    let moved = false;
    for (let i = 0; i < a.length; i++) {
      if (a[i] === b[i]) continue;
      if (keyOf(a[i]) !== keyOf(b[i])) {
        moved = true;
        break;
      }
      const p = entry(a[i], b[i]);
      if (p) (at[i] = p), n++;
    }
    if (!moved) return n ? { i: [a.length, at] } : null;
  }
  const max = Math.min(a.length, b.length);
  let start = 0;
  while (start < max && sameJson(a[start], b[start])) start++;
  let end = 0;
  while (end < max - start && sameJson(a[a.length - 1 - end], b[b.length - 1 - end])) end++;
  const stop = a.length - end;
  // where the old entries are: by id, things without one (pen strokes) by the object itself
  const place = new Map<unknown, number>();
  for (let i = stop - 1; i >= start; i--) place.set(keyOf(a[i]) ?? a[i], i);
  const out: Ref[] = [];
  let run: [number, number] | null = null;
  const flush = () => {
    if (run) out.push(run[0] === run[1] ? run[0] : `${run[0]}-${run[1]}`);
    run = null;
  };
  for (let j = start; j < b.length - end; j++) {
    const y = b[j];
    const i = typeof y === 'object' && y ? place.get(keyOf(y) ?? y) : undefined;
    if (i === undefined) {
      flush();
      out.push({ v: y });
      continue;
    }
    const p = diff(a[i], y);
    if (p) {
      flush();
      out.push([i, p]);
    } else if (run && run[1] === i - 1) run[1] = i;
    else {
      flush();
      run = [i, i];
    }
  }
  flush();
  return { s: [a.length, start, stop - start, out] };
}

export function applyPatch<T>(a: T, p: Patch): T {
  return apply(a, p) as T;
}

function apply(a: unknown, p: Patch): unknown {
  if (p.o) {
    if (!isObj(a)) throw new PatchMismatch();
    const out: Obj = { ...a };
    for (const k of Object.keys(p.o)) {
      if (k === '__proto__') continue;
      const v = apply(a[k], p.o[k]);
      if (v === undefined) delete out[k];
      else out[k] = v;
    }
    return out;
  }
  if (p.t) {
    const [len, at, cut, text] = p.t;
    if (typeof a !== 'string' || a.length !== len) throw new PatchMismatch();
    return a.slice(0, at) + text + a.slice(at + cut);
  }
  if (p.i) {
    if (!Array.isArray(a) || a.length !== p.i[0]) throw new PatchMismatch();
    const out = a.slice();
    for (const k of Object.keys(p.i[1])) out[Number(k)] = apply(a[Number(k)], p.i[1][k]);
    return out;
  }
  if (p.s) {
    const [len, at, cut, refs] = p.s;
    if (!Array.isArray(a) || a.length !== len) throw new PatchMismatch();
    const out = a.slice(0, at);
    const take = (i: number) => {
      if (!(i >= 0 && i < len)) throw new PatchMismatch();
      return a[i];
    };
    for (const r of refs) {
      if (typeof r === 'number') out.push(take(r));
      else if (typeof r === 'string') {
        const [from, to] = r.split('-').map(Number);
        for (let i = from; i <= to; i++) out.push(take(i));
      } else if (Array.isArray(r)) out.push(apply(take(r[0]), r[1]));
      else out.push(r.v);
    }
    for (let i = at + cut; i < len; i++) out.push(a[i]);
    return out;
  }
  return 'v' in p ? p.v : undefined;
}
