import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { emptyDataset, type Dataset, type Deck } from '../src/types';
import { scopeDoneToday } from '../src/lib/calendarLink';
import { ensureGroupPath } from '../src/lib/supersets';
import { newSrs } from '../src/lib/importers';

const NOW = new Date(2026, 11, 18, 18, 0).getTime();
const HOUR = 3_600_000;
const deck = (id: string, groupId: string | null = null): Deck => ({ id, title: id, folderId: null, color: '#000', createdAt: 0, updatedAt: 0, groupId });

/** two sets in a superset + one on its own, one due card each */
function sample(): Dataset {
  let d = emptyDataset();
  const g = ensureGroupPath(d, 'Uni');
  d = g.d;
  d = { ...d, decks: [deck('a', g.id), deck('b', g.id), deck('c')] };
  d.cards = d.decks.map((k, i) => ({ id: `c-${k.id}`, deckId: k.id, type: 'basic' as const, front: 'q', back: 'a', srs: { ...newSrs(), due: NOW - HOUR, reps: 2, interval: 3, last: NOW - 3 * 24 * HOUR }, createdAt: i }));
  return d;
}
/** review deck k's card now: next due in a week */
function review(d: Dataset, k: string, at = NOW - HOUR / 2): Dataset {
  return {
    ...d,
    cards: d.cards.map((c) => (c.deckId === k ? { ...c, srs: { ...c.srs, due: at + 7 * 24 * HOUR, last: at } } : c)),
    reviews: [...d.reviews, { cardId: `c-${k}`, deckId: k, at, grade: 3 }],
  };
}

describe('flashcard habits: scope done today', () => {
  it('a set is done once it was reviewed today and nothing is left', () => {
    let d = sample();
    expect(scopeDoneToday(d, 'a', NOW)).toBe(false); // due, not reviewed
    d = review(d, 'a');
    expect(scopeDoneToday(d, 'a', NOW)).toBe(true);
    expect(scopeDoneToday(d, 'b', NOW)).toBe(false);
    expect(scopeDoneToday(d, '', NOW)).toBe(false);
    expect(scopeDoneToday(d, 'gone', NOW)).toBe(false);
  });
  it('a superset / all sets need every set below them', () => {
    let d = sample();
    const g = `g:${d.deckGroups[0].id}`;
    d = review(d, 'a');
    expect(scopeDoneToday(d, g, NOW)).toBe(false);
    d = review(d, 'b');
    expect(scopeDoneToday(d, g, NOW)).toBe(true);
    expect(scopeDoneToday(d, '', NOW)).toBe(false);
    d = review(d, 'c');
    expect(scopeDoneToday(d, '', NOW)).toBe(true);
  });
  it('nothing reviewed today = not done, even with nothing due', () => {
    const d = review(sample(), 'a', NOW - 30 * HOUR);
    expect(scopeDoneToday(d, 'a', NOW)).toBe(false);
  });
});

describe('flashcard habits: ticking in MyCalendar', () => {
  let dir = '';
  let file = '';
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'mystudy-cal-'));
    file = join(dir, 'calendar-data.json');
    vi.stubEnv('MYCALENDAR_DATA_FILE', file);
  });
  afterAll(() => {
    vi.unstubAllEnvs();
    rmSync(dir, { recursive: true, force: true });
  });
  it('ticks the linked habits whose scope is done, once, and bumps rev', async () => {
    vi.resetModules();
    const { checkStudyHabits } = await import('../server/calendar');
    const h = (id: string, extra: object) => ({ id, name: id, perDay: 1, kind: 'build', log: {}, ...extra });
    writeFileSync(
      file,
      JSON.stringify({
        rev: 4,
        user: {
          habits: [h('set-a', { study: { scope: 'a', title: 'a' } }), h('all', { study: { scope: '' } }), h('picked', {}), h('other', {}), h('paused', { study: { scope: 'a' }, pausedFrom: '2026-12-01' })],
        },
      }),
    );
    const now = new Date(NOW);
    let d = review(sample(), 'a');
    d = { ...d, settings: { ...d.settings, reviewHabitId: 'picked' } };
    expect(checkStudyHabits(d, now)).toEqual(['set-a']);
    expect(checkStudyHabits(d, now)).toEqual([]); // already ticked: no second write
    d = review(review(d, 'b'), 'c');
    expect(checkStudyHabits(d, now)).toEqual(['all', 'picked']);
    const cal = JSON.parse(readFileSync(file, 'utf8'));
    expect(cal.rev).toBe(6);
    const log = Object.fromEntries(cal.user.habits.map((x: { id: string; log: Record<string, number> }) => [x.id, x.log['2026-12-18'] ?? 0]));
    expect(log).toEqual({ 'set-a': 1, all: 1, picked: 1, other: 0, paused: 0 });
  });
});
