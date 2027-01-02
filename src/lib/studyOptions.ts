/*
 * Review options per set and superset (Flashcards → ⚙ on a set, a superset or "All sets"). Pure functions.
 *
 * Where a value comes from:
 *   - Daily limits (new cards / reviews per day): every set has one, its own or else the general limit ("All sets",
 *     settings.newPerDay default 10 / settings.study.reviewsPerDay default none). Changing the general limit changes
 *     every set without its own. "–" (-1) = no limit. Supersets only cap when they set a limit, and then they have the
 *     higher say over everything inside (`shareLimits`): below the total of their sets they sample random sets within
 *     those sets' limits, above it they let random sets give more than their limit. What was studied today counts
 *     on every level, so raising a limit later the same day adds the difference.
 *   - A level's daily limits can also be changed for today only ("Only today", studyToday): on that day they replace
 *     the level's usual limits, from the next day on the usual ones hold again.
 *   - Every other option is inherited: the set's own value, else the nearest superset above with one, else "All sets",
 *     else the built-in default.
 *   - Order and "new cards first / last / mixed" of a session come from what was opened (the set, the superset, or
 *     "All sets" for Review all and the quick selection).
 */
import type { Card, Dataset, Deck, DeckGroup, Srs, StudyOptions, TodayLimits } from '../types';
import { DEFAULT_GAP_MODES, GAP_MODES } from './cardFormat';
import { fsrsDays, logOf } from './fsrs';
import { dueLabel, schedule, spreadDays, type Grade, isDue, isNew } from './srs';
import { aboutNow, studyDay, studyDayStart } from './ids';
import { decksInScope, groupPath, subtreeGroupIds } from './supersets';

export type { StudyOptions };
export type StudyKey = keyof StudyOptions;

export const STUDY_DEFAULTS: Required<StudyOptions> = {
  newPerDay: 10,
  reviewsPerDay: 0,
  newOrder: 'added',
  reviewOrder: 'due',
  newMix: 'after',
  direction: 'front',
  types: ['basic', 'mc', 'gap', 'tf'],
  againMinutes: 1,
  hardMinutes: 8,
  graduatingDays: 1,
  easyDays: 4,
  maxDays: 3650,
  intervalPercent: 100,
  spread: true,
  method: 'classic',
  keepPercent: 90,
  gapModes: DEFAULT_GAP_MODES,
  leechLapses: 0,
  speak: 'button',
  speakLang: 'auto',
  pinyin: 'off',
};

/** the daily limits: a set's own or the general one (All sets); a superset's caps everything inside it */
export const LIMIT_KEYS: StudyKey[] = ['newPerDay', 'reviewsPerDay'];

/** where options are stored: 'root' (All sets), 'g:<superset id>' or a set id */
export type OptionsOwner = string;

/** the options a level sets itself (not inherited) */
export function ownOptions(d: Dataset, owner: OptionsOwner): StudyOptions {
  if (owner === 'root') {
    const s = d.settings.study ?? {};
    return typeof d.settings.newPerDay === 'number' ? { ...s, newPerDay: d.settings.newPerDay } : s;
  }
  if (owner.startsWith('g:')) return d.deckGroups.find((g) => g.id === owner.slice(2))?.study ?? {};
  return d.decks.find((k) => k.id === owner)?.study ?? {};
}

/** the levels above an owner, nearest first: set → its supersets (inner → outer) → root */
export function ownerChain(d: Dataset, owner: OptionsOwner): OptionsOwner[] {
  if (owner === 'root') return ['root'];
  let groupId: string | null | undefined;
  const out: OptionsOwner[] = [owner];
  if (owner.startsWith('g:')) groupId = d.deckGroups.find((g) => g.id === owner.slice(2))?.parentId;
  else groupId = d.decks.find((k) => k.id === owner)?.groupId;
  for (const g of groupPath(d, groupId).reverse()) out.push(`g:${g.id}`);
  out.push('root');
  return out;
}

export function ownerTitle(d: Dataset, owner: OptionsOwner): string {
  if (owner === 'root') return 'All sets';
  if (owner.startsWith('g:')) return d.deckGroups.find((g) => g.id === owner.slice(2))?.title ?? 'Superset';
  return d.decks.find((k) => k.id === owner)?.title ?? 'Set';
}

