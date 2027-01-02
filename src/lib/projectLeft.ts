/*
 * What a day left open in the plans of the study projects (lib/projectPlan.ts), and the two answers to it: on top of the next
 * day, or spread over the rest of the plan. The plan itself is worked out fresh every time, so the app writes down what a day
 * had (`keepDays`, run by components/ProjectHost.tsx); on a later day, what is still open of it is asked about
 * (components/LeftOver.tsx). Until there is an answer the plan is spread. Pure (tests/projectLeft.test.ts).
 */
import type { Dataset, Project } from '../types';
import { studyDay, todayKey } from './ids';
import { dayName, plusDays, weekdayName } from './projects';
import { projectPlan, stepsOf, type Step } from './projectPlan';

const dayOf = (now: number) => todayKey(new Date(studyDay(now)));
const noon = (day: string) => new Date(`${day}T12:00:00`).getTime();
const mine = (steps: Step[]) => steps.filter((x) => x.kind !== 'upload');
const same = (a: string[], b: string[]) => a.length === b.length && a.every((x) => b.includes(x));

/** writes down what today has, and keeps what the days before left open until it is answered. The same dataset when nothing changed */
export function keepDays(d: Dataset, now = Date.now()): Dataset {
  const today = dayOf(now);
  let changed = false;
  const projects = d.projects?.map((p): Project => {
    if (p.paused) {
      if (!p.dayPlan && !p.leftOver && !p.onTop) return p;
      changed = true;
      return { ...p, dayPlan: undefined, leftOver: undefined, onTop: undefined };
    }
    // another device is a day ahead
    if (p.dayPlan && p.dayPlan.day > today) return p;
    const steps = mine(projectPlan(d, p, now).days[0].steps).map((x) => x.key);
    const old = p.dayPlan;
    if (old?.day === today && same(old.steps, steps)) return p;
    changed = true;
    if (!old || old.day === today) return { ...p, dayPlan: { day: today, steps } };
    // days on which the app wasn't opened had a portion too
    const between = daysAfter(d, p, old.day, today);
    const keys = [...new Set([...old.steps, ...between])];
    const left = openSteps(d, p, now).filter((x) => keys.includes(x.key));
    return { ...p, dayPlan: { day: today, steps }, onTop: p.onTop && p.onTop.day < today ? undefined : p.onTop, leftOver: left.length ? { from: old.day, steps: left.map((x) => x.key) } : undefined };
  });
  return changed ? { ...d, projects } : d;
}
const daysAfter = (d: Dataset, p: Project, from: string, today: string) =>
  plusDays(from, 1) >= today ? [] : projectPlan(d, p, noon(from)).days.filter((x) => x.day > from && x.day < today).flatMap((x) => mine(x.steps).map((y) => y.key));
/** also those the plan has no room for any more */
const openSteps = (d: Dataset, p: Project, now: number) => mine(stepsOf(d, p, now, dayOf(now))).filter((x) => x.done === undefined);

export interface Left {
  project: Project;
  /** the day they were planned for first */
  from: string;
  steps: Step[];
}
/** what is still asked about; `only` = one project */
export function leftOver(d: Dataset, now = Date.now(), only?: string): Left[] {
  const today = dayOf(now);
  return (d.projects ?? []).flatMap((p) => {
    if (p.paused || !p.leftOver || p.leftOver.from >= today || (only && p.id !== only)) return [];
    const steps = openSteps(d, p, now).filter((x) => p.leftOver!.steps.includes(x.key));
    return steps.length ? [{ project: p, from: p.leftOver.from, steps }] : [];
  });
}

/** the day they go on top of: today, or the next one that isn't a day off */
export function topDay(p: Project, now = Date.now()): string {
  const today = dayOf(now);
  for (let i = 0; i < 7; i++) {
    const day = plusDays(today, i);
    if (!p.restDays?.includes(new Date(noon(day)).getDay())) return day;
  }
  return today;
}
export type LeftAnswer = 'top' | 'spread';
export function answerLeft(d: Dataset, answer: LeftAnswer, now = Date.now(), only?: string): Dataset {
  const ids = new Map(leftOver(d, now, only).map((x) => [x.project.id, x]));
  if (!ids.size) return d;
  return {
    ...d,
    projects: d.projects!.map((p) => {
      const x = ids.get(p.id);
      return x ? { ...p, leftOver: undefined, onTop: answer === 'top' ? { day: topDay(p, now), steps: x.steps.map((s) => s.key) } : undefined, updatedAt: now } : p;
    }),
  };
}

/** minutes of the coming day with each answer, over the projects it is about; `day` = that day when it is the same one for all */
export function leftMinutes(d: Dataset, now = Date.now(), only?: string): { day?: string; top: number; spread: number } {
  const left = leftOver(d, now, only);
  const days = [...new Set(left.map((x) => topDay(x.project, now)))];
  const sum = (after: Dataset) => left.reduce((n, x) => n + (projectPlan(after, after.projects!.find((p) => p.id === x.project.id)!, now).days.find((y) => y.day === topDay(x.project, now))?.minutes ?? 0), 0);
  return { ...(days.length === 1 ? { day: days[0] } : {}), top: sum(answerLeft(d, 'top', now, only)), spread: sum(answerLeft(d, 'spread', now, only)) };
}

/** "yesterday", "Thursday", "3 Jan" */
export const sinceDay = (day: string, now = Date.now()) => {
  const today = dayOf(now);
  return day === plusDays(today, -1) ? 'yesterday' : day > plusDays(today, -7) ? weekdayName(day).split(/[ ,]/)[0] : dayName(day);
};
