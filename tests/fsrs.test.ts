import { describe, expect, it } from 'vitest';
import { chance, compareSchedules, daysUntil, fsrsDays, memoryOf, remember, testText, type Memory } from '../src/lib/fsrs';
import { newSrs } from '../src/lib/importers';
import { spreadDays, type Grade } from '../src/lib/srs';
import { cardLabel, scheduleCard, sanitizeOptions } from '../src/lib/studyOptions';

import { studyDay } from '../src/lib/ids';
import { emptyDataset, type Card, type Dataset, type ReviewLog } from '../src/types';

const DAY = 86_400_000;
const NOW = new Date('2026-12-16T10:00:00').getTime();
const card = (id: string, srs = {}): Card => ({ id, deckId: 'd', type: 'basic', front: id, back: 'a', srs: { ...newSrs(), ...srs }, createdAt: 0 });
const lib = (cards: Card[], reviews: ReviewLog[] = [], study = {}): Dataset => ({
  ...emptyDataset(),
  decks: [{ id: 'd', title: 'Set', folderId: null, color: '#888', createdAt: 0, updatedAt: 0, study }] as Dataset['decks'],
  cards,
  reviews,
});

describe('fsrs memory', () => {
  // the reference numbers come from ts-fsrs 5 (FSRS.next_state, default weights): [grade, days since the last answer] …
  it('matches the reference implementation', () => {
    const run = (steps: [Grade, number][]) => steps.reduce<Memory | null>((m, [g, t]) => remember(m, g, t), null)!;
    for (const [steps, s, d] of REFERENCE) {
      const m = run(steps);
      expect(m.stability).toBeCloseTo(s, 3);
      expect(m.difficulty).toBeCloseTo(d, 4);
    }
  });
  it('stability is the time until 90 %', () => {
    expect(chance(12, 12)).toBeCloseTo(0.9);
    expect(daysUntil(12, 0.9)).toBeCloseTo(12);
    expect(daysUntil(12, 0.8)).toBeGreaterThan(20);
  });
  it('a card known from before (Anki) starts from its interval, not from zero', () => {
    const s = { ...newSrs(), reps: 7, interval: 100, last: NOW - 100 * DAY };
    expect(memoryOf(s, [])!.stability).toBeCloseTo(100);
    const once: ReviewLog[] = [{ cardId: 'a', deckId: 'd', at: NOW - 100 * DAY, grade: 3 }];
    expect(memoryOf(s, once)!.stability).toBeCloseTo(100);
    expect(fsrsDays(s, once, 3, NOW, 0.9)).toBeGreaterThan(150);
    expect(memoryOf(newSrs(), [])).toBeNull();
  });
});

describe('scheduling with it', () => {
  const log = (at: number, grade: Grade): ReviewLog => ({ cardId: 'a', deckId: 'd', at, grade });
  it('is off unless chosen, and the answers stay in order', () => {
    const c = card('a', { reps: 3, interval: 6, last: NOW - 6 * DAY });
    const r = [log(NOW - 9 * DAY, 3), log(NOW - 8 * DAY, 3), log(NOW - 6 * DAY, 3)];
    expect(scheduleCard(lib([c], r, { spread: false }), c, 3, NOW).interval).toBe(15);
    const d = lib([c], r, { method: 'fsrs', spread: false });
    const [h, g, e] = ([2, 3, 4] as Grade[]).map((x) => scheduleCard(d, c, x, NOW).interval);
    expect(h).toBeLessThan(g);
    expect(g).toBeLessThan(e);
    expect(scheduleCard(d, c, 1, NOW).interval).toBe(0);
    // remembering less often = longer waits
    expect(scheduleCard(lib([c], r, { method: 'fsrs', spread: false, keepPercent: 80 }), c, 3, NOW).interval).toBeGreaterThan(g);
    expect(scheduleCard(lib([c], r, { method: 'fsrs', spread: false, maxDays: 9 }), c, 4, NOW).interval).toBe(9);
  });
  it('a new card keeps its learning minutes', () => {
    const d = lib([card('a')], [], { method: 'fsrs' });
    expect(cardLabel(d, d.cards[0], 1, NOW)).toBe('1 min');
    expect(cardLabel(d, d.cards[0], 2, NOW)).toBe('8 min');
    expect(cardLabel(d, d.cards[0], 3, NOW)).toMatch(/day/);
  });
  it('options are checked', () => {
    expect(sanitizeOptions({ method: 'magic', keepPercent: 500, spread: 'yes' })).toEqual({ keepPercent: 97 });
  });
});

