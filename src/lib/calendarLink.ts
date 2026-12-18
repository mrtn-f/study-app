/**
 * MyCalendar flashcard habits (pure, used by server/calendar.ts): a habit made from one of MyCalendar's flashcard
 * templates carries `study: { scope }` — '' = all active sets, a set id, or 'g:<superset id>'. It is ticked once that
 * scope is finished for the day.
 */
import type { Dataset } from '../types';
import { queueFor } from './derived';
import { startOfDay } from './ids';
import { decksInScope } from './supersets';

/** finished for today = at least one card in the scope was reviewed today and nothing in it is due any more */
export function scopeDoneToday(d: Dataset, scope: string, now = Date.now()): boolean {
  const decks = decksInScope(d, scope);
  if (!decks.length) return false; // the set / superset was deleted
  const ids = new Set(decks.map((k) => k.id));
  const t0 = startOfDay(now);
  if (!d.reviews.some((r) => r.at >= t0 && r.at <= now && ids.has(r.deckId))) return false;
  return queueFor(d, scope, now).length === 0;
}

/** window event the store fires with the names of the habits the server ticked after a save */
export const CALENDAR_TICKED = 'mystudy:calendar-ticked';

export const tickedText = (names: string[]) =>
  `Ticked ${names.map((n) => `“${n}”`).join(' and ')} in MyCalendar`;
