/*
 * The study tasks MyCalendar's Today page shows: the plans of all projects for the next two weeks and files marked for review,
 * each on its day, and "Review your due cards" for today. This app writes the list into MyCalendar's data file (`user.study`,
 * server/calendar.ts `syncStudy`); MyCalendar only ticks: it sets `done` and `asked`, which `takeTicks` carries out here.
 * Pure (tests/calendarTasks.test.ts). MyCalendar's side: its src/lib/study.ts.
 */
import type { Dataset } from '../types';
import { queueFor } from './derived';
import { DUE_SCOPE } from './examPlan';
import { studyDay, studyDayStart, todayKey } from './ids';
import { activeProjects, plusDays } from './projects';
import { byHand, dueList, finishFile, projectPlan, tickStep } from './projectPlan';

export interface CalendarTask {
  /** "<project>|<step>", "file|<document>" or "cards" */
  id: string;
  day: string;
  title: string;
  /** the project */
  of?: string;
  minutes?: number;
  /** the day it has to be finished, when that is a later one */
  due?: string;
  /** it was due on this day, which is over */
  late?: string;
  /** can be ticked there; cards and quizzes are done here */
  tick?: boolean;
  done?: number;
  /** ticked or opened again in MyCalendar, and not carried out here yet */
  asked?: 'done' | 'open';
}
export interface CalendarStudy {
  tasks: CalendarTask[];
}
const DAYS = 14;

export function calendarTasks(d: Dataset, now = Date.now()): CalendarTask[] {
  const today = todayKey(new Date(studyDay(now)));
  const end = plusDays(today, DAYS - 1);
  const out: CalendarTask[] = [];
  const entry = (x: CalendarTask) => out.push(Object.fromEntries(Object.entries(x).filter(([, v]) => v !== undefined && v !== false)) as unknown as CalendarTask);
  const marked = dueList(d, now, DAYS - 1).filter((x) => x.kind === 'file');
  const files = new Set(marked.map((x) => x.item!.id));
  for (const x of marked) entry({ id: `file|${x.item!.id}`, day: x.date < today ? today : x.date, title: x.title, of: x.of, tick: true });
  if (queueFor(d, DUE_SCOPE, now).length) entry({ id: 'cards', day: today, title: 'Review your due cards' });
  const done = new Set<string>();
  for (const p of activeProjects(d))
    for (const { day, steps } of projectPlan(d, p, now).days) {
      if (day > end) break;
      for (const x of steps) {
        if (x.kind === 'upload') continue;
        // marked by hand as well: it stands there once, as that
        if (x.textId ? files.has(x.textId) : (x.kind === 'read' || x.kind === 'exercise') && x.s.itemIds?.some((i) => files.has(i))) continue;
        if (x.done !== undefined) for (const i of x.textId ? [x.textId] : (x.s.itemIds ?? [])) done.add(i);
        entry({ id: `${p.id}|${x.key}`, day, title: x.title, of: p.title, minutes: x.done === undefined && x.minutes ? x.minutes : undefined, due: x.done === undefined && x.due && x.due !== day && (x.kind !== 'exercise' || x.handIn) ? x.due : undefined, late: x.late, tick: byHand(x), done: x.done });
      }
    }
  // finished today and no part of a plan
  for (const i of d.items) if (i.reviewedAt && i.reviewedAt >= studyDayStart(now) && !files.has(i.id) && !done.has(i.id)) entry({ id: `file|${i.id}`, day: today, title: i.title, of: 'Marked for review', done: i.reviewedAt });
  return out;
}

/** carries out what was ticked in MyCalendar. The same dataset when there is nothing (left) to do */
export function takeTicks(d0: Dataset, tasks: CalendarTask[], now = Date.now()): Dataset {
  let d = d0;
  for (const t of tasks) {
    if (!t.asked) continue;
    const on = t.asked === 'done';
    const [where, key] = [t.id.slice(0, t.id.indexOf('|')), t.id.slice(t.id.indexOf('|') + 1)];
    // ticked on the iPhone yesterday, heard of today: it was done then
    const at = on && t.done && t.done < now ? t.done : now;
    if (where === 'file') {
      const item = d.items.find((i) => i.id === key);
      if (item && on && !(item.reviewedAt && item.reviewedAt >= at)) d = finishFile(d, key, at);
      continue;
    }
    const p = activeProjects(d).find((x) => x.id === where);
    const x = p && projectPlan(d, p, now).days.flatMap((y) => y.steps).find((y) => y.key === key);
    if (x && byHand(x) && (x.done !== undefined) !== on) d = tickStep(d, x, on, at);
  }
  return d;
}