/** an option's value for an owner and who set it ('' = built-in default) */
export function resolveOption<K extends StudyKey>(d: Dataset, owner: OptionsOwner, key: K): { value: Required<StudyOptions>[K]; from: OptionsOwner | '' } {
  // daily limits are not inherited from supersets: a set falls back on the general limit, a superset has none (-1)
  const limit = key === 'newPerDay' || key === 'reviewsPerDay';
  const chain = !limit || owner === 'root' ? ownerChain(d, owner) : owner.startsWith('g:') ? [owner] : [owner, 'root'];
  for (const o of chain) {
    const v = ownOptions(d, o)[key];
    if (v !== undefined && v !== null) return { value: v as Required<StudyOptions>[K], from: o };
  }
  if (limit && owner.startsWith('g:')) return { value: NO_LIMIT as Required<StudyOptions>[K], from: '' };
  return { value: STUDY_DEFAULTS[key], from: '' };
}

/** every inherited option of a level (limits included as their nearest value, for display) */
export function effectiveOptions(d: Dataset, owner: OptionsOwner): Required<StudyOptions> {
  const out = { ...STUDY_DEFAULTS } as Record<StudyKey, unknown>;
  for (const k of Object.keys(STUDY_DEFAULTS) as StudyKey[]) out[k] = resolveOption(d, owner, k).value;
  return out as Required<StudyOptions>;
}

/** the options owner a review scope reads its order from ('' and 'sel' → root) */
export const scopeOwner = (scope: string): OptionsOwner => (!scope || scope === 'sel' ? 'root' : scope);

/* ------------------------------------------------------------------ only today */

export type LimitKey = 'newPerDay' | 'reviewsPerDay';

/** the local day number a time falls on (the same day count the queue uses) */
export const dayOf = (now = Date.now()) => Math.floor(studyDay(now) / 86_400_000);

/** a level's limits changed for today only (none when they were set for another day) */
export function todayLimits(d: Dataset, owner: OptionsOwner, now = Date.now()): Omit<TodayLimits, 'day'> {
  const t: TodayLimits | undefined =
    owner === 'root' ? d.settings.studyToday : owner.startsWith('g:') ? d.deckGroups.find((g) => g.id === owner.slice(2))?.studyToday : d.decks.find((k) => k.id === owner)?.studyToday;
  if (!t || t.day !== dayOf(now)) return {};
  const out: Omit<TodayLimits, 'day'> = {};
  if (typeof t.newPerDay === 'number') out.newPerDay = t.newPerDay;
  if (typeof t.reviewsPerDay === 'number') out.reviewsPerDay = t.reviewsPerDay;
  return out;
}

/** sets (a number) or removes (undefined) a level's limits for today only; limits left from earlier days are dropped */
export function setTodayLimits(d: Dataset, owner: OptionsOwner, patch: Partial<Record<LimitKey, number | undefined>>, now = Date.now()): Dataset {
  const day = dayOf(now);
  const next = (cur: TodayLimits | undefined): TodayLimits | undefined => {
    const t: TodayLimits = { day, ...(cur && cur.day === day ? todayOnly(cur) : {}) };
    for (const k of ['newPerDay', 'reviewsPerDay'] as LimitKey[]) {
      if (!(k in patch)) continue;
      const v = patch[k];
      if (typeof v === 'number' && Number.isFinite(v)) t[k] = Math.min(9999, Math.max(NO_LIMIT, Math.round(v)));
      else delete t[k];
    }
    return t.newPerDay === undefined && t.reviewsPerDay === undefined ? undefined : t;
  };
  const put = <T extends { studyToday?: TodayLimits }>(o: T): T => {
    const t = next(o.studyToday);
    const { studyToday: _drop, ...rest } = o;
    return (t ? { ...rest, studyToday: t } : rest) as T;
  };
  if (owner === 'root') return { ...d, settings: put(d.settings) };
  if (owner.startsWith('g:')) {
    const id = owner.slice(2);
    return { ...d, deckGroups: d.deckGroups.map((g) => (g.id === id ? { ...put(g), updatedAt: Date.now() } : g)) };
  }
  return { ...d, decks: d.decks.map((k) => (k.id === owner ? { ...put(k), updatedAt: Date.now() } : k)) };
}
const todayOnly = (t: TodayLimits) => {
  const { day: _d, ...rest } = t;
  return rest;
};

