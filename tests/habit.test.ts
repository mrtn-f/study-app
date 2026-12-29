import { describe, expect, it } from 'vitest';
import { emptyDataset, type Card, type Dataset } from '../src/types';
import { habitEarned } from '../src/lib/habit';

const now = new Date(2026, 11, 29, 15, 0).getTime();
const H = 3_600_000;
const card = (due: number): Card => ({ id: 'c1', deckId: 'd', type: 'basic', front: 'a', back: 'b', createdAt: 0, srs: { due, interval: 3, ease: 2.5, reps: 2, lapses: 0, last: now - H } });
const base = (patch: Partial<Dataset> = {}, any = false): Dataset => {
  const e = emptyDataset();
  return { ...e, decks: [{ id: 'd', title: 'S', folderId: null, color: '', createdAt: 0, updatedAt: 0 }], ...patch, settings: { ...e.settings, ...(any ? { habitCounts: 'any' as const } : {}) } };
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
});
