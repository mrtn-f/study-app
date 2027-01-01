/*
 * Review options per set and superset (Flashcards → ⚙ on a set, a superset or "All sets"). Pure functions.
 *
 * Where a value comes from:
 *   - Daily limits (new cards / reviews per day) are budgets: a limit set on a level caps everything below it together.
 *     "All sets" (settings.newPerDay + settings.study, default 10 new cards) caps every set without a limit of its own,
 *     but only in sessions opened over all sets (Review all, the quick selection): a set or superset opened on its
 *     own with no limit on its path brings all its new cards. A superset with its
 *     own limit caps its sets together; a set with its own limit caps only itself. The nearest level with its own
 *     limit decides (higher or lower than the levels above): raising a set's limit gives it more cards even when
 *     "All sets" is used up, and what it studies no longer counts toward the levels above. Raising a limit after the
 *     day's cards are done adds the difference: what was studied today counts against the new limit.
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
import { studyDay, studyDayStart } from './ids';
import { decksInScope, groupPath } from './supersets';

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

/** the options that are budgets (shared by everything below) rather than inherited */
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
  for (const o of ownerChain(d, owner)) {
    const v = ownOptions(d, o)[key];
    if (v !== undefined && v !== null) return { value: v as Required<StudyOptions>[K], from: o };
  }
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
      if (typeof v === 'number' && Number.isFinite(v)) t[k] = Math.min(9999, Math.max(0, Math.round(v)));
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

/** a level's daily limit in force today: today's own change, else its usual one (undefined = no limit of its own) */
export function limitToday(d: Dataset, owner: OptionsOwner, key: LimitKey, now = Date.now()): number | undefined {
  const t = todayLimits(d, owner, now)[key];
  const v = t ?? ownOptions(d, owner)[key];
  if (owner === 'root' && key === 'newPerDay') return typeof v === 'number' ? v : STUDY_DEFAULTS.newPerDay;
  if (typeof v !== 'number') return undefined;
  return key === 'reviewsPerDay' && v === 0 ? undefined : v; // reviews: 0 = no limit
}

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
        out[k] = num(v, 0, 9999);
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

/** a level sets a daily limit itself (usual or today only); "All sets" always does */
const setsLimit = (d: Dataset, o: OptionsOwner, key: LimitKey, now: number) =>
  o === 'root' || todayLimits(d, o, now)[key] !== undefined || ownOptions(d, o)[key] !== undefined;

/** budget levels of a set for one limit: the set, its supersets, root, up to the nearest one that sets the limit */
function budgetChain(d: Dataset, deck: Deck, key: LimitKey, now: number): OptionsOwner[] {
  const chain = ownerChain(d, deck.id);
  const i = chain.findIndex((o) => setsLimit(d, o, key, now));
  return i < 0 ? chain : chain.slice(0, i + 1);
}

/** a card is a leech once it has been forgotten this many times (0 = never), counted anew after the user brought it back; leeches are left out of reviews */
export const isLeech = (c: Card, lapses: number) => lapses > 0 && c.srs.lapses - (c.keptAt ?? 0) >= lapses;

/**
 * Today's queue for a scope with every set's options: card types, leeches, new / review budgets on every level,
 * orders and where new cards go.
 */