/* ------------------------------------------------------------------ changes */

const clean = (o: StudyOptions): StudyOptions | undefined => {
  const out: StudyOptions = {};
  for (const [k, v] of Object.entries(o)) if (v !== undefined && v !== null) (out as Record<string, unknown>)[k] = v;
  return Object.keys(out).length ? out : undefined;
};

/** sets (or with `undefined` values: removes) options of one level */
export function setOptions(d: Dataset, owner: OptionsOwner, patch: Partial<Record<StudyKey, unknown>>): Dataset {
  const now = Date.now();
  if (owner === 'root') {
    const { newPerDay, ...rest } = patch as StudyOptions & Record<string, unknown>;
    const study = clean({ ...(d.settings.study ?? {}), ...rest } as StudyOptions);
    const settings = { ...d.settings, study };
    // "All sets" always has a new-card limit (older versions read settings.newPerDay)
    if ('newPerDay' in patch) settings.newPerDay = typeof newPerDay === 'number' ? newPerDay : STUDY_DEFAULTS.newPerDay;
    if (!study) delete settings.study;
    return { ...d, settings };
  }
  if (owner.startsWith('g:')) {
    const id = owner.slice(2);
    return {
      ...d,
      deckGroups: d.deckGroups.map((g): DeckGroup => {
        if (g.id !== id) return g;
        const study = clean({ ...(g.study ?? {}), ...patch } as StudyOptions);
        const { study: _drop, ...rest } = g;
        return study ? { ...rest, study, updatedAt: now } : { ...rest, updatedAt: now };
      }),
    };
  }
  return {
    ...d,
    decks: d.decks.map((k): Deck => {
      if (k.id !== owner) return k;
      const study = clean({ ...(k.study ?? {}), ...patch } as StudyOptions);
      const { study: _drop, ...rest } = k;
      return study ? { ...rest, study, updatedAt: now } : { ...rest, updatedAt: now };
    }),
  };
}

/** removes every option a level sets itself (it inherits everything again); root goes back to the defaults */
export function resetOptions(d: Dataset, owner: OptionsOwner): Dataset {
  const own = ownOptions(d, owner);
  const patch = Object.fromEntries(Object.keys(own).map((k) => [k, undefined]));
  return setTodayLimits(setOptions(d, owner, patch), owner, { newPerDay: undefined, reviewsPerDay: undefined });
}

/** checks and clamps values from the connector or the UI */
export function sanitizeOptions(o: Partial<Record<StudyKey, unknown>>): Partial<Record<StudyKey, unknown>> {
  const out: Partial<Record<StudyKey, unknown>> = {};
  const num = (v: unknown, lo: number, hi: number) => (v === null || v === undefined || v === '' ? undefined : Math.min(hi, Math.max(lo, Math.round(Number(v)) || 0)));
  for (const [k, v] of Object.entries(o) as [StudyKey, unknown][]) {
    if (v === null || v === undefined) {
      out[k] = undefined;
      continue;
    }
    switch (k) {
      case 'newPerDay':
      case 'reviewsPerDay':
        // "–" / negative = no limit
        out[k] = v === '–' || v === '-' ? NO_LIMIT : num(v, -1, 9999);
        break;
      case 'againMinutes':
      case 'hardMinutes':
        out[k] = num(v, 1, 1440);
        break;
      case 'graduatingDays':
      case 'easyDays':
        out[k] = num(v, 1, 365);
        break;
      case 'maxDays':
        out[k] = num(v, 1, 36500);
        break;
      case 'intervalPercent':
        out[k] = num(v, 50, 300);
        break;
      case 'keepPercent':
        out[k] = num(v, 70, 97);
        break;
      case 'spread':
        if (typeof v === 'boolean') out[k] = v;
        break;
      case 'method':
        if (v === 'classic' || v === 'fsrs') out[k] = v;
        break;
      case 'leechLapses':
        out[k] = num(v, 0, 99);
        break;
      case 'speak':
        if (['button', 'front', 'back', 'both', 'off'].includes(v as string)) out[k] = v;
        break;
      case 'speakLang':
        if (typeof v === 'string' && (v === 'auto' || /^[a-z]{2}-[A-Z]{2}$/.test(v))) out[k] = v;
        break;
      case 'pinyin':
        if (v === 'off' || v === 'answer' || v === 'always') out[k] = v;
        break;
      case 'newOrder':
        if (v === 'added' || v === 'random') out[k] = v;
        break;
      case 'reviewOrder':
        if (v === 'due' || v === 'random' || v === 'hardest' || v === 'set') out[k] = v;
        break;
      case 'newMix':
        if (v === 'after' || v === 'before' || v === 'mixed') out[k] = v;
        break;
      case 'direction':
        if (v === 'front' || v === 'back' || v === 'both') out[k] = v;
        break;
      case 'gapModes':
        // an empty list is a choice too: only the exact answer counts
        out[k] = Array.isArray(v) ? GAP_MODES.map((m) => m.id).filter((m) => v.includes(m)) : undefined;
        break;
      case 'types': {
        const ok = Array.isArray(v) ? v.filter((t) => ['basic', 'mc', 'gap', 'tf'].includes(t)) : [];
        out[k] = ok.length ? [...new Set(ok)] : undefined;
        break;
      }
    }
  }
  return out;
}

