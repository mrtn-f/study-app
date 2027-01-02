/*
 * The weekly look back of a study project: what was done in the last seven days, what slipped, and a changed plan to accept.
 * Shown once a week on its page until it is closed (Project.lookedBack). Also what finishing a project means.
 * Pure (tests/projectWeek.test.ts).
 */
import type { CatchUpPlan, Dataset, Project } from '../types';
import { todayKey } from './ids';
import { dayName, goalOf, isBehind, patchProject, plusDays, projectOf, sessionStates, type SessionState } from './projects';
import { DAILY, projectPlan } from './projectPlan';
import { lastAttempt } from './quizzes';
import { typeOf } from './projectTypes';

export interface LookBack {
  /** the Monday this look back belongs to */
  week: string;
  done: string[];
  slipped: string[];
  cards: number;
  offer?: { title: string; text: string; plan: CatchUpPlan };
}
export const mondayOf = (day: string) => plusDays(day, -((new Date(`${day}T12:00:00`).getDay() + 6) % 7));

/** undefined = nothing to look back on, or it was closed already */
export function lookBack(d: Dataset, p: Project, now = Date.now()): LookBack | undefined {
  const today = todayKey(new Date(now));
  const week = mondayOf(today);
  if (p.paused || p.lookedBack === week || todayKey(new Date(p.createdAt)) >= week) return undefined;
  const start = plusDays(week, -7);
  const from = new Date(`${start}T00:00:00`).getTime();
  const to = new Date(`${week}T00:00:00`).getTime();
  const within = (at: number | undefined) => at !== undefined && at >= from && at < to;
  const states = sessionStates(d, p, now).filter((x) => x.look !== 'off' && x.s.kind !== 'event');
  const doneAt = (x: SessionState) => x.s.done ?? (x.done ? Math.max(x.readAt ?? 0, x.seenAt ?? 0, x.quizAt ?? 0) || undefined : undefined);
  const done = [
    ...states.filter((x) => x.done && within(doneAt(x))).map((x) => x.name),
    ...states.flatMap((x) => (x.lecture && within(x.quizAt) ? d.quizSets.filter((z) => z.sourceItemIds.some((i) => x.s.itemIds?.includes(i)) && within(lastAttempt(d, z.id)?.at)).map((z) => `Quiz “${z.title}”`) : [])),
  ];
  const slipped = states.filter((x) => (x.s.kind === 'exercise' ? x.look === 'open' && !!x.s.date && x.s.date >= start && x.s.date < week : isBehind(x, p, today) && (x.due ?? x.s.date ?? '') >= start && (x.due ?? x.s.date ?? '') < week)).map((x) => x.name);
  const ids = new Set(states.flatMap((x) => (x.lecture ? x.s.itemIds ?? [] : [])));
  const sets = new Set(d.decks.filter((k) => k.sourceItemId && ids.has(k.sourceItemId)).map((k) => k.id));
  const cards = d.cards.filter((c) => sets.has(c.deckId) && within(c.seenAt)).length;
  const offer = newPlan(d, p, now);
  return done.length || slipped.length || cards || offer ? { week, done, slipped, cards, ...(offer ? { offer } : {}) } : undefined;
}

/** only when the plan no longer fits: too much for the days left, or several lectures behind without any plan */
export function newPlan(d: Dataset, p: Project, now = Date.now()): LookBack['offer'] {
  const today = todayKey(new Date(now));
  const plan = projectPlan(d, p, now);
  const goal = goalOf(d, p, now)?.date;
  const cap = (day: string) => (goal && plusDays(goal, -2) < day ? plusDays(goal, -2) : day);
  const c = p.catchUp;
  if (c) {
    const study = plan.days.filter((x) => !x.rest).length || 1;
    const each = plan.minutes / study;
    if (each <= 120 && !plan.later) return undefined;
    const until = cap(plusDays(today, Math.ceil(plan.minutes / 75)));
    if (until <= c.until) return undefined;
    const { bars: _, shares: __, ...rest } = c;
    return { title: `Take until ${dayName(until)}`, text: `The plan has ${hours(each)} a day until ${dayName(c.until)}. With more days it is about ${hours(plan.minutes / Math.ceil(plan.minutes / 75))}.`, plan: { ...rest, until, from: today } };
  }
  const open = sessionStates(d, p, now).filter((x) => isBehind(x, p, today)).length;
  if (open < 2) return undefined;
  const until = cap(plusDays(today, Math.max(3, Math.ceil(plan.minutes / (DAILY * 1.5)))));
  if (until <= today) return undefined;
  return { title: `Catch up until ${dayName(until)}`, text: `${open} ${typeOf(p).unit.many.toLowerCase()} are open. Spread over the days until then it is about ${hours((DAILY * 1.5))} a day.`, plan: { until, from: today } };
}
export const hours = (min: number) => (min < 60 ? `${Math.round(min / 5) * 5} minutes` : `${(Math.round(min / 15) / 4).toString()} ${Math.round(min / 15) === 4 ? 'hour' : 'hours'}`);
export const closeLookBack = (d: Dataset, id: string, take?: CatchUpPlan, now = Date.now()): Dataset => patchProject(d, id, { lookedBack: mondayOf(todayKey(new Date(now))), ...(take ? { catchUp: take } : {}) }, now);

