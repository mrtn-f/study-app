import { describe, expect, it } from 'vitest';
import { emptyDataset, type Card, type Dataset, type Deck } from '../src/types';
import { ensureGroupPath } from '../src/lib/supersets';
import { newSrs } from '../src/lib/importers';
import { NO_LIMIT, askedSide, dropDefaults, dropUsualToday, ownOptions, setTodayLimits, todayLimits, effectiveOptions, optionsSummary, resetOptions, resolveOption, sanitizeOptions, setOptions, studyQueue } from '../src/lib/studyOptions';
import { isDue, schedule } from '../src/lib/srs';
import { DAY, startOfDay, studyDayStart } from '../src/lib/ids';

const NOW = new Date('2026-12-18T10:00:00').getTime();
const deck = (id: string, groupId: string | null): Deck => ({ id, title: id, folderId: null, color: '#000', createdAt: 0, updatedAt: 0, groupId });
const fresh = (id: string, deckId: string, i: number, type: Card['type'] = 'basic'): Card => ({ id, deckId, type, front: `f ${id}`, back: `b ${id}`, srs: newSrs(), createdAt: i });
const due = (id: string, deckId: string, dueAt: number, ease = 2.5, lapses = 0): Card => ({
  id,
  deckId,
  type: 'basic',
  front: id,
  back: id,
  srs: { due: dueAt, interval: 3, ease, reps: 3, lapses, last: dueAt - 3 * DAY },
  createdAt: 0,
});

/** Uni › Alg (a1, a2), top-level t; 10 new cards in each set */
function sample(): { d: Dataset; uni: string; alg: string } {
  let d = emptyDataset();
  const r = ensureGroupPath(d, 'Uni / Alg');
  d = r.d;
  const uni = d.deckGroups.find((g) => g.title === 'Uni')!.id;
  d = { ...d, decks: [deck('a1', r.id), deck('a2', r.id), deck('t', null)] };
  d.cards = d.decks.flatMap((k) => Array.from({ length: 10 }, (_, i) => fresh(`${k.id}-${i}`, k.id, i)));
  return { d, uni, alg: r.id! };
}

/** n more new cards in every set */
const more = (d: Dataset, n: number): Dataset => ({ ...d, cards: [...d.cards, ...d.decks.flatMap((k) => Array.from({ length: n }, (_, i) => fresh(`${k.id}-m${i}`, k.id, 100 + i)))] });
/** cards per set in a queue */
const count = (q: Card[]): Record<string, number> => q.reduce((m, c) => ({ ...m, [c.deckId]: (m[c.deckId] ?? 0) + 1 }), {} as Record<string, number>);
/** these new cards were learned today */
const learn = (d: Dataset, ids: string[]): Dataset => {
  const set = new Set(ids);
  const cards = d.cards.filter((c) => set.has(c.id));
  return {
    ...d,
    reviews: [...d.reviews, ...cards.map((c, i) => ({ cardId: c.id, deckId: c.deckId, at: studyDayStart(NOW) + 1000 + i, grade: 3 as const }))],
    cards: d.cards.map((c) => (set.has(c.id) ? { ...c, srs: schedule(c.srs, 3, NOW) } : c)),
  };
};