/* ------------------------------------------------------------------ the queue */

/** stable pseudo-random number per card and day (the random order doesn't jump around while you study) */
function rand(id: string, day: number): number {
  let h = 2166136261 ^ day;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619);
  return ((h >>> 0) % 100000) / 100000;
}

/** a limit value meaning "no limit": "–" (-1); for reviews also 0, as older versions stored it */
export const isNoLimit = (key: LimitKey, v: number) => v < 0 || (key === 'reviewsPerDay' && v === 0);
/** the value stored for "–" (no limit) */
export const NO_LIMIT = -1;

/** two option values that mean the same (limits: every "no limit" alike; lists: the same items in any order) */
function sameValue(key: StudyKey, a: unknown, b: unknown): boolean {
  if ((key === 'newPerDay' || key === 'reviewsPerDay') && typeof a === 'number' && typeof b === 'number') {
    const n = (v: number) => (!Number.isFinite(v) || isNoLimit(key, v) ? NO_LIMIT : v);
    return n(a) === n(b);
  }
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && [...a].sort().join('\n') === [...b].sort().join('\n');
  return a === b;
}

/**
 * A change with every value that equals what the level would have without it turned into "not set", so picking the
 * default again takes the level's own value away (and its ↺ with it). A superset's limit is always its own: a number
 * there decides over its sets even when it matches what they add up to.
 */
export function dropDefaults(d: Dataset, owner: OptionsOwner, patch: Partial<Record<StudyKey, unknown>>): Partial<Record<StudyKey, unknown>> {
  const out = { ...patch };
  for (const [k, v] of Object.entries(patch) as [StudyKey, unknown][]) {
    if (v === undefined) continue;
    if ((k === 'newPerDay' || k === 'reviewsPerDay') && owner.startsWith('g:')) continue;
    const without = resolveOption(setOptions(d, owner, { [k]: undefined }), owner, k).value;
    if (sameValue(k, v, without)) out[k] = undefined;
  }
  return out;
}

/** a level's usual limit (without today's change): its own, else the general one; a superset without one has none */
export function usualLimit(d: Dataset, owner: OptionsOwner, key: LimitKey, now = Date.now()): number | undefined {
  const own = ownOptions(d, owner)[key];
  if (typeof own === 'number') return own;
  if (owner === 'root') return STUDY_DEFAULTS[key];
  return owner.startsWith('g:') ? undefined : generalLimit(d, key, now);
}

/** a today-only change that equals the usual limit is no change */
export function dropUsualToday(d: Dataset, owner: OptionsOwner, patch: Partial<Record<LimitKey, number | undefined>>, now = Date.now()): Partial<Record<LimitKey, number | undefined>> {
  const out = { ...patch };
  for (const k of Object.keys(patch) as LimitKey[]) {
    const v = patch[k];
    const usual = usualLimit(d, owner, k, now);
    if (v !== undefined && usual !== undefined && sameValue(k, v, usual)) out[k] = undefined;
  }
  return out;
}

/** the general limit in force today: what every set without a limit of its own gets (Infinity = no limit) */
export function generalLimit(d: Dataset, key: LimitKey, now = Date.now()): number {
  const t = todayLimits(d, 'root', now)[key];
  const v = t ?? ownOptions(d, 'root')[key] ?? STUDY_DEFAULTS[key];
  return typeof v !== 'number' || isNoLimit(key, v) ? Infinity : v;
}

