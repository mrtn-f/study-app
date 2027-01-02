/*
 * The plan of all active projects as a picture (Projects page, tab Plan: components/PlanBoard.tsx): what stands on which day,
 * which project it belongs to, and the days the projects lead up to. The days come from lib/projectPlan.ts; projects can be
 * blended out (`settings.ui`, per device). Pure, tests/projectBoard.test.ts.
 */
import type { Dataset, Project } from '../types';
import { studyDay, todayKey } from './ids';
import { projectPlan, shownSteps, type Step } from './projectPlan';
import { activeProjects, daysBetween, plusDays } from './projects';

/** `settings.ui`: the tab of the Projects page ('plan', else the projects), how the plan is shown ('each', else all together),
 *  how far the lines of each project go ('all', else the week), and the projects that are blended out (ids, a space between them) */
export const PROJECTS_TAB = 'projects.tab';
export const PLAN_VIEW = 'projects.plan';
export const PLAN_SPAN = 'projects.span';
export const PLAN_OFF = 'projects.off';
/** the themes have that many project colours (--pt-f0 … in styles/themes.css) */
export const TONES = 5;

export interface BoardGoal {
  id: string;
  title: string;
  date: string;
  exam: boolean;
}
export interface BoardProject {
  p: Project;
  /** its colour, 0 to 4 */
  tone: number;
  off: boolean;
  /** exams and goals still to come, the next one first */
  goals: BoardGoal[];
}
export interface BoardStep {
  key: string;
  x: Step;
  of: BoardProject;
}
export interface BoardDay {
  day: string;
  /** what stands on it, in the order of the projects; slides that are missing are one line per project */
  steps: BoardStep[];
  /** open minutes */
  minutes: number;
}
export interface Board {
  today: string;
  projects: BoardProject[];
  /** today and every day until the last step or goal, two weeks at least */
  days: BoardDay[];
}

export const offList = (v: string | undefined) => (v ?? '').split(' ').filter(Boolean);
/** blended out or in again */
export const toggleOff = (v: string | undefined, id: string) => {
  const l = offList(v);
  return (l.includes(id) ? l.filter((x) => x !== id) : [...l, id]).join(' ');
};

const AHEAD = 180;
export function planBoard(d: Dataset, now = Date.now(), off: string[] = []): Board {
  const today = todayKey(new Date(studyDay(now)));
  const end = plusDays(today, AHEAD);
  const projects = activeProjects(d).map((p, i): BoardProject => ({
    p,
    tone: i % TONES,
    off: off.includes(p.id),
    goals: [...(d.exams ?? []).filter((x) => x.projectId === p.id).map((x) => ({ id: x.id, title: x.title, date: x.date, exam: true })), ...(p.goals ?? []).map((g) => ({ id: g.id, title: g.title, date: g.date, exam: false }))]
      .filter((g) => g.date >= today)
      .sort((a, b) => a.date.localeCompare(b.date)),
  }));
  const on = new Map<string, BoardDay>();
  let last = plusDays(today, 13);
  for (const of of projects) {
    if (of.off) continue;
    // without a catch-up day it goes on with the lectures that have dates, until the last goal or a week after the last one
    const far = [...of.goals.map((g) => g.date), ...of.p.sessions.flatMap((s) => (s.date && !s.off ? [plusDays(s.date, 7)] : []))].sort().pop();
    for (const { day, steps } of projectPlan(d, of.p, now, far && far > end ? end : far).days) {
      if (!steps.length || day > end) continue;
      const here = on.get(day) ?? { day, steps: [], minutes: 0 };
      for (const x of shownSteps(steps)) {
        here.steps.push({ key: `${of.p.id}:${x.key}`, x, of });
        if (x.done === undefined) here.minutes += x.minutes;
      }
      on.set(day, here);
      if (day > last) last = day;
    }
    for (const g of of.goals) if (g.date > last && g.date <= end) last = g.date;
  }
  return { today, projects, days: Array.from({ length: daysBetween(today, last) + 1 }, (_, i) => plusDays(today, i)).map((day) => on.get(day) ?? { day, steps: [], minutes: 0 }) };
}

/** the steps that take time: what the columns and lines are drawn from */
export const timed = (day: BoardDay) => day.steps.filter((s) => s.x.minutes > 0);

/** names beside the lines of the goals (`at` = where the line is, 0 to 1, in order; `w` = how wide the name is, of the same whole): each
 *  ends at its line, or begins there near the left edge. The last one is on the top row, one before it that it would run into a row
 *  lower, where its line begins as well, so no line goes through a name */
export function labelRows(list: { at: number; w: number }[]): { row: number; left: boolean }[] {
  const rows: [number, number][][] = [];
  return [...list]
    .reverse()
    .map(({ at, w }) => {
      const left = at - w >= 0;
      const span: [number, number] = left ? [at - w, at] : [at, at + w];
      let row = rows.findIndex((r) => r.every(([a, b]) => span[1] <= a || span[0] >= b));
      if (row < 0) row = rows.push([]) - 1;
      rows[row].push(span);
      return { row, left };
    })
    .reverse();
}