describe('review options', () => {
  it('inherit from the nearest level that sets them', () => {
    let { d, uni } = sample();
    expect(resolveOption(d, 'a1', 'newOrder')).toEqual({ value: 'added', from: '' });
    d = setOptions(d, 'root', { newOrder: 'random' });
    expect(resolveOption(d, 'a1', 'newOrder')).toEqual({ value: 'random', from: 'root' });
    d = setOptions(d, `g:${uni}`, { newOrder: 'added', direction: 'back' });
    expect(resolveOption(d, 'a1', 'newOrder').from).toBe(`g:${uni}`);
    expect(effectiveOptions(d, 't').newOrder).toBe('random');
    d = setOptions(d, 'a1', { direction: 'front' });
    expect(effectiveOptions(d, 'a1').direction).toBe('front');
    expect(effectiveOptions(d, 'a2').direction).toBe('back');
    d = resetOptions(d, 'a1');
    expect(d.decks.find((k) => k.id === 'a1')!.study).toBeUndefined();
    expect(optionsSummary(d, `g:${uni}`)).toContain('back → front');
  });

  it('every set gets the general limit unless it sets its own; "–" = no limit', () => {
    let { d } = sample();
    d = more(d, 10); // 20 new cards in every set
    expect(studyQueue(d, '', NOW)).toHaveLength(30); // 10 from each set
    expect(studyQueue(d, 't', NOW)).toHaveLength(10);
    d = setOptions(d, 'root', { newPerDay: 5 });
    expect(studyQueue(d, '', NOW)).toHaveLength(15);
    d = setOptions(d, 'a1', { newPerDay: 12 });
    expect(count(studyQueue(d, '', NOW))).toEqual({ a1: 12, a2: 5, t: 5 });
    d = setOptions(d, 'a1', { newPerDay: NO_LIMIT });
    expect(studyQueue(d, 'a1', NOW)).toHaveLength(20);
    d = setOptions(d, 'root', sanitizeOptions({ newPerDay: '–' }));
    expect(studyQueue(d, '', NOW)).toHaveLength(60);
  });

  it('a superset below its sets samples them within their limits', () => {
    let { d, alg, uni } = sample();
    d = more(d, 10);
    d = setOptions(d, `g:${alg}`, { newPerDay: 6 });
    const q = count(studyQueue(d, `g:${alg}`, NOW));
    expect((q.a1 ?? 0) + (q.a2 ?? 0)).toBe(6);
    expect(q.a1 ?? 0).toBeLessThanOrEqual(6);
    // the same sample again (it holds for the day)
    expect(count(studyQueue(d, `g:${alg}`, NOW))).toEqual(q);
    // Review all (and a selection) take every active set up to its own limit: no superset caps them
    expect(count(studyQueue(d, '', NOW))).toEqual({ a1: 10, a2: 10, t: 10 });
    expect(count(studyQueue(setOptions(d, `g:${uni}`, { newPerDay: 3, reviewsPerDay: 3 }), '', NOW))).toEqual({ a1: 10, a2: 10, t: 10 });
    // a set opened on its own uses only its own limit; after the superset's review it has what's left of it
    expect(studyQueue(d, 'a1', NOW)).toHaveLength(10);
    const done = learn(d, studyQueue(d, `g:${alg}`, NOW).map((c) => c.id));
    expect(studyQueue(done, `g:${alg}`, NOW)).toHaveLength(0);
    expect(studyQueue(done, 'a1', NOW)).toHaveLength(10 - (q.a1 ?? 0));
    expect(studyQueue(done, 'a2', NOW)).toHaveLength(10 - (q.a2 ?? 0));
    // supersets above the one opened don't cap it
    expect(studyQueue(setOptions(d, `g:${uni}`, { newPerDay: 2 }), `g:${alg}`, NOW)).toHaveLength(6);
    // a set that runs out leaves the rest to the others
    const e = { ...d, cards: d.cards.filter((c) => c.deckId !== 'a1' || c.id === 'a1-0') };
    expect(count(studyQueue(e, `g:${alg}`, NOW))).toEqual({ a1: 1, a2: 5 });
    // a set's own limit still holds below the superset's
    const f = setOptions(setOptions(d, 'a1', { newPerDay: 1 }), `g:${alg}`, { newPerDay: 8 });
    expect(count(studyQueue(f, `g:${alg}`, NOW))).toEqual({ a1: 1, a2: 7 });
    // a superset above caps the supersets inside it
    const g = setOptions(d, `g:${uni}`, { newPerDay: 3 });
    expect(studyQueue(g, `g:${uni}`, NOW)).toHaveLength(3);
    // what was learned today counts
    const h = learn(d, ['a2-0', 'a2-1', 'a2-2', 'a2-3']);
    expect(studyQueue(h, `g:${alg}`, NOW)).toHaveLength(2);
  });

  it('a superset above its sets lets random sets go past their limits', () => {
    let { d, alg } = sample();
    d = more(d, 10);
    d = setOptions(d, `g:${alg}`, { newPerDay: 30 });
    const q = count(studyQueue(d, `g:${alg}`, NOW));
    expect(q.a1 + q.a2).toBe(30);
    expect(Math.min(q.a1, q.a2)).toBeGreaterThanOrEqual(10);
    // never more than there is
    d = setOptions(d, `g:${alg}`, { newPerDay: 99 });
    expect(studyQueue(d, `g:${alg}`, NOW)).toHaveLength(40);
  });

  it('reviews follow the same rules', () => {
    let { d, alg } = sample();
    d = setOptions(d, 'root', { newPerDay: 0 });
    d = { ...d, cards: [...d.cards, ...['a1', 'a2'].flatMap((k) => [0, 1, 2].map((i) => due(`${k}-r${i}`, k, NOW - (i + 1) * DAY)))] };
    expect(studyQueue(d, `g:${alg}`, NOW)).toHaveLength(6); // no review limit by default
    d = setOptions(d, `g:${alg}`, { reviewsPerDay: 2 });
    expect(studyQueue(d, `g:${alg}`, NOW)).toHaveLength(2);
    d = setOptions(d, 'root', { reviewsPerDay: 1 });
    d = setOptions(d, `g:${alg}`, { reviewsPerDay: 4 });
    const q = count(studyQueue(d, `g:${alg}`, NOW));
    expect(q.a1 + q.a2).toBe(4);
    expect(Math.min(q.a1, q.a2)).toBeGreaterThanOrEqual(1);
    // each set takes its oldest due first
    expect(studyQueue(setOptions(d, `g:${alg}`, { reviewsPerDay: undefined }), 'a1', NOW).map((c) => c.id)).toEqual(['a1-r2']);
  });

  it('raising a limit after the day\'s cards are done adds the difference', async () => {
    const { setTodayLimits } = await import('../src/lib/studyOptions');
    let { d } = sample();
    d = { ...d, cards: [...d.cards, ...Array.from({ length: 60 }, (_, i) => fresh(`x-${i}`, 't', 100 + i))] };
    d = learn(d, d.cards.filter((c) => c.deckId === 't').slice(0, 20).map((c) => c.id));
    expect(studyQueue(d, 't', NOW)).toHaveLength(0);
    // 50 for today only → 30 more
    expect(studyQueue(setTodayLimits(d, 't', { newPerDay: 50 }, NOW), 't', NOW)).toHaveLength(30);
    expect(studyQueue(setOptions(d, 't', { newPerDay: 50 }), 't', NOW)).toHaveLength(30);
    expect(studyQueue(setTodayLimits(d, 'root', { newPerDay: 25 }, NOW), 't', NOW)).toHaveLength(5);
  });

  it('review limits, order, types and leeches', () => {
    let { d } = sample();
    d = setOptions(d, 't', { newPerDay: 0 });
    d = {
      ...d,
      cards: [...d.cards, due('old', 't', NOW - 5 * DAY, 2.5), due('hard', 't', NOW - DAY, 1.3), due('leech', 't', NOW - 2 * DAY, 2.5, 5), { ...fresh('gap', 't', 99, 'gap'), srs: { ...due('x', 't', NOW - DAY).srs } }],
    };
    expect(studyQueue(d, 't', NOW).map((c) => c.id)).toEqual(['old', 'leech', 'hard', 'gap']);
    d = setOptions(d, 't', { reviewOrder: 'hardest', leechLapses: 4, types: ['basic'] });
    expect(studyQueue(d, 't', NOW).map((c) => c.id)).toEqual(['hard', 'old']);
    d = setOptions(d, 't', { reviewsPerDay: 1 });
    expect(studyQueue(d, 't', NOW).map((c) => c.id)).toEqual(['old']);
  });

  it('new cards after, before or mixed into the reviews', () => {
    let { d } = sample();
    d = { ...d, cards: [...d.cards, due('r1', 't', NOW - DAY), due('r2', 't', NOW - DAY + 1)] };
    d = setOptions(d, 't', { newPerDay: 2 });
    const ids = () => studyQueue(d, 't', NOW).map((c) => c.id);
    expect(ids()).toEqual(['r1', 'r2', 't-0', 't-1']);
    d = setOptions(d, 't', { newMix: 'before' });
    expect(ids()).toEqual(['t-0', 't-1', 'r1', 'r2']);
    d = setOptions(d, 't', { newMix: 'mixed' });
    expect(ids()).toEqual(['r1', 't-0', 'r2', 't-1']);
    d = setOptions(d, 't', { newOrder: 'random', newMix: 'after' });
    expect(ids().slice(2).sort()).toHaveLength(2);
  });

  it('timing and direction', () => {
    let { d } = sample();
    const o = { againMinutes: 5, graduatingDays: 2, easyDays: 6, maxDays: 10, intervalPercent: 50 };
    expect(schedule(newSrs(), 1, NOW, o).due - NOW).toBe(5 * 60_000);
    expect(schedule(newSrs(), 3, NOW, o).interval).toBe(2);
    expect(schedule(newSrs(), 4, NOW, o).interval).toBe(6);
    const long = { due: NOW, interval: 30, ease: 2.5, reps: 5, lapses: 0, last: NOW - 30 * DAY };
    expect(schedule(long, 3, NOW, o).interval).toBe(10);
    expect(schedule(long, 3, NOW, { intervalPercent: 50 }).interval).toBe(37.5);
    const card = d.cards[0];
    expect(askedSide(d, card).front).toBe(card.front);
    d = setOptions(d, card.deckId, { direction: 'back' });
    expect(askedSide(d, card)).toMatchObject({ front: card.back, back: card.front });
  });

  it('sanitizes values', () => {
    expect(sanitizeOptions({ newPerDay: '–', reviewsPerDay: -5 })).toEqual({ newPerDay: -1, reviewsPerDay: -1 });
    expect(sanitizeOptions({ newPerDay: -3, intervalPercent: 1000, newOrder: 'nope', types: ['basic', 'x', 'basic'] })).toEqual({ newPerDay: -1, intervalPercent: 300, types: ['basic'] });
  });
});