/**
 * A level's daily limit in force today (Infinity = no limit): a set's own (today only, else usual), else the general
 * one; a superset's own, else undefined (no cap: its sets bring their own limits); root = the general limit.
 */
export function limitFor(d: Dataset, owner: OptionsOwner, key: LimitKey, now = Date.now()): number | undefined {
  if (owner === 'root') return generalLimit(d, key, now);
  const v = todayLimits(d, owner, now)[key] ?? ownOptions(d, owner)[key];
  if (typeof v === 'number') return isNoLimit(key, v) ? Infinity : v;
  return owner.startsWith('g:') ? undefined : generalLimit(d, key, now);
}

/** stable random number generator per day, level and limit (the sample doesn't change while nothing changes) */
function seeded(seed: string) {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619);
  return () => {
    h = Math.imul(h ^ (h >>> 15), 2246822507) ^ Math.imul(h ^ (h >>> 13), 3266489909);
    return ((h ^= h >>> 16) >>> 0) / 4294967296;
  };
}

type LimitNode = { id: OptionsOwner; kids: LimitNode[]; deck?: string };

/**
 * How many cards every set gives today for one limit. A set gives up to its limit (what it studied today counts).
 * A superset with a limit has the higher say over everything inside: below the total of its sets it picks the next
 * card from a random set that still has room under its own limit (sets that run out leave the rest to the others);
 * above that total it takes every set's share and then random sets give more than their limit until the superset's
 * limit is met or nothing is left. A superset without a limit gives what its sets give. `caps` = the supersets whose
 * limits count (the one opened and those inside it); the others give what their sets give.
 */
export function shareLimits(d: Dataset, decks: Deck[], key: LimitKey, pools: Map<string, Card[]>, used: Map<string, number>, now = Date.now(), caps: Set<string> | 'all' = 'all'): Map<string, number> {
  const day = dayOf(now);
  // the tree of supersets over these sets
  const root: LimitNode = { id: 'root', kids: [] };
  const groups = new Map<string, LimitNode>();
  const groupNode = (id: string): LimitNode => {
    if (!groups.has(id)) {
      const g = d.deckGroups.find((x) => x.id === id);
      const node: LimitNode = { id: `g:${id}`, kids: [] };
      groups.set(id, node);
      (g?.parentId && d.deckGroups.some((x) => x.id === g.parentId) ? groupNode(g.parentId) : root).kids.push(node);
    }
    return groups.get(id)!;
  };
  for (const k of decks) (k.groupId && d.deckGroups.some((g) => g.id === k.groupId) ? groupNode(k.groupId) : root).kids.push({ id: k.id, kids: [], deck: k.id });

  const avail = new Map<LimitNode, number>();
  const natural = new Map<LimitNode, number>();
  const usedOf = new Map<LimitNode, number>();
  const measure = (n: LimitNode): void => {
    if (n.deck) {
      const a = pools.get(n.deck)?.length ?? 0;
      const u = used.get(n.deck) ?? 0;
      const lim = limitFor(d, n.id, key, now)!;
      avail.set(n, a);
      usedOf.set(n, u);
      natural.set(n, Math.min(a, Math.max(0, lim - u)));
      return;
    }
    n.kids.forEach(measure);
    const a = n.kids.reduce((s, k) => s + avail.get(k)!, 0);
    const u = n.kids.reduce((s, k) => s + usedOf.get(k)!, 0);
    const sum = n.kids.reduce((s, k) => s + natural.get(k)!, 0);
    const lim = n.id === 'root' || (caps !== 'all' && !caps.has(n.id.slice(2))) ? undefined : limitFor(d, n.id, key, now);
    avail.set(n, a);
    usedOf.set(n, u);
    natural.set(n, lim === undefined ? sum : Math.min(a, Math.max(0, lim - u)));
  };
  measure(root);

  const out = new Map<string, number>();
  const give = (n: LimitNode, count: number): void => {
    if (n.deck) return void out.set(n.deck, count);
    const share = n.kids.map(() => 0);
    const nat = n.kids.map((k) => natural.get(k)!);
    const sum = nat.reduce((s, v) => s + v, 0);
    const rnd = seeded(`${day}:${key}:${n.id}`);
    const pick = (room: (i: number) => number, times: number) => {
      const open = n.kids.map((_, i) => i).filter((i) => room(i) > 0);
      // enough for everyone: no need to draw
      if (open.reduce((s, i) => s + room(i), 0) <= times) return open.forEach((i) => (share[i] += room(i)));
      for (let t = 0; t < times; t++) {
        const at = Math.floor(rnd() * open.length);
        share[open[at]]++;
        if (room(open[at]) <= 0) open.splice(at, 1);
      }
    };
    if (count <= sum) pick((i) => nat[i] - share[i], count);
    else {
      nat.forEach((v, i) => (share[i] = v));
      pick((i) => avail.get(n.kids[i])! - share[i], count - sum);
    }
    n.kids.forEach((k, i) => give(k, share[i]));
  };
  give(root, natural.get(root)!);
  return out;
}

