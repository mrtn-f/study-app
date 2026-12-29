/*
 * Three-way merge of two datasets that both changed since a version they share (`base`). Used by both sync engines
 * (server/sync.ts, src/native/sync.ts) and by the store when someone else saved first (src/store.tsx, a 409).
 *
 * Lists of things with an `id` are merged thing by thing, and a thing changed on both sides field by field:
 *   changed on one side only → that side's version;  added on either side → kept
 *   deleted on one side and untouched on the other → deleted;  deleted here but edited there → kept
 *   the same field changed on both sides:
 *     text (a note's content, a card's sides …) → line by line (src/lib/mergeText.ts); two versions of the same line →
 *       the newer one, and a note or card whose other version would be lost is kept beside it ("… (other version)")
 *     a card's schedule → the later review;  strokes, tags → both sides' additions and removals
 *     lists with ids inside (notebook pages, comments, quiz questions …) → merged the same way
 *     anything else → the newer thing's (`updatedAt`), else this side's
 * Without a base (two libraries joined for the first time) the newer version of a thing is taken whole.
 * Order: a page or folder added in between on one side stays in between.
 * Interface state (design, theme, `settings.ui`) is taken out before syncing (src/lib/deviceState.ts). Pure.
 */
import { mergeText } from './mergeText';

type Obj = Record<string, unknown> & { id?: string; updatedAt?: number };
export interface MergeOptions {
  /** who wins when both changed the same thing: 'newer' (default, by `updatedAt`, else local) or always one side */
  prefer?: 'newer' | 'local' | 'remote';
  /** same age (or no `updatedAt`): the other side wins instead of this one */
  tieRemote?: boolean;
}
type Side = 'l' | 'r';

/** fields whose words are merged line by line */
const TEXT = new Set(['content', 'front', 'back', 'explanation', 'text', 'note', 'description', 'hint']);
/** objects merged key by key; all others (a reading spot, a card's source …) only make sense whole */
const DEEP = new Set(['settings', 'ui', 'ink', 'study', 'notebook']);
const LATEST = new Set(['updatedAt', 'lastOpenedAt']);

const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);
const key = (o: Obj) => (typeof o.id === 'string' ? o.id : `${o.cardId}@${o.at}`);
const eq = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b);
const lists = (...v: unknown[]) => v.every((x) => x === undefined || Array.isArray(x));
const every = (v: unknown[], f: (x: unknown) => boolean) => v.every((x) => ((x as unknown[]) ?? []).every(f));

/** a short stable name for a text, so two devices that merge the same thing make the same copy */
function hash(s: string): string {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0;
  return h.toString(36);
}

/** the order of both sides: `first`'s, with the other side's own things after the neighbour they follow there */
function joinOrder(first: string[], second: string[], keep: Set<string>): string[] {
  const out = first.filter((k) => keep.has(k));
  const have = new Set(out);
  let prev: string | null = null;
  for (const k of second) {
    if (!keep.has(k)) continue;
    if (!have.has(k)) {
      const at: number = prev === null ? (first.length ? 0 : out.length) : out.indexOf(prev) + 1;
      out.splice(at, 0, k);
      have.add(k);
    }
    prev = k;
  }
  return out;
}

class Merge {
  constructor(private opt: MergeOptions) {}

  private winner(l: Obj, r: Obj): Side {
    if (this.opt.prefer === 'local') return 'l';
    if (this.opt.prefer === 'remote') return 'r';
    const [a, b] = [l.updatedAt ?? 0, r.updatedAt ?? 0];
    return b > a || (a === b && this.opt.tieRemote) ? 'r' : 'l';
  }