describe('daily limits for today only', () => {
  it('replace the usual limits today and stop counting tomorrow', async () => {
    const { setTodayLimits, todayLimits } = await import('../src/lib/studyOptions');
    let { d } = sample();
    d = setOptions(d, 'a1', { newPerDay: 3 });
    expect(studyQueue(d, 'a1', NOW)).toHaveLength(3);
    d = setTodayLimits(d, 'a1', { newPerDay: 7 }, NOW);
    expect(todayLimits(d, 'a1', NOW)).toEqual({ newPerDay: 7 });
    expect(studyQueue(d, 'a1', NOW)).toHaveLength(7);
    // the usual limit is untouched and holds again tomorrow
    expect(effectiveOptions(d, 'a1').newPerDay).toBe(3);
    expect(todayLimits(d, 'a1', NOW + DAY)).toEqual({});
    expect(studyQueue(d, 'a1', NOW + DAY)).toHaveLength(3);
    // removing today's change
    d = setTodayLimits(d, 'a1', { newPerDay: undefined }, NOW);
    expect(d.decks.find((k) => k.id === 'a1')!.studyToday).toBeUndefined();
    expect(studyQueue(d, 'a1', NOW)).toHaveLength(3);
  });

  it('work on All sets and supersets, and 0 reviews today = no limit', async () => {
    const { setTodayLimits } = await import('../src/lib/studyOptions');
    let { d, uni } = sample();
    d = setTodayLimits(d, 'root', { newPerDay: 3 }, NOW);
    expect(studyQueue(d, '', NOW)).toHaveLength(9);
    expect(studyQueue(d, '', NOW + DAY)).toHaveLength(30);
    d = setTodayLimits(d, `g:${uni}`, { newPerDay: 4 }, NOW);
    expect(studyQueue(d, `g:${uni}`, NOW)).toHaveLength(4);
    let e = { ...d, cards: [due('r1', 'a1', NOW - DAY), due('r2', 'a1', NOW - DAY), due('r3', 'a1', NOW - DAY)] };
    e = setOptions(e, 'a1', { reviewsPerDay: 1 });
    expect(studyQueue(e, 'a1', NOW)).toHaveLength(1);
    e = setTodayLimits(e, 'a1', { reviewsPerDay: 0 }, NOW);
    expect(studyQueue(e, 'a1', NOW)).toHaveLength(3);
    // a leftover from yesterday is replaced, not merged
    e = setTodayLimits(e, 'a1', { newPerDay: 2 }, NOW + DAY);
    expect(e.decks.find((k) => k.id === 'a1')!.studyToday).toEqual({ day: Math.floor(startOfDay(NOW + DAY) / DAY), newPerDay: 2 });
    // reset clears today's change too
    e = resetOptions(e, 'a1');
    expect(e.decks.find((k) => k.id === 'a1')!.studyToday).toBeUndefined();
  });
});