/** a card is a leech once it has been forgotten this many times (0 = never), counted anew after the user brought it back; leeches are left out of reviews */
export const isLeech = (c: Card, lapses: number) => lapses > 0 && c.srs.lapses - (c.keptAt ?? 0) >= lapses;

/** when every card was studied first, kept per list of reviews */
const seen = new WeakMap<Dataset['reviews'], Map<string, number>>();
function firstSeen(reviews: Dataset['reviews']): Map<string, number> {
  let m = seen.get(reviews);
  if (!m) {
    m = new Map();
    for (const r of reviews) if (!m.has(r.cardId) || m.get(r.cardId)! > r.at) m.set(r.cardId, r.at);
    seen.set(reviews, m);
  }
  return m;
}
/** the cards of every set; kept per list of cards (never changed in place), as Home and the Cards page ask for many queues at once */
const sorted = new WeakMap<Card[], Map<string, Card[]>>();
function cardsByDeck(cards: Card[]): Map<string, Card[]> {
  let m = sorted.get(cards);
  if (!m) {
    m = new Map();
    for (const c of cards) {
      const l = m.get(c.deckId);
      if (l) l.push(c);
      else m.set(c.deckId, [c]);
    }
    sorted.set(cards, m);
  }
  return m;
}

type Shared = { pools: Record<LimitKey, Map<string, Card[]>>; take: Record<LimitKey, Map<string, number>> };
/** the last answers per scope, kept for the dataset and moment they were worked out for (Home and the Cards page ask many times) */
const lastShare = new WeakMap<Dataset, { now: number; byScope: Map<string, Shared> }>();
/** what each of these sets could give today, and how many of it it gives; `caps` = the supersets whose limits count */
function shareOut(d: Dataset, universe: Deck[], now: number, caps: Set<string> | 'all'): Shared {
  const t0 = studyDayStart(now);
  const day = dayOf(now);

  // what was already studied today, per set
  const firstAt = firstSeen(d.reviews);
  const reviewedToday = new Set<string>();
  const used: Record<LimitKey, Map<string, number>> = { newPerDay: new Map(), reviewsPerDay: new Map() };
  const bump = (m: Map<string, number>, k: string) => m.set(k, (m.get(k) ?? 0) + 1);
  for (const r of d.reviews) {
    if (r.at < t0) continue;
    if (firstAt.get(r.cardId) === r.at) bump(used.newPerDay, r.deckId);
    else if (firstAt.get(r.cardId)! < t0 && !reviewedToday.has(r.cardId)) {
      reviewedToday.add(r.cardId);
      bump(used.reviewsPerDay, r.deckId);
    }
  }

  // every set's candidates in its own "next card" order: new cards as the set orders them, reviews oldest due first
  const pools: Record<LimitKey, Map<string, Card[]>> = { newPerDay: new Map(), reviewsPerDay: new Map() };
  const byDeck = cardsByDeck(d.cards);
  for (const deck of universe) {
    const o = effectiveOptions(d, deck.id);
    const types = new Set(o.types);
    const fresh: { c: Card; key: number }[] = [];
    const due: Card[] = [];
    for (const c of byDeck.get(deck.id) ?? []) {
      if (c.off || !types.has(c.type)) continue;
      if (isNew(c)) fresh.push({ c, key: o.newOrder === 'random' ? rand(c.id, day) : c.createdAt });
      else if (isDue(c, now) && !isLeech(c, o.leechLapses)) due.push(c);
    }
    pools.newPerDay.set(deck.id, fresh.sort((x, y) => x.key - y.key).map((x) => x.c));
    pools.reviewsPerDay.set(deck.id, due.sort((x, y) => x.srs.due - y.srs.due));
  }
  const take: Record<LimitKey, Map<string, number>> = {
    newPerDay: shareLimits(d, universe, 'newPerDay', pools.newPerDay, used.newPerDay, now, caps),
    reviewsPerDay: shareLimits(d, universe, 'reviewsPerDay', pools.reviewsPerDay, used.reviewsPerDay, now, caps),
  };

  return { pools, take };
}

