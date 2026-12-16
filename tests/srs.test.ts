import { describe, expect, it } from 'vitest';
import { dueQueue, previewLabel, schedule } from '../src/lib/srs';
import { newSrs } from '../src/lib/importers';
import type { Card } from '../src/types';

const NOW = new Date('2026-12-16T10:00:00').getTime();

describe('schedule', () => {
  it('keeps new cards in learning steps', () => {
    expect(previewLabel(newSrs(), 1, NOW)).toBe('1 min');
    expect(previewLabel(newSrs(), 2, NOW)).toBe('8 min');
    expect(previewLabel(newSrs(), 3, NOW)).toBe('1 day');
    expect(previewLabel(newSrs(), 4, NOW)).toBe('4 days');
  });
  it('grows intervals and resets on a lapse', () => {
    let s = schedule(newSrs(), 3, NOW);
    s = schedule(s, 3, NOW);
    expect(s.interval).toBe(3);
    s = schedule(s, 3, NOW);
    expect(s.interval).toBeGreaterThan(6);
    const lapsed = schedule(s, 1, NOW);
    expect(lapsed).toMatchObject({ reps: 0, interval: 0, lapses: 1 });
    expect(lapsed.ease).toBeLessThan(s.ease);
  });
});

describe('dueQueue', () => {
  const card = (id: string, srs: Card['srs'], createdAt = 0): Card => ({ id, deckId: 'd', type: 'basic', front: id, srs, createdAt });
  it('puts due cards first, then a limited number of new ones', () => {
    const cards = [
      card('new1', newSrs(), 1),
      card('later', { ...newSrs(), reps: 2, due: NOW + 1e9, last: 1 }),
      card('due', { ...newSrs(), reps: 2, due: NOW - 1, last: 1 }),
      card('new2', newSrs(), 2),
    ];
    expect(dueQueue(cards, 1, NOW).map((c) => c.id)).toEqual(['due', 'new1']);
  });
});