describe('flashcard days start at 3 am', () => {
  const at = (s: string) => new Date(s).getTime();
  it('a card done at 11 pm or 1 am is due again from 3 am of its day', () => {
    for (const done of ['2026-12-18T23:00:00', '2026-12-19T01:00:00']) {
      const srs = schedule(newSrs(), 3, at(done));
      const card = { ...fresh('c', 't', 0), srs };
      expect(isDue(card, at('2026-12-19T02:59:00'))).toBe(false);
      expect(isDue(card, at('2026-12-19T03:00:00'))).toBe(true);
    }
  });
  it('cards saved with the old 4 am time are due from 3 am too', () => {
    const card = due('c', 't', at('2026-12-19T04:00:00'));
    expect(isDue(card, at('2026-12-19T03:00:00'))).toBe(true);
    expect(isDue(card, at('2026-12-19T02:00:00'))).toBe(false);
  });
});

describe('choosing the default again removes the level’s own value', () => {
  it('drops values equal to what the level would inherit', () => {
    const { d: d0, alg } = sample();
    const set = 'a1';
    // a set that picks Random, then As added again (the inherited value)
    let d = setOptions(d0, set, dropDefaults(d0, set, { newOrder: 'random' }));
    expect(ownOptions(d, set).newOrder).toBe('random');
    d = setOptions(d, set, dropDefaults(d, set, { newOrder: 'added' }));
    expect(ownOptions(d, set).newOrder).toBeUndefined();
    // inherited from the superset: picking the superset's value again is no value of its own
    d = setOptions(d, `g:${alg}`, { reviewOrder: 'hardest' });
    d = setOptions(d, set, dropDefaults(d, set, { reviewOrder: 'random' }));
    d = setOptions(d, set, dropDefaults(d, set, { reviewOrder: 'hardest' }));
    expect(ownOptions(d, set).reviewOrder).toBeUndefined();
    // lists in another order are the same
    d = setOptions(d, set, dropDefaults(d, set, { types: ['tf', 'gap', 'mc', 'basic'] }));
    expect(ownOptions(d, set).types).toBeUndefined();
  });

  it('limits: a set typing the general limit, root going back to 10, "no limit" spelled either way', () => {
    const { d: d0, uni } = sample();
    const set = 'a1';
    let d = setOptions(d0, set, dropDefaults(d0, set, { newPerDay: 15 }));
    expect(ownOptions(d, set).newPerDay).toBe(15);
    d = setOptions(d, set, dropDefaults(d, set, { newPerDay: 10 }));
    expect(ownOptions(d, set).newPerDay).toBeUndefined();
    // reviews: 0 and -1 both mean no limit, the default
    d = setOptions(d, set, dropDefaults(d, set, { reviewsPerDay: NO_LIMIT }));
    expect(ownOptions(d, set).reviewsPerDay).toBeUndefined();
    d = setOptions(d, 'root', dropDefaults(d, 'root', { newPerDay: 20 }));
    d = setOptions(d, 'root', dropDefaults(d, 'root', { newPerDay: 10 }));
    expect(ownOptions(d, 'root').newPerDay).toBe(10); // root always keeps a number; the window shows no ↺ for 10
    // a superset's limit stays its own even when it equals what its sets add up to
    const g = `g:${uni}`;
    d = setOptions(d, g, dropDefaults(d, g, { newPerDay: 20 }));
    expect(ownOptions(d, g).newPerDay).toBe(20);
  });

  it('today only: the usual limit again is no change for today', () => {
    const { d: d0 } = sample();
    const set = 'a1';
    let d = setTodayLimits(d0, set, dropUsualToday(d0, set, { newPerDay: 25 }, NOW), NOW);
    expect(todayLimits(d, set, NOW).newPerDay).toBe(25);
    d = setTodayLimits(d, set, dropUsualToday(d, set, { newPerDay: 10 }, NOW), NOW);
    expect(todayLimits(d, set, NOW).newPerDay).toBeUndefined();
  });
});