/**
 * Today's queue for a scope with every set's options: card types, leeches, new / review budgets on every level,
 * orders and where new cards go.
 */
export function studyQueue(d: Dataset, scope: string, now = aboutNow()): Card[] {
  const decks = decksInScope(d, scope);
  if (!decks.length) return [];
  // only what was opened is shared out: a set alone uses its own limit, a superset samples its sets (with its own
  // limit and those inside it), supersets above the one opened don't count; Review all / the selection: only each
  // active set's own limit (no superset caps them, Marten Jan 2)
  let cache = lastShare.get(d);
  if (!cache || cache.now !== now) lastShare.set(d, (cache = { now, byScope: new Map() }));
  let shared = cache.byScope.get(scope);
  if (!shared) {
    const caps: Set<string> | 'all' = scope.startsWith('g:') ? subtreeGroupIds(d, scope.slice(2)) : new Set<string>();
    shared = shareOut(d, decks, now, caps);
    cache.byScope.set(scope, shared);
  }
  const { pools, take } = shared;
  const deckOrder = new Map(decks.map((k, i) => [k.id, i]));
  const due = decks.flatMap((k) => (pools.reviewsPerDay.get(k.id) ?? []).slice(0, take.reviewsPerDay.get(k.id) ?? 0)).sort((x, y) => x.srs.due - y.srs.due);
  // new cards: the sets take turns
  const lists = decks.map((k) => (pools.newPerDay.get(k.id) ?? []).slice(0, take.newPerDay.get(k.id) ?? 0));
  const fresh: Card[] = [];
  for (let i = 0; lists.some((l) => i < l.length); i++) for (const l of lists) if (i < l.length) fresh.push(l[i]);

  // the session's order comes from what was opened
  const so = effectiveOptions(d, scopeOwner(scope));
  const ordered = orderReviews(due, so.reviewOrder, deckOrder, dayOf(now));
  if (so.newMix === 'before') return [...fresh, ...ordered];
  if (so.newMix === 'mixed') return interleave(ordered, fresh);
  return [...ordered, ...fresh];
}

function orderReviews(cards: Card[], order: Required<StudyOptions>['reviewOrder'], deckOrder: Map<string, number>, day: number): Card[] {
  const out = [...cards];
  if (order === 'random') out.sort((a, b) => rand(a.id, day) - rand(b.id, day));
  else if (order === 'hardest') out.sort((a, b) => a.srs.ease - b.srs.ease || b.srs.lapses - a.srs.lapses || a.srs.due - b.srs.due);
  else if (order === 'set') out.sort((a, b) => (deckOrder.get(a.deckId) ?? 0) - (deckOrder.get(b.deckId) ?? 0) || a.srs.due - b.srs.due);
  return out; // 'due': already oldest due first
}

/** spreads new cards evenly between the reviews */
function interleave(reviews: Card[], fresh: Card[]): Card[] {
  if (!fresh.length) return reviews;
  if (!reviews.length) return fresh;
  const out: Card[] = [];
  const every = (reviews.length + fresh.length) / fresh.length;
  let r = 0;
  let f = 0;
  for (let i = 0; i < reviews.length + fresh.length; i++) {
    if (f < fresh.length && (r >= reviews.length || i + 1 >= (f + 1) * every - 0.0001)) out.push(fresh[f++]);
    else out.push(reviews[r++]);
  }
  return out;
}

/* ------------------------------------------------------------------ scheduling + showing */

