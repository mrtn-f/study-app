/*
 * Handwriting is by far the biggest thing in the library, so on the disk each written page of a notebook or PDF has its own
 * small file next to the data file (parts/<name>.json) and study-data.json only names it: `{"$part": "<name>"}`. A pen
 * stroke then writes one page, not the library. In the app nothing knows about it: reading puts the pages back in
 * (server/store.ts on the Mac, src/native/dataFiles.ts on the iPad / iPhone). Pure, tests/parts.test.ts.
 *
 * A part's name is made from its content: it never changes, is written once, and is there before the data file that names
 * it. Parts nobody names any more are swept away later (partNames).
 */
import type { InkStroke } from '../types';

type Doc = Record<string, unknown>;
type Thing = { sheets?: { ink?: unknown }[]; ink?: Record<string, unknown>; sketch?: unknown; wsInk?: unknown };
/** smaller drawings stay in the data file */
const MIN_POINTS = 600;

/** 128 bits of a text, as 32 letters: enough that two pages never share a name */
export function nameOf(s: string): string {
  let [a, b, c, d] = [1779033703, 3144134277, 1013904242, 2773480762];
  for (let i = 0; i < s.length; i++) {
    const k = s.charCodeAt(i);
    a = b ^ Math.imul(a ^ k, 597399067);
    b = c ^ Math.imul(b ^ k, 2869860233);
    c = d ^ Math.imul(c ^ k, 951274213);
    d = a ^ Math.imul(d ^ k, 2716044179);
  }
  a = Math.imul(c ^ (a >>> 18), 597399067);
  b = Math.imul(d ^ (b >>> 22), 2869860233);
  c = Math.imul(a ^ (c >>> 17), 951274213);
  d = Math.imul(b ^ (d >>> 19), 2716044179);
  return [a ^ b ^ c ^ d, b ^ a, c ^ a, d ^ a].map((n) => (n >>> 0).toString(16).padStart(8, '0')).join('') + s.length.toString(36);
}

/** drawings already looked at (they are never changed in place): null = small */
const names = new WeakMap<object, string | null>();

export interface Split {
  /** the dataset with names instead of big drawings */
  main: Doc;
  /** name → its text, only made when asked for */
  parts: Map<string, () => string>;
}

export function split(doc: Doc, each?: (name: string, ink: unknown) => void): Split {
  const parts: Split['parts'] = new Map();
  const part = (v: unknown): unknown => {
    if (!Array.isArray(v)) return v;
    let name = names.get(v);
    if (name === undefined) {
      let points = 0;
      for (const s of v as InkStroke[]) points += s?.pts?.length ?? 0;
      name = points < MIN_POINTS ? null : nameOf(JSON.stringify(v));
      names.set(v, name);
    }
    if (name === null) return v;
    parts.set(name, () => JSON.stringify(v));
    each?.(name, v);
    return { $part: name };
  };
  return { main: walk(doc, part), parts };
}

/** the whole dataset again; `get` = a part's content (throws when it isn't there) */
export function join(main: Doc, get: (name: string) => unknown): Doc {
  return walk(main, (v) => {
    const name = (v as { $part?: string } | undefined)?.$part;
    if (typeof name !== 'string') return v;
    const ink = get(name);
    if (Array.isArray(ink)) names.set(ink, name);
    return ink;
  });
}

/** the big drawings themselves by name */
export function drawings(doc: Doc): Map<string, unknown> {
  const out = new Map<string, unknown>();
  split(doc, (name, ink) => void out.set(name, ink));
  return out;
}

/** every part a data file's text names */
export const partNames = (text: string): string[] => (text.includes('"$part"') ? [...text.matchAll(/"\$part":\s?"([0-9a-z]+)"/g)].map((m) => m[1]) : []);

function walk(doc: Doc, f: (v: unknown) => unknown): Doc {
  const thing = (t: Thing): Thing => {
    let out = t;
    const set = (k: keyof Thing, v: unknown) => void (v !== t[k] && (out = { ...out, [k]: v }));
    if (Array.isArray(t.sheets)) set('sheets', mapSame(t.sheets, (s) => (s?.ink === undefined ? s : swap(s, 'ink', f(s.ink)))));
    if (t.ink && typeof t.ink === 'object') {
      let ink = t.ink;
      for (const [page, v] of Object.entries(t.ink)) ink = swap(ink, page, f(v));
      set('ink', ink);
    }
    if (t.sketch !== undefined) set('sketch', f(t.sketch));
    if (t.wsInk !== undefined) set('wsInk', f(t.wsInk));
    return out;
  };
  const things = <T extends Doc>(o: T): T => (Array.isArray(o.items) ? swap(o, 'items', mapSame(o.items as Thing[], (t) => (t ? thing(t) : t))) : o);
  const out = things(doc);
  return Array.isArray(out.bin) ? swap(out, 'bin', mapSame(out.bin as Doc[], (e) => (e ? things(e) : e))) : out;
}
const swap = <T extends object>(o: T, k: string, v: unknown): T => ((o as Doc)[k] === v ? o : { ...o, [k]: v });
function mapSame<T>(list: T[], f: (x: T) => T): T[] {
  let same = true;
  const out = list.map((x) => {
    const y = f(x);
    if (y !== x) same = false;
    return y;
  });
  return same ? list : out;
}
