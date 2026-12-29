/*
 * Has today's studying earned the MyCalendar habit? (components/HabitTick.tsx ticks it.) By default every due card has to
 * be done; with `habitCounts: 'any'` also a finished quiz, a lecture marked read or a focus round. Pure (tests/habit.test.ts).
 */
import type { Dataset } from '../types';
import { queueFor } from './derived';
import { startOfDay } from './ids';

export function habitEarned(d: Dataset, now = Date.now()): boolean {
  // the calendar day, not the flashcard day: the habit that gets ticked is today's date
  const from = startOfDay(now);
  const today = (t?: number) => !!t && t >= from && t <= now;
  // cards that come back within a quarter of an hour are still part of the session
  if (d.reviews.some((r) => today(r.at)) && !queueFor(d, '', now + 15 * 60_000).length) return true;
  if (d.settings.habitCounts !== 'any') return false;
  return (
    d.quizzes.some((q) => today(q.at) && q.total > 0 && q.answered >= q.total) ||
    d.items.some((i) => today(i.readAt)) ||
    !!d.focus?.some((f) => today(f.at) || today(f.at + f.minutes * 60_000))
  );
}
