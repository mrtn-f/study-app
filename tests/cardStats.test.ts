import { describe, expect, it } from 'vitest';
import { emptyDataset, type Card, type Dataset, type ReviewLog } from '../src/types';
import { cardStats, dayPlus, rate } from '../src/lib/cardStats';
import { startOfDay } from '../src/lib/ids';

const now = new Date(2026, 11, 24, 15).getTime(); // a Thursday
const t0 = startOfDay(now);
const at = (days: number, h = 10) => dayPlus(t0, days) + h * 3_600_000;
const card = (id: string, deckId: string, srs: Partial<Card['srs']>): Card => ({ id, deckId, type: 'basic', front: id, createdAt: 0, srs: { due: 0, interval: 0, ease: 2.5, reps: 0, lapses: 0, ...srs } });
const log = (cardId: string, days: number, grade: ReviewLog['grade'], h?: number): ReviewLog => ({ cardId, deckId: 'k', at: at(days, h), grade });
const data = (cards: Card[], reviews: ReviewLog[]): Dataset => ({
  ...emptyDataset(),
  decks: ['k', 'off'].map((id) => ({ id, title: id, folderId: null, color: '#000', createdAt: 0, updatedAt: 0, inactive: id === 'off' })),
  cards,
  reviews,
});

describe('flashcard stats', () => {
  it('counts only the first answer of a day to a card seen before as remembered or not', () => {
    const s = cardStats(data([card('a', 'k', { last: 1 })], [log('a', -3, 1), log('a', -3, 3), log('a', -1, 1), log('a', -1, 3), log('a', 0, 3)]), '', now);
    expect(s.recall).toEqual({ asked: 2, right: 1 });
    expect(rate(s.sets[0].recall)).toBe(0.5);
    expect(s.today).toBe(1);
    expect(s.days.at(-2)).toMatchObject({ answers: 2, asked: 1, right: 0 });
  });
  it('keeps the streak until today is over', () => {
    const run = (...d: number[]) => cardStats(data([], d.map((x) => log('x', x, 3))), '', now);
    expect(run(-1, -2, -3)).toMatchObject({ streak: 3, best: 3 });
    expect(run(-9, -8, -7, -6, -1, 0)).toMatchObject({ streak: 2, best: 4 });
    expect(run(-2)).toMatchObject({ streak: 0, best: 1 });
  });
  it('sorts cards by how well they sit and looks ahead (inactive sets wait)', () => {
    const s = cardStats(
      data([card('n', 'k', {}), card('l', 'k', { last: 1, due: at(-2) }), card('y', 'k', { last: 1, interval: 5, due: at(2) }), card('m', 'k', { last: 1, interval: 30, due: at(40) }), card('o', 'off', { last: 1, interval: 5, due: at(2) })], []),
      '',
      now,
    );
    expect(s.stages).toEqual({ new: 1, learning: 1, young: 2, learned: 1 });
    expect(s.ahead.slice(0, 3).map((a) => a.cards)).toEqual([1, 0, 1]);
    expect(s.days.length).toBe(25 * 7 + 4);
    expect(s.weeks.length).toBe(12);
  });
});