  list(name: string, b: Obj[] | undefined, l: Obj[], r: Obj[]): Obj[] {
    if (b && eq(l, b)) return r;
    if (b && eq(r, b)) return l;
    const B = new Map((b ?? []).map((o) => [key(o), o]));
    const L = new Map(l.map((o) => [key(o), o]));
    const R = new Map(r.map((o) => [key(o), o]));
    const out = new Map<string, Obj>();
    const copies = new Map<string, Obj>();
    for (const k of new Set([...L.keys(), ...R.keys()])) {
      const bo = B.get(k);
      const lo = L.get(k);
      const ro = R.get(k);
      if (lo && ro) {
        const { thing, copy } = this.thing(name, bo, lo, ro);
        out.set(k, thing);
        if (copy) copies.set(k, copy);
      } else {
        // missing on one side: new on the other (keep), or deleted there (drop unless it was edited here)
        const only = (lo ?? ro)!;
        if (!bo || !eq(only, bo)) out.set(k, only);
      }
    }
    // the side that moved things decides the order
    const both = (keys: Iterable<string>) => [...keys].filter((k) => L.has(k) && R.has(k) && B.has(k)).join('\n');
    const first = both(L.keys()) === both(B.keys()) && both(R.keys()) !== both(B.keys()) ? R : L;
    const order = joinOrder([...first.keys()], [...(first === L ? R : L).keys()], new Set(out.keys()));
    return order.flatMap((k) => {
      const c = copies.get(k);
      return c && !out.has(c.id!) ? [out.get(k)!, c] : [out.get(k)!];
    });
  }

  /** one thing both sides have */
  private thing(name: string, b: Obj | undefined, l: Obj, r: Obj): { thing: Obj; copy?: Obj } {
    if (eq(l, r)) return { thing: l };
    if (b && eq(r, b)) return { thing: l };
    if (b && eq(l, b)) return { thing: r };
    // a quiz attempt: its numbers belong together, the one that got further wins
    if ('answered' in l && 'answered' in r) return { thing: Number(r.answered) > Number(l.answered) ? r : l };
    const win = this.winner(l, r);
    if (!b) {
      const thing = win === 'l' ? l : r;
      return { thing: isObj(l.srs) && isObj(r.srs) ? { ...thing, srs: this.srs(l.srs, r.srs) } : thing };
    }
    const lost: string[] = [];
    const thing = this.obj(b, l, r, win, lost);
    const other = win === 'l' ? r : l;
    if (name === 'items' && lost.includes('content')) {
      const content = String(other.content ?? '');
      const { id, kind, folderId, space, createdAt, updatedAt } = other;
      const copy = { id: `${id}-v${hash(content)}`, kind, title: `${other.title || 'Untitled'} (other version)`, folderId, ...(space ? { space } : {}), createdAt, updatedAt, content };
      return { thing, copy };
    }
    if (name === 'cards' && lost.length) {
      const copy = { ...other, id: `${other.id}-v${hash(lost.map((k) => String(other[k])).join('\n'))}`, tags: [...((other.tags as string[]) ?? []), 'other version'] };
      return { thing, copy };
    }
    return { thing };
  }

  private srs(l: Obj, r: Obj): Obj {
    return Number(r.last ?? 0) > Number(l.last ?? 0) ? r : l;
  }

  /** field by field; `lost` collects text fields where the loser's words are not in the result */
  obj(b: Obj, l: Obj, r: Obj, win: Side, lost: string[]): Obj {
    const out: Obj = {};
    for (const k of new Set([...Object.keys(l), ...Object.keys(r)])) {
      const v = this.field(k, b[k], l[k], r[k], win, lost);
      if (v !== undefined) out[k] = v;
    }
    return out;
  }

  field(k: string, b: unknown, l: unknown, r: unknown, win: Side, lost: string[]): unknown {
    if (eq(l, r) || eq(r, b)) return l;
    if (eq(l, b)) return r;
    // changed on both sides; removed on one of them: the change stays
    if (l === undefined || r === undefined) return l ?? r;
    if (LATEST.has(k)) return Math.max(Number(l), Number(r));
    if (TEXT.has(k) && typeof l === 'string' && typeof r === 'string') {
      const m = mergeText(typeof b === 'string' ? b : '', l, r, win);
      if (m.lost) lost.push(k);
      return m.text;
    }
    if (lists(b, l, r)) {
      const all = [b, l, r] as unknown[][];
      if (every(all, (x) => isObj(x) && (typeof x.id === 'string' || typeof x.cardId === 'string'))) return this.list(k, (b as Obj[]) ?? [], l as Obj[], r as Obj[]);
      // strokes and plain words have no id: both sides' additions and removals count
      if (every(all, (x) => typeof x === 'string' || (isObj(x) && Array.isArray(x.pts)))) return this.set((b as unknown[]) ?? [], l as unknown[], r as unknown[]);
    }
    if (isObj(l) && isObj(r)) {
      if (k === 'srs') return this.srs(l, r);
      if (DEEP.has(k)) return this.obj(isObj(b) ? b : {}, l, r, win, lost);
      const at = (o: Obj) => Number(o.at ?? o.changedAt ?? 0);
      if (at(l) !== at(r)) return at(r) > at(l) ? r : l;
    }
    return win === 'l' ? l : r;
  }

