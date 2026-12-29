import { describe, expect, it } from 'vitest';
import { emptyDataset, type Card, type Dataset } from '../src/types';
import { newSrs } from '../src/lib/importers';
import { bringBack, dueTomorrow, setAside, slipping, summary } from '../src/lib/reviewEnd';
import { setOptions, studyQueue } from '../src/lib/studyOptions';

const DAY = 86_400_000;
const NOON = new Date(2026, 11, 29, 12).getTime();
const card = (id: string, srs: Partial<Card['srs']> = {}, extra: Partial<Card> = {}): Card => ({ id, deckId: 'k', type: 'basic', front: id, back: 'a', srs: { ...newSrs(), ...srs }, createdAt: 0, ...extra });
const data = (cards: Card[]): Dataset => ({ ...emptyDataset(), decks: [{ id: 'k', title: 'Set', folderId: null, color: '#000', createdAt: 0, updatedAt: 0 }], cards });

describe('the end of a review', () => {
  it('counts each card once by its first answer and leaves out long pauses', () => {
    const s = summary([{ card: 'a', grade: 1, at: 10_000 }, { card: 'b', grade: 3, at: 70_000 }, { card: 'a', grade: 3, at: 70_000 + 3_600_000 }], 0);
    expect(s).toEqual({ cards: 2, minutes: 3, by: [1, 0, 1, 0], hard: ['a'] });
  });
  it('tells what is due tomorrow without what is left over today', () => {
    const r = { reps: 3, interval: 5, last: NOON - 5 * DAY };
    expect(dueTomorrow(data([card('today', { ...r, due: NOON - 1 }), card('tomorrow', { ...r, due: NOON + DAY }), card('later', { ...r, due: NOON + 4 * DAY }), card('new')]), 'k', NOON)).toBe(1);
  });
  it('names the cards that keep slipping, the worst first', () => {
    const d = data([card('a', { lapses: 4 }), card('b', { lapses: 7 }), card('c', { lapses: 3 }), card('d', { lapses: 9 })]);
    expect(slipping(d, ['a', 'b', 'c']).map((c) => c.id)).toEqual(['b', 'a']);
  });
  it('lists cards set aside and brings them back into the reviews', () => {
    const d = setOptions(data([card('a', { lapses: 8, reps: 5, interval: 1, last: NOON - 2 * DAY, due: NOON - DAY }), card('b')]), 'root', { leechLapses: 8 });
    expect(setAside(d)).toHaveLength(1);
    expect(studyQueue(d, 'k', NOON).map((c) => c.id)).not.toContain('a');
    const e = bringBack(d, ['a']);
    expect(setAside(e)).toEqual([]);
    expect(studyQueue(e, 'k', NOON).map((c) => c.id)).toContain('a');
  });
});