/** schedules an answer with the options of the card's set: the present way or FSRS, then a few days apart from the others */
export function scheduleCard(d: Dataset, card: Card, grade: Grade, now = Date.now()): Srs {
  const o = effectiveOptions(d, card.deckId);
  const next = schedule(card.srs, grade, now, o);
  if (next.interval < 1) return next; // comes back within minutes
  let days = next.interval;
  if (o.method === 'fsrs') {
    const by = (g: Grade) => fsrsDays(card.srs, logOf(d, card.id), g, now, o.keepPercent / 100);
    // Hard, Good and Easy are always at least a day apart (Hard on a new card is minutes)
    days = Math.max(1, Math.round(by(grade === 4 || grade === 3 ? 3 : 2)));
    if (grade >= 3 && card.srs.reps > 0) days = Math.max(days, Math.round(by(2)) + 1);
    if (grade === 4) days = Math.max(days + 1, Math.round(by(4)));
  }
  if (o.spread) days = spreadDays(days, rand(card.id, card.srs.last ?? 0), card.srs.interval, o.maxDays);
  else if (o.method === 'classic') return next;
  days = Math.min(o.maxDays, Math.max(1, days));
  return { ...next, interval: days, due: studyDayStart(now, Math.round(days)) };
}

/** when a card would come back after each answer, for the rating buttons */
export const cardLabel = (d: Dataset, card: Card, grade: Grade, now = Date.now()) => dueLabel(scheduleCard(d, card, grade, now), now);

/** the card as it is asked: basic cards can be asked back → front ("both" = each card picks a side per day) */
export function askedSide(d: Dataset, card: Card, now = Date.now()): Card {
  if (card.type !== 'basic' || card.hide || !card.back?.trim()) return card;
  const dir = resolveOption(d, card.deckId, 'direction').value;
  const flip = dir === 'back' || (dir === 'both' && rand(card.id, dayOf(now)) < 0.5);
  return flip ? { ...card, front: card.back, back: card.front } : card;
}

/** a short summary of a level's options for a card or a line ("15 new · random · back → front") */
export function optionsSummary(d: Dataset, owner: OptionsOwner): string {
  const own = ownOptions(d, owner);
  const bits: string[] = [];
  const lim = (key: LimitKey, v: number, what: string) => (isNoLimit(key, v) ? `${what}: no limit` : `${v} ${what}`);
  if (owner !== 'root' && own.newPerDay !== undefined) bits.push(lim('newPerDay', own.newPerDay, 'new/day'));
  if (own.reviewsPerDay !== undefined && !(owner === 'root' && isNoLimit('reviewsPerDay', own.reviewsPerDay))) bits.push(lim('reviewsPerDay', own.reviewsPerDay, 'reviews/day'));
  const today = todayLimits(d, owner);
  if (today.newPerDay !== undefined || today.reviewsPerDay !== undefined)
    bits.push(`today: ${[today.newPerDay !== undefined ? lim('newPerDay', today.newPerDay, 'new') : '', today.reviewsPerDay !== undefined ? lim('reviewsPerDay', today.reviewsPerDay, 'reviews') : ''].filter(Boolean).join(', ')}`);
  if (own.newOrder === 'random') bits.push('new in random order');
  if (own.reviewOrder && own.reviewOrder !== 'due') bits.push(`${own.reviewOrder === 'set' ? 'set by set' : own.reviewOrder}`);
  if (own.direction && own.direction !== 'front') bits.push(own.direction === 'back' ? 'back → front' : 'both ways');
  if (own.types && own.types.length < 4) bits.push(`only ${own.types.join(', ')}`);
  if (own.speak) bits.push({ button: 'read aloud on request', front: 'front read aloud', back: 'back read aloud', both: 'read aloud', off: 'never read aloud' }[own.speak]);
  if (own.speakLang && own.speakLang !== 'auto') bits.push(`spoken as ${own.speakLang}`);
  if (own.pinyin && own.pinyin !== 'off') bits.push(own.pinyin === 'always' ? 'pinyin' : 'pinyin with the answer');
  if (own.method) bits.push(own.method === 'fsrs' ? 'newer schedule (FSRS)' : 'classic schedule');
  const sched = (['againMinutes', 'hardMinutes', 'graduatingDays', 'easyDays', 'maxDays', 'intervalPercent', 'spread', 'keepPercent', 'leechLapses', 'newMix'] as StudyKey[]).filter(
    (k) => own[k] !== undefined,
  ).length;
  if (sched) bits.push(`${sched} more`);
  return bits.join(' · ');
}