/* ------------------------------------------------------------------ finished */

/** how many of its cards still come up on a day */
export const KEPT_CARDS = 5;
const groupName = (p: Project) => p.title.replace(/[/›>]/g, ' ');
const groupOf = (d: Dataset, p: Project) => d.deckGroups.find((g) => !g.parentId && g.title === groupName(p));
/** put away: no plan, nothing is written any more. Its cards come up a few a day, so they aren't forgotten */
export function finishProject(d: Dataset, id: string, now = Date.now()): Dataset {
  const p = projectOf(d, id);
  if (!p) return d;
  const g = groupOf(d, p);
  return {
    ...patchProject(d, id, { finished: now, paused: true, catchUp: undefined }, now),
    wishes: d.wishes?.filter((w) => w.project?.id !== id),
    // a limit of its own stays as it is
    deckGroups: g && g.study?.reviewsPerDay === undefined ? d.deckGroups.map((x) => (x.id === g.id ? { ...x, study: { ...x.study, reviewsPerDay: KEPT_CARDS, newPerDay: x.study?.newPerDay ?? 0 }, updatedAt: now } : x)) : d.deckGroups,
  };
}
export function reopenProject(d: Dataset, id: string, now = Date.now()): Dataset {
  const p = projectOf(d, id);
  if (!p) return d;
  const g = groupOf(d, p);
  const ours = g?.study?.reviewsPerDay === KEPT_CARDS;
  return {
    ...patchProject(d, id, { finished: undefined, paused: undefined }, now),
    deckGroups: ours ? d.deckGroups.map((x) => (x.id === g!.id ? { ...x, study: { ...x.study, reviewsPerDay: undefined, newPerDay: x.study?.newPerDay === 0 ? undefined : x.study?.newPerDay }, updatedAt: now } : x)) : d.deckGroups,
  };
}
/** new words a day: a limit on the project's own superset, once it has one */
export function keepWords(d: Dataset, p: Project, now = Date.now()): Dataset {
  const g = p.words && !p.finished ? groupOf(d, p) : undefined;
  return g && g.study?.newPerDay !== p.words ? { ...d, deckGroups: d.deckGroups.map((x) => (x.id === g.id ? { ...x, study: { ...x.study, newPerDay: p.words }, updatedAt: now } : x)) } : d;
}
/** the exercise points so far: of the sheets that have some */
export function points(p: Project): { got: number; of: number; percent: number; sheets: number } | undefined {
  const list = p.sessions.filter((s) => s.kind === 'exercise' && !s.off && s.points && s.points.of > 0).map((s) => s.points!);
  const of = list.reduce((n, x) => n + x.of, 0);
  const got = list.reduce((n, x) => n + x.got, 0);
  return of ? { got, of, percent: (got / of) * 100, sheets: list.length } : undefined;
}
/** what the sheets still to come must bring, if they are worth as much as the others; 0 = it is reached whatever comes, > 100 = out of reach */
export function neededPercent(p: Project): number | undefined {
  const now = points(p);
  if (!now || !p.admission) return undefined;
  const left = p.sessions.filter((s) => s.kind === 'exercise' && !s.off && !s.points).length;
  const each = now.of / now.sheets;
  const missing = (p.admission / 100) * (now.of + left * each) - now.got;
  return missing <= 0 ? 0 : left ? (missing / (left * each)) * 100 : 101;
}