describe('spreading due dates', () => {
  it('cards learned together come back on different days', () => {
    const cards = Array.from({ length: 200 }, (_, i) => card(`c${i}`, { reps: 4, interval: 12, last: NOW - 12 * DAY }));
    const days = (spread: boolean) => {
      const d = lib(cards, [], { spread });
      const m = new Map<number, number>();
      for (const c of cards) {
        const day = studyDay(scheduleCard(d, c, 3, NOW).due);
        m.set(day, (m.get(day) ?? 0) + 1);
      }
      return m;
    };
    expect(days(false).size).toBe(1);
    const on = days(true);
    expect(on.size).toBeGreaterThanOrEqual(6);
    expect(Math.max(...on.values())).toBeLessThan(60);
    // the same length on average
    const mean = [...on].reduce((n, [day, k]) => n + ((day - studyDay(NOW)) / DAY) * k, 0) / 200;
    expect(Math.abs(mean - 30)).toBeLessThan(0.6);
  });
  it('is a few percent, keeps the order of the answers and the limits', () => {
    for (const luck of [0, 0.3, 0.7, 0.999]) {
      expect(spreadDays(1, luck)).toBe(1);
      expect(spreadDays(2, luck)).toBe(2);
      expect(Math.abs(spreadDays(100, luck) - 100)).toBeLessThanOrEqual(7);
      expect(spreadDays(100, luck, 0, 100)).toBeLessThanOrEqual(100);
      expect(spreadDays(12, luck, 11)).toBeGreaterThan(11);
      expect(spreadDays(12, luck)).toBeLessThanOrEqual(spreadDays(30, luck));
    }
  });
  it('the button shows the day the card gets', () => {
    const c = card('x', { reps: 4, interval: 12, last: NOW - 12 * DAY });
    const d = lib([c]);
    expect(cardLabel(d, c, 3, NOW)).toBe(`${scheduleCard(d, c, 3, NOW + 60_000).interval} days`);
  });
});

describe('the test on past ratings', () => {
  /** a made-up learner whose memory follows FSRS with stability × `strength`, reviewed on the present schedule */
  const learner = (n: number, strength: number) => {
    let seed = 7;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const reviews: ReviewLog[] = [];
    const cards = Array.from({ length: n }, (_, i) => {
      let c = card(`k${i}`);
      let m: Memory | null = null;
      let at = NOW - 200 * DAY;
      const d = lib([c], [], { spread: false });
      while (at < NOW) {
        const days = c.srs.last ? Math.round((at - c.srs.last) / DAY) : 0;
        const g: Grade = m && rnd() > chance(days, m.stability * strength) ? 1 : 3;
        reviews.push({ cardId: c.id, deckId: 'd', at, grade: g });
        m = remember(m, g, days);
        c = { ...c, srs: scheduleCard(d, c, g, at) };
        at += Math.max(1, Math.round(c.srs.interval)) * DAY;
      }
      return c;
    });
    return lib(cards, reviews);
  };
  it('finds the schedule that fits', () => {
    const t = compareSchedules(learner(150, 1));
    expect(t.answers).toBeGreaterThan(500);
    expect(t.better).toBe('fsrs');
    expect(t.fsrsOff).toBeLessThan(4);
    expect(testText(t)).toMatch(/newer schedule knows your memory better/);
  });
  it('says so when there is too little to compare', () => {
    expect(compareSchedules(lib([card('a')])).better).toBe('few');
    expect(testText(compareSchedules(lib([])))).toMatch(/Not enough/);
  });
});

const REFERENCE: [[Grade, number][], number, number][] = [
  [[[3, 0]], 2.3065, 2.1181],
  [[[2, 0], [3, 1], [2, 16], [4, 5], [1, 10], [2, 2], [2, 2], [4, 9]], 14.30775, 9.09879],
  [[[2, 0], [2, 2], [3, 15], [1, 26], [1, 44], [4, 12]], 5.26561, 9.48755],
  [[[4, 0], [2, 3], [2, 3], [4, 4], [2, 39], [2, 15]], 96.03594, 7.62251],
  [[[3, 0], [3, 20], [4, 9]], 90.60408, 1],
  [[[3, 0], [2, 27], [2, 22], [2, 10], [4, 7]], 75.82915, 6.86738],
  [[[1, 0], [2, 3], [3, 37], [2, 5], [4, 32], [1, 0]], 16.71502, 9.27284],
  [[[1, 0], [3, 8], [4, 39], [1, 6]], 2.49064, 8.4026],
  [[[4, 0], [3, 21], [1, 10], [1, 22], [2, 0]], 0.92613, 9.32671],
  [[[1, 0]], 0.212, 6.4133],
  [[[3, 0], [1, 31], [2, 11], [2, 52], [2, 41]], 28.92087, 9.20667],
  [[[4, 0], [4, 34], [4, 1]], 150.73556, 1],
];