export function studyQueue(d: Dataset, scope: string, now = Date.now()): Card[] {
  const decks = decksInScope(d, scope);
  if (!decks.length) return [];
  const deckById = new Map(d.decks.map((k) => [k.id, k]));
  const t0 = studyDayStart(now);
  const day = dayOf(now);

  // what was already studied today, per budget level
  const firstAt = new Map<string, number>();
  const reviewedToday = new Set<string>();
  for (const r of d.reviews) {
    if (!firstAt.has(r.cardId) || firstAt.get(r.cardId)! > r.at) firstAt.set(r.cardId, r.at);
  }
  const usedNew = new Map<string, number>();
  const usedRev = new Map<string, number>();
  const bump = (m: Map<string, number>, k: string) => m.set(k, (m.get(k) ?? 0) + 1);
  const chains = new Map<string, OptionsOwner[]>();
  const chainOf = (deck: Deck | undefined, key: LimitKey): OptionsOwner[] => {
    if (!deck) return ['root'];
    const k = `${key}:${deck.id}`;
    if (!chains.has(k)) chains.set(k, budgetChain(d, deck, key, now));
    return chains.get(k)!;
  };
  for (const r of d.reviews) {
    if (r.at < t0) continue;
    const deck = deckById.get(r.deckId);
    if (firstAt.get(r.cardId) === r.at) chainOf(deck, 'newPerDay').forEach((o) => bump(usedNew, o));
    else if (firstAt.get(r.cardId)! < t0 && !reviewedToday.has(r.cardId)) {
      reviewedToday.add(r.cardId);
      chainOf(deck, 'reviewsPerDay').forEach((o) => bump(usedRev, o));
    }
  }

  const limitOf = (o: OptionsOwner, key: LimitKey) => limitToday(d, o, key, now);
  // "All sets" only caps sessions over all sets; a set / superset opened on its own without a limit brings everything
  const rootCaps = !scope || scope === 'sel';
  const take = (chain: OptionsOwner[], key: 'newPerDay' | 'reviewsPerDay', used: Map<string, number>) => {
    for (const o of chain) {
      if (o === 'root' && !rootCaps) continue;
      const lim = limitOf(o, key);
      if (lim !== undefined && (used.get(o) ?? 0) >= lim) return false;
    }
    chain.forEach((o) => bump(used, o));
    return true;
  };

  const newCands: { c: Card; chain: OptionsOwner[]; key: number }[] = [];
  const dueCands: { c: Card; chain: OptionsOwner[] }[] = [];
  const deckOrder = new Map(decks.map((k, i) => [k.id, i]));
  for (const deck of decks) {
    const o = effectiveOptions(d, deck.id);
    const types = new Set(o.types);
    const newChain = chainOf(deck, 'newPerDay');
    const revChain = chainOf(deck, 'reviewsPerDay');
    for (const c of d.cards) {
      if (c.deckId !== deck.id || c.off || !types.has(c.type)) continue;
      if (isNew(c)) newCands.push({ c, chain: newChain, key: o.newOrder === 'random' ? rand(c.id, day) : c.createdAt });
      else if (isDue(c, now) && !isLeech(c, o.leechLapses)) dueCands.push({ c, chain: revChain });
    }
  }

  // budgets: overdue reviews first, new cards in each set's own order (sets take turns)
  dueCands.sort((a, b) => a.c.srs.due - b.c.srs.due);
  const due = dueCands.filter((x) => take(x.chain, 'reviewsPerDay', usedRev)).map((x) => x.c);
  const perDeck = new Map<string, typeof newCands>();
  for (const x of newCands) perDeck.set(x.c.deckId, [...(perDeck.get(x.c.deckId) ?? []), x]);
  for (const list of perDeck.values()) list.sort((a, b) => a.key - b.key);
  const lists = [...perDeck.entries()].sort((a, b) => (deckOrder.get(a[0]) ?? 0) - (deckOrder.get(b[0]) ?? 0)).map((e) => e[1]);
  const fresh: Card[] = [];
  for (let i = 0; lists.some((l) => i < l.length); i++) for (const l of lists) if (i < l.length && take(l[i].chain, 'newPerDay', usedNew)) fresh.push(l[i].c);

  // the session's order comes from what was opened
  const so = effectiveOptions(d, scopeOwner(scope));
  const ordered = orderReviews(due, so.reviewOrder, deckOrder, day);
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
  if (owner !== 'root' && own.newPerDay !== undefined) bits.push(`${own.newPerDay} new/day`);
  if (own.reviewsPerDay) bits.push(`${own.reviewsPerDay} reviews/day`);
  const today = todayLimits(d, owner);
  if (today.newPerDay !== undefined || today.reviewsPerDay !== undefined)
    bits.push(`today: ${[today.newPerDay !== undefined ? `${today.newPerDay} new` : '', today.reviewsPerDay !== undefined ? (today.reviewsPerDay ? `${today.reviewsPerDay} reviews` : 'all reviews') : ''].filter(Boolean).join(', ')}`);
  if (own.newOrder === 'random') bits.push('new in random order');
  if (own.reviewOrder && own.reviewOrder !== 'due') bits.push(`${own.reviewOrder === 'set' ? 'set by set' : own.reviewOrder}`);
  if (own.direction && own.direction !== 'front') bits.push(own.direction === 'back' ? 'back → front' : 'both ways');
  if (own.types && own.types.length < 4) bits.push(`only ${own.types.join(', ')}`);
  if (own.speak) bits.push({ button: 'read aloud on request', front: 'front read aloud', back: 'back read aloud', both: 'read aloud', off: 'never read aloud' }[own.speak]);
  if (own.speakLang && own.speakLang !== 'auto') bits.push(`spoken as ${own.speakLang}`);
  if (own.pinyin && own.pinyin !== 'off') bits.push(own.pinyin === 'always' ? 'pinyin' : 'pinyin with the answer');
  if (own.method) bits.push(own.method === 'fsrs' ? 'newer schedule (FSRS)' : 'present schedule');
  const sched = (['againMinutes', 'hardMinutes', 'graduatingDays', 'easyDays', 'maxDays', 'intervalPercent', 'spread', 'keepPercent', 'leechLapses', 'newMix'] as StudyKey[]).filter(
    (k) => own[k] !== undefined,
  ).length;
  if (sched) bits.push(`${sched} more`);
  return bits.join(' · ');
}
