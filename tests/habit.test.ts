import { describe, expect, it } from 'vitest';
import { emptyDataset, type Card, type Dataset } from '../src/types';
import { habitEarned as earned, habitLinks, ruleText } from '../src/lib/habit';

/** the one habit of a dataset */
const habitEarned = (d: Dataset, now: number) => earned(d, habitLinks(d.settings)[0], now);

const now = new Date(2026, 11, 29, 15, 0).getTime();
const H = 3_600_000;
const card = (due: number): Card => ({ id: 'c1', deckId: 'd', type: 'basic', front: 'a', back: 'b', createdAt: 0, srs: { due, interval: 3, ease: 2.5, reps: 2, lapses: 0, last: now - H } });
const base = (patch: Partial<Dataset> = {}, any = false): Dataset => {
  const e = emptyDataset();
  return { ...e, decks: [{ id: 'd', title: 'S', folderId: null, color: '', createdAt: 0, updatedAt: 0 }], ...patch, settings: { ...e.settings, reviewHabitId: 'h', ...(any ? { habitCounts: 'any' as const } : {}) } };
};
const reviewed = [{ cardId: 'c1', deckId: 'd', at: now - H, grade: 3 as const }];

describe('habit', () => {
  it('cards: something reviewed today and nothing left, also none coming back in a few minutes', () => {
    expect(habitEarned(base(), now)).toBe(false);
    expect(habitEarned(base({ cards: [card(now + 48 * H)], reviews: reviewed }), now)).toBe(true);
    expect(habitEarned(base({ cards: [card(now - H)], reviews: reviewed }), now)).toBe(false);
    expect(habitEarned(base({ cards: [card(now + 5 * 60_000)], reviews: reviewed }), now)).toBe(false);
    expect(habitEarned(base({ cards: [card(now + 48 * H)], reviews: [{ ...reviewed[0], at: now - 24 * H }] }), now)).toBe(false);
  });

  it('any: a finished quiz, a lecture read or a focus round of today count too, only when chosen', () => {
    const quiz = (answered: number, at = now - H) => ({ quizzes: [{ id: 'r', deckId: '', at, total: 3, correct: 1, answered, cardIds: [] }] });
    const read = (readAt: number) => ({ items: [{ id: 'i', kind: 'note' as const, title: 't', folderId: null, createdAt: 0, updatedAt: 0, readAt }] });
    const focus = (at: number) => ({ focus: [{ id: 'f', at, minutes: 25, title: 't' }] });
    for (const p of [quiz(3), read(now - H), focus(now - H)]) {
      expect(habitEarned(base(p, true), now)).toBe(true);
      expect(habitEarned(base(p), now)).toBe(false);
    }
    for (const p of [quiz(2), quiz(3, now - 24 * H), read(now - 24 * H), focus(now - 24 * H)]) expect(habitEarned(base(p, true), now)).toBe(false);
  });

  it('several habits: a set, today’s work of the projects, one project', () => {
    const d = base({
      cards: [card(now + 48 * H), { ...card(now - H), id: 'c2', deckId: 'e' }],
      decks: [{ id: 'd', title: 'S', folderId: null, color: '', createdAt: 0, updatedAt: 0 }, { id: 'e', title: 'T', folderId: null, color: '', createdAt: 0, updatedAt: 0 }],
      reviews: reviewed,
    });
    // the other set still has a card
    expect(earned(d, { when: 'cards' }, now)).toBe(false);
    expect(earned(d, { when: 'deck', ref: 'd' }, now)).toBe(true);
    expect(earned(d, { when: 'deck', ref: 'e' }, now)).toBe(false);
    const project = (id: string, done?: number) => ({ id, title: id, color: '', folderId: 'f', make: [], auto: false, createdAt: 0, updatedAt: 0, sessions: [{ id: `s${id}`, kind: 'exercise' as const, date: '2026-12-30', done }, { id: `u${id}`, kind: 'lecture' as const, date: '2026-12-28' }] });
    // lectures without slides don't stand in the way; nothing done at all is no work
    expect(earned({ ...d, projects: [project('a', now - H), project('b')] }, { when: 'projects' }, now)).toBe(false);
    expect(earned({ ...d, projects: [project('a', now - H), project('b')] }, { when: 'project', ref: 'a' }, now)).toBe(true);
    expect(earned({ ...d, projects: [project('a', now - H), project('b', now - H)] }, { when: 'projects' }, now)).toBe(true);
    expect(earned({ ...d, projects: [] }, { when: 'projects' }, now)).toBe(false);
  });

  it('keeps the one habit from before, and has none while the link is off', () => {
    const s = base({}, true).settings;
    expect(habitLinks(s)).toEqual([{ id: 'first', habitId: 'h', when: 'any' }]);
    expect(habitLinks({ ...s, habitLinks: [] })).toEqual([]);
    expect(habitLinks({ ...s, calendarLink: false })).toEqual([]);
    expect(ruleText(base(), { id: 'x', habitId: 'h', when: 'deck', ref: 'd' })).toBe('the set “S” is done');
  });
});
