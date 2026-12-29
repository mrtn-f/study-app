/*
 * Has today's studying earned a MyCalendar habit? Each `HabitLink` names a habit and what ticks it (Settings → MyCalendar);
 * components/HabitTick.tsx does the ticking. Pure (tests/habit.test.ts).
 */
import type { Dataset, HabitLink, Settings } from '../types';
import { queueFor } from './derived';
import { startOfDay } from './ids';
import { todayFinished } from './projectPlan';

export const HABIT_RULES: { id: HabitLink['when']; name: string }[] = [
  { id: 'cards', name: 'every due card is done' },
  { id: 'deck', name: 'one card set is done' },
  { id: 'projects', name: 'today’s work of all projects is done' },
  { id: 'project', name: 'today’s work of one project is done' },
  { id: 'any', name: 'I studied anything' },
];

/** the links; settings from before there were several hold one habit */
export function habitLinks(s: Settings): HabitLink[] {
  if (s.calendarLink === false) return [];
  if (s.habitLinks) return s.habitLinks;
  return s.reviewHabitId ? [{ id: 'first', habitId: s.reviewHabitId, when: s.habitCounts === 'any' ? 'any' : 'cards' }] : [];
}

/** "a finished review of Biology", for the list in Settings and the connector */
export function ruleText(d: Dataset, l: HabitLink): string {
  if (l.when === 'deck') return `the set “${d.decks.find((k) => k.id === l.ref)?.title ?? 'deleted'}” is done`;
  if (l.when === 'project') return `today’s work for ${d.projects?.find((p) => p.id === l.ref)?.title ?? 'a deleted project'} is done`;
  return HABIT_RULES.find((r) => r.id === l.when)!.name;
}

export function habitEarned(d: Dataset, l: Pick<HabitLink, 'when' | 'ref'>, now = Date.now()): boolean {
  // the calendar day, not the flashcard day: the habit that gets ticked is today's date
  const from = startOfDay(now);
  const today = (t?: number) => !!t && t >= from && t <= now;
  // cards that come back within a quarter of an hour are still part of the session
  const soon = now + 15 * 60_000;
  if (l.when === 'deck') return !!l.ref && d.reviews.some((r) => r.deckId === l.ref && today(r.at)) && !queueFor(d, l.ref, soon).length;
  if (l.when === 'projects') return todayFinished(d, now);
  if (l.when === 'project') return !!l.ref && todayFinished(d, now, l.ref);
  if (d.reviews.some((r) => today(r.at)) && !queueFor(d, '', soon).length) return true;
  if (l.when !== 'any') return false;
  return (
    d.quizzes.some((q) => today(q.at) && q.total > 0 && q.answered >= q.total) ||
    d.items.some((i) => today(i.readAt)) ||
    !!d.projects?.some((p) => p.sessions.some((s) => today(s.done) || s.tasks?.some((t) => today(t.done)))) ||
    !!d.focus?.some((f) => today(f.at) || today(f.at + f.minutes * 60_000))
  );
}
