import { describe, expect, it } from 'vitest';
import { emptyDataset, type Card, type Dataset } from '../src/types';
import { daysTo, isOffKey, resetCards, reviewIn, setCardsOff } from '../src/lib/cardActions';
import { newSrs } from '../src/lib/importers';
import { isDue, isNew } from '../src/lib/srs';
import { studyQueue } from '../src/lib/studyOptions';

const NOW = new Date('2027-01-01T10:00:00').getTime();
const card: Card = { id: 'c', deckId: 'k', type: 'basic', front: 'q', back: 'a', srs: newSrs(), createdAt: 0 };
const data: Dataset = { ...emptyDataset(), decks: [{ id: 'k', title: 'k', folderId: null, color: '#000', createdAt: 0, updatedAt: 0 }], cards: [card] };

describe('card options', () => {
  it('a card out of rotation is not asked until it is put back', () => {
    const off = setCardsOff(data, ['c'], true);
    expect(studyQueue(off, 'k', NOW)).toHaveLength(0);
    expect(studyQueue(setCardsOff(off, ['c'], false), 'k', NOW)).toHaveLength(1);
  });
  it('sets the next review and starts over', () => {
    const c = reviewIn(data, ['c'], 3, NOW).cards[0];
    expect(isNew(c)).toBe(false);
    expect(isDue(c, new Date('2027-01-03T12:00:00').getTime())).toBe(false);
    expect(isDue(c, new Date('2027-01-04T04:00:00').getTime())).toBe(true);
    expect(isDue(reviewIn(data, ['c'], 0, NOW).cards[0], NOW)).toBe(true);
    expect(daysTo('2027-01-04', NOW)).toBe(3);
    expect(daysTo('2026-12-01', NOW)).toBe(0);
    expect(isNew(resetCards(reviewIn(data, ['c'], 3, NOW), ['c']).cards[0])).toBe(true);
  });
  it('knows ⇧@ on German and US keyboards', () => {
    const k = { key: '', code: '', shiftKey: false, altKey: false, ctrlKey: false, metaKey: false };
    expect(isOffKey({ ...k, key: '@', code: 'KeyL', altKey: true })).toBe(true);
    expect(isOffKey({ ...k, key: '"', code: 'Digit2', shiftKey: true })).toBe(true);
    expect(isOffKey({ ...k, key: '2', code: 'Digit2' })).toBe(false);
    expect(isOffKey({ ...k, key: '@', metaKey: true })).toBe(false);
  });
});