  private set(b: unknown[], l: unknown[], r: unknown[]): unknown[] {
    const s = (v: unknown[]) => new Set(v.map((x) => JSON.stringify(x)));
    const B = s(b);
    const L = s(l);
    const R = s(r);
    return [...l.filter((x) => (R.has(JSON.stringify(x)) || !B.has(JSON.stringify(x)))), ...r.filter((x) => !L.has(JSON.stringify(x)) && !B.has(JSON.stringify(x)))];
  }
}

export function merge3<T extends object>(baseDoc: T | undefined, localDoc: T, remoteDoc: T, opt: MergeOptions = {}): T {
  const m = new Merge(opt);
  const base = baseDoc as Obj | undefined;
  const local = localDoc as Obj;
  const remote = remoteDoc as Obj;
  const win: Side = opt.prefer === 'remote' ? 'r' : 'l';
  const out: Obj = { ...remote, ...local };
  for (const k of new Set([...Object.keys(local), ...Object.keys(remote)])) {
    if (k === 'rev') continue;
    const [b, l, r] = [base?.[k], local[k], remote[k]];
    if (Array.isArray(l) || Array.isArray(r)) out[k] = m.list(k, base ? ((b as Obj[]) ?? []) : undefined, (l as Obj[]) ?? [], (r as Obj[]) ?? []);
    else if (base) out[k] = m.field(k, b, l, r, win, []);
    else out[k] = (win === 'l' ? l : r) ?? l ?? r;
  }
  return out as T;
}

/**
 * Only what differs between two versions, as a small pair for `merge3(patch.base, patch.local, current)`: kept in the
 * browser when a window closes before its last change is saved (src/store.tsx).
 */
export function changesOf<T extends object>(baseDoc: T, localDoc: T): { base: Partial<T>; local: Partial<T> } {
  const base: Obj = {};
  const local: Obj = {};
  const b = baseDoc as Obj;
  const l = localDoc as Obj;
  for (const k of new Set([...Object.keys(b), ...Object.keys(l)])) {
    if (k === 'rev' || b[k] === l[k]) continue;
    if (!Array.isArray(l[k]) || !Array.isArray(b[k])) {
      base[k] = b[k];
      local[k] = l[k];
      continue;
    }
    const B = new Map((b[k] as Obj[]).map((o) => [key(o), o]));
    const L = new Map((l[k] as Obj[]).map((o) => [key(o), o]));
    const touched = [...new Set([...B.keys(), ...L.keys()])].filter((id) => B.get(id) !== L.get(id) && !eq(B.get(id), L.get(id)));
    if (!touched.length) continue;
    base[k] = touched.flatMap((id) => B.get(id) ?? []);
    local[k] = touched.flatMap((id) => L.get(id) ?? []);
  }
  return { base: base as Partial<T>, local: local as Partial<T> };
}

/** a library that lost everything at once (a deleted or damaged data file started over) although nothing went to the
 *  Bin: never sent to the other devices as "delete all of it" */
export function emptied(now: object | null | undefined, before: object | null | undefined): boolean {
  const n = (d: object | null | undefined, more: string[] = []) => ['items', 'decks', 'cards', ...more].reduce((s, k) => s + (((d as Obj | undefined)?.[k] as unknown[] | undefined)?.length ?? 0), 0);
  return !!now && n(now, ['bin']) === 0 && n(before) > 0;
}
