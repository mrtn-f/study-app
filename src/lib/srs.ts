/*
 * Spaced repetition (an SM-2 variant with Anki-like steps): new cards and lapses come back within the session
 * (1 / 8 minutes), then the interval grows with the card's ease. Pure functions.
 */
import type { Card, Srs, StudyOptions } from '../types';
import { studyDayStart } from './ids';

export type Grade = 1 | 2 | 3 | 4;
const MIN = 60_000;

/** the timing options of a set (lib/studyOptions.ts); left out = the defaults below */
export type ScheduleOptions = Pick<StudyOptions, 'againMinutes' | 'hardMinutes' | 'graduatingDays' | 'easyDays' | 'maxDays' | 'intervalPercent'>;

export function schedule(s: Srs, grade: Grade, now = Date.now(), o: ScheduleOptions = {}): Srs {
  let { interval, ease, reps, lapses } = s;
  const again = o.againMinutes ?? 1;
  const hard = o.hardMinutes ?? 8;
  const grad = o.graduatingDays ?? 1;
  const easy = Math.max(grad, o.easyDays ?? 4);
  const mod = (o.intervalPercent ?? 100) / 100;
  if (grade === 1) {
    lapses += reps > 0 ? 1 : 0;
    reps = 0;
    ease = Math.max(1.3, ease - 0.2);
    return { due: now + again * MIN, interval: 0, ease, reps, lapses, last: now };
  }
  if (reps === 0) {
    // learning step
    if (grade === 2) return { due: now + hard * MIN, interval: 0, ease, reps: 0, lapses, last: now };
    interval = grade === 4 ? easy : grad;
  } else if (reps === 1 && interval < 2) {
    interval = (grade === 2 ? 1.2 : grade === 3 ? 3 : 5) * mod;
  } else {
    const mult = grade === 2 ? 1.2 : grade === 3 ? ease : ease * 1.3;
    interval = Math.max(interval + 1, interval * mult * mod);
  }
  if (grade === 2) ease = Math.max(1.3, ease - 0.15);
  if (grade === 4) ease += 0.15;
  reps += 1;
  interval = Math.min(o.maxDays ?? 36500, Math.max(1, Math.round(interval * 10) / 10));
  return { due: studyDayStart(now, Math.round(interval)), interval, ease, reps, lapses, last: now };
}

/**
 * Spreads cards that were learned together: a few percent more or less days (3 days ± 1, 10 ± 2, 30 ± 3, 100 ± 7), so
 * they don't all come back at once. `luck` (0–1) stays the same for a card until its next answer, so the button shows
 * the day the card really gets; never sooner than the day after the last interval, never past `max`.
 */
export function spreadDays(days: number, luck: number, last = 0, max = 36500): number {
  const n = Math.round(days);
  if (days < 2.5) return n;
  const part = (from: number, to: number, f: number) => f * Math.max(0, Math.min(days, to) - from);
  const delta = 1 + part(2.5, 7, 0.15) + part(7, 20, 0.1) + part(20, Infinity, 0.05);
  const hi = Math.min(Math.round(days + delta), max);
  const lo = Math.min(Math.max(2, Math.round(days - delta), days > last ? Math.min(n, Math.floor(last) + 1) : 0), hi);
  return Math.min(hi, lo + Math.floor(luck * (hi - lo + 1)));
}

/** "1 min", "8 min", "3 days" … — shown under the rating buttons */
export const previewLabel = (s: Srs, grade: Grade, now = Date.now(), o: ScheduleOptions = {}) => dueLabel(schedule(s, grade, now, o), now);
export function dueLabel(n: Srs, now: number): string {
  const ms = n.due - now;
  if (ms < 3_600_000) return `${Math.max(1, Math.round(ms / MIN))} min`;
  const days = Math.max(1, Math.round(n.interval));
  if (days < 31) return `${days} day${days === 1 ? '' : 's'}`;
  if (days < 365) return `${Math.round(days / 30)} mo`;
  return `${(days / 365).toFixed(1)} y`;
}

export const isNew = (c: Card) => c.srs.reps === 0 && !c.srs.last;
/** cards counted in days are due from 3 am of their day, short learning steps to the minute */
/** tomorrow's start; the last answer is kept, because one look goes through every card with the same `now` */
let asked = NaN;
let tomorrow = 0;
const nextDay = (now: number) => (now === asked ? tomorrow : ((asked = now), (tomorrow = studyDayStart(now, 1))));
export const isDue = (c: Card, now = Date.now()) => !isNew(c) && (c.srs.interval >= 1 ? c.srs.due < nextDay(now) : c.srs.due <= now);

/** today's queue: due cards first (oldest due first), then up to `newLimit` new cards in creation order */
export function dueQueue(cards: Card[], newLimit: number, now = Date.now()): Card[] {
  const due = cards.filter((c) => isDue(c, now)).sort((a, b) => a.srs.due - b.srs.due);
  const fresh = cards.filter(isNew).sort((a, b) => a.createdAt - b.createdAt).slice(0, newLimit);
  return [...due, ...fresh];
}

export function dueCount(cards: Card[], newLimit: number, now = Date.now()) {
  return dueQueue(cards, newLimit, now).length;
}
