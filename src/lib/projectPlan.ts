/*
 * What to do on which day for the study projects (lib/projects.ts): every open step of a project (add the slides, read,
 * see the cards once, take the quiz, solve the sheet, a task) spread over the days that are left.
 *   catch-up mode   everything up to the chosen day, in equal portions
 *   otherwise       about 45 minutes a day per project, the oldest lecture first
 * Nothing of it is stored: it is worked out from what is open now, so a missed day spreads over the rest. What was done
 * today still counts towards today, so the list doesn't refill while you work. Pure (tests/projectPlan.test.ts).
 */
import type { Dataset, Exam, Project, ProjectSession, ProjectTask, QuizSet } from '../types';
import { studyDay, studyDayStart, todayKey } from './ids';
import { daysBetween, plusDays, projectQuizzes, sessionName, sessionStates, unlinkedTasks, activeProjects, type SessionState } from './projects';
import { lastAttempt } from './quizzes';

export interface Step {
  key: string;
  projectId: string;
  /** upload: a held lecture has no slides yet */
  kind: 'upload' | 'read' | 'cards' | 'quiz' | 'exercise' | 'task';
  title: string;
  minutes: number;
  s: ProjectSession;
  /** the document its lecture page opens with */
  itemId?: string;
  quiz?: QuizSet;
  task?: ProjectTask;
  /** upload: this many lectures in one line (shownSteps) */
  more?: number;
  /** not before this day */
  from?: string;
  /** done before this day begins, or on it */
  due?: string;
  /** done (epoch ms) */
  done?: number;
}
export interface PlanDay {
  day: string;
  steps: Step[];
  minutes: number;
  rest: boolean;
}
export interface ProjectPlan {
  project: Project;
  days: PlanDay[];
  /** open steps in all, and their minutes */
  open: number;
  minutes: number;
  /** open steps that have no day yet (only without a catch-up day) */
  later: number;
}

/** minutes a day for a project without a catch-up day */
export const DAILY = 45;
const HORIZON = 14;
const pagesOf = (x: SessionState) => x.docs.find((i) => i.kind === 'pdf')?.pages;
const wordsOf = (x: SessionState) => x.docs.reduce((n, i) => n + (i.kind === 'note' ? (i.content ?? '').split(/\s+/).length : 0), 0);
const between = (n: number, a: number, b: number) => Math.round(Math.min(b, Math.max(a, n)));

/** every step of a project up to `until`: open ones, and those done since `since` */
export function stepsOf(d: Dataset, p: Project, now: number, until: string): Step[] {
  const today = todayKey(new Date(studyDay(now)));
  const since = studyDayStart(now);
  const out: Step[] = [];
  const add = (x: SessionState, st: Omit<Step, 'projectId' | 's' | 'itemId'>) => {
    if (st.done !== undefined && st.done < since) return;
    out.push({ ...st, projectId: p.id, s: x.s, ...(x.docs[0] ? { itemId: x.docs[0].id } : {}) });
  };
  for (const x of sessionStates(d, p, now)) {
    if (x.look === 'off') continue;
    const s = x.s;
    if (s.date && s.date > until) continue;
    const from = s.date && s.date > today ? s.date : undefined;
    // ticked as a whole: its steps are done with it
    const whole = s.done;
    if (s.kind === 'exercise') {
      const due = s.due ?? s.date;
      if (x.docs.length || (due && due >= today) || whole)
        add(x, { key: `${s.id}:ex`, kind: 'exercise', title: x.name, minutes: 45, done: whole, ...(due && due >= today ? { due, from: plusDays(due, -6) > today ? plusDays(due, -6) : undefined } : {}) });
    } else if (!x.docs.length) {
      if (x.held && !whole) add(x, { key: `${s.id}:up`, kind: 'upload', title: `Add the slides of ${x.name}`, minutes: 0 });
      else if (!whole) add(x, { key: `${s.id}:read`, kind: 'read', title: x.name, minutes: DAILY, from });
      else add(x, { key: `${s.id}:read`, kind: 'read', title: x.name, minutes: DAILY, done: whole });
    } else {
      add(x, { key: `${s.id}:read`, kind: 'read', title: `Read ${x.name}`, minutes: between((pagesOf(x) ?? wordsOf(x) / 250) * 1.5, 10, 60), from, done: x.read ? (x.readAt ?? 0) : whole });
      if (x.cards) add(x, { key: `${s.id}:cards`, kind: 'cards', title: `Cards of ${x.name}`, minutes: between(x.cards * 0.5, 3, 40), from, done: x.seen === x.cards ? (x.seenAt ?? 0) : whole });
      for (const quiz of projectQuizzes(d, x).slice(0, 1)) add(x, { key: `${s.id}:quiz`, kind: 'quiz', title: `Quiz on ${x.name}`, quiz, minutes: between(quiz.questions.length * 0.75, 3, 30), from, done: lastAttempt(d, quiz.id)?.at ?? whole });
    }
    for (const t of s.tasks ?? []) add(x, { key: t.id, kind: 'task', title: t.title, task: t, minutes: 15, from: from ?? undefined, due: t.due && t.due >= today ? t.due : undefined, done: t.done ?? whole });
  }
  return out;
}

export function projectPlan(d: Dataset, p: Project, now = Date.now()): ProjectPlan {
  const today = todayKey(new Date(studyDay(now)));
  const until = p.catchUp ? (p.catchUp.until < today ? today : p.catchUp.until) : plusDays(today, HORIZON - 1);
  const all = p.paused ? [] : stepsOf(d, p, now, until);
  const open = all.filter((x) => x.done === undefined);
  const n = Math.max(0, daysBetween(today, until)) + 1;
  const keys = Array.from({ length: n }, (_, i) => plusDays(today, i));
  const rest = (key: string) => !!p.restDays?.includes(new Date(`${key}T12:00:00`).getDay());
  // every day off: the choice makes no sense, so none is
  const study = keys.filter((k) => !rest(k));
  const days = study.length ? study : keys;
  const plan = new Map<string, Step[]>(keys.map((k) => [k, []]));
  const did = all.filter((x) => x.done !== undefined);
  plan.get(today)!.push(...did);
  const sum = (list: Step[]) => list.reduce((m, x) => m + x.minutes, 0);
  let left = [...open];
  days.forEach((day, i) => {
    const next = days[i + 1];
    const last = i === days.length - 1;
    let used = day === today ? sum(did) : 0;
    const quota = p.catchUp ? (sum(left) + used) / (days.length - i) : DAILY;
    const here = plan.get(day)!;
    const take = (x: Step) => (here.push(x), (used += x.minutes), (left = left.filter((y) => y !== x)));
    // what is due before the next day of studying comes first
    for (const x of [...left]) if (x.due && (!next || x.due <= next) && (!x.from || x.from <= day)) take(x);
    let full = false;
    for (const x of [...left]) {
      if (x.from && x.from > day && !(last && p.catchUp)) continue;
      if (!(last && p.catchUp) && used > 0 && used + x.minutes > quota * 1.2) full = true;
      // the order of a lecture is kept: nothing jumps ahead of what didn't fit
      if (full) break;
      take(x);
    }
  });
  return {
    project: p,
    days: keys.map((day) => ({ day, steps: plan.get(day)!, minutes: sum(plan.get(day)!.filter((x) => x.done === undefined)), rest: study.length > 0 && rest(day) })),
    open: open.length,
    minutes: sum(open),
    later: left.length,
  };
}

/** the steps as they are shown: what only waits for slides is one line per project */
export function shownSteps(steps: Step[]): Step[] {
  const out: Step[] = [];
  for (const x of steps) {
    const same = x.kind === 'upload' ? out.find((y) => y.kind === 'upload' && y.projectId === x.projectId) : undefined;
    if (!same) out.push({ ...x });
    else {
      const n = (same.more ?? 1) + 1;
      Object.assign(same, { more: n, title: `Add the slides of ${n} lectures` });
    }
  }
  return [...out.filter((x) => x.kind !== 'upload'), ...out.filter((x) => x.kind === 'upload')];
}

/** all projects together, day by day (today and the six days after it) */
export function weekPlan(d: Dataset, now = Date.now()): PlanDay[] {
  const today = todayKey(new Date(studyDay(now)));
  const plans = activeProjects(d).map((p) => projectPlan(d, p, now));
  return Array.from({ length: 7 }, (_, i) => {
    const day = plusDays(today, i);
    const mine = plans.flatMap((x) => x.days.find((y) => y.day === day) ?? []);
    return { day, steps: mine.flatMap((x) => x.steps), minutes: mine.reduce((m, x) => m + x.minutes, 0), rest: mine.length > 0 && mine.every((x) => x.rest) };
  });
}

/* ------------------------------------------------------------------ has today been earned (habits) */

/** something was studied today and nothing planned for today is open; `only` = one project. Slides that aren't out yet
 *  don't stand in the way */
export function todayFinished(d: Dataset, now = Date.now(), only?: string): boolean {
  const steps = activeProjects(d).filter((p) => !only || p.id === only).flatMap((p) => projectPlan(d, p, now).days[0].steps.filter((x) => x.kind !== 'upload'));
  return steps.some((x) => x.done !== undefined) && steps.every((x) => x.done !== undefined);
}

/* ------------------------------------------------------------------ what is due */

export interface DueEntry {
  key: string;
  date: string;
  title: string;
  /** the project's name, or the course */
  of: string;
  projectId?: string;
  kind: 'exercise' | 'task' | 'exam' | 'uni';
  s?: ProjectSession;
  task?: ProjectTask;
  exam?: Exam;
  overdue: boolean;
}
/** sheets to hand in, tasks with a day, MyCalendar's uni tasks and exams, the most urgent first */
export function dueList(d: Dataset, now = Date.now(), days = 21): DueEntry[] {
  const today = todayKey(new Date(now));
  const end = plusDays(today, days);
  const out: DueEntry[] = [];
  const projects = activeProjects(d);
  for (const p of projects)
    for (const x of sessionStates(d, p, now)) {
      if (x.look === 'off') continue;
      const of = p.title;
      const due = x.s.due ?? x.s.date;
      if (x.s.kind === 'exercise' && !x.done && due && due <= end && (due >= today || x.docs.length)) out.push({ key: x.s.id, date: due, title: sessionName(x.s, x.no), of, projectId: p.id, kind: 'exercise', s: x.s, overdue: due < today });
      for (const t of x.s.tasks ?? []) if (t.due && !t.done && !x.s.done && t.due <= end) out.push({ key: t.id, date: t.due, title: t.title, of, projectId: p.id, kind: 'task', s: x.s, task: t, overdue: t.due < today });
    }
  for (const t of unlinkedTasks(d)) if (t.due && !t.passive && t.due <= end) out.push({ key: `u${t.id}`, date: t.due, title: t.title, of: t.course ?? 'MyCalendar', kind: 'uni', overdue: t.due < today });
  for (const x of d.exams ?? []) if (x.date >= today && x.date <= plusDays(today, 60)) out.push({ key: x.id, date: x.date, title: x.title, of: '', ...(x.projectId ? { projectId: x.projectId } : {}), kind: 'exam', exam: x, overdue: false });
  return out.sort((a, b) => a.date.localeCompare(b.date) || a.title.localeCompare(b.title));
}

/* ------------------------------------------------------------------ the term as a picture (Home) */

export interface TermLine {
  from: string;
  to: string;
  months: { label: string; left: number }[];
  today: number | null;
  at: (day: string) => number;
}
/** the days the lines on Home run over: from the first lecture to the last one or the last exam */
export function termLine(d: Dataset, projects: Project[], now = Date.now()): TermLine | null {
  const today = todayKey(new Date(now));
  const days = [...projects.flatMap((p) => p.sessions.flatMap((s) => (s.date && !s.off ? [s.date] : []))), ...(d.exams ?? []).filter((x) => projects.some((p) => p.id === x.projectId)).map((x) => x.date), ...projects.flatMap((p) => p.catchUp?.until ?? [])].sort();
  if (!days.length) return null;
  const from = plusDays(days[0] < today ? days[0] : today, -3);
  const to = plusDays(days[days.length - 1] > today ? days[days.length - 1] : today, 3);
  const whole = Math.max(1, daysBetween(from, to));
  const at = (day: string) => (daysBetween(from, day) / whole) * 100;
  const months: TermLine['months'] = [];
  const m = new Date(`${from.slice(0, 7)}-01T12:00:00`);
  for (; todayKey(m) <= to; m.setMonth(m.getMonth() + 1)) {
    const left = Math.max(0, at(todayKey(m)));
    // a month that only just begins or ends gets no word
    if (months.length && left - months[months.length - 1].left < 6) months.pop();
    if (left < 97) months.push({ label: m.toLocaleDateString('en-GB', { month: 'short' }), left });
  }
  return { from, to, months, today: at(today), at };
}

/** the marks on a project's line; `two` = exercises stand on a second line of their own, which only makes sense when some are shown */
export function termMarks<T extends { s: ProjectSession; look: string }>(all: T[], byNumber: boolean): { shown: T[]; two: boolean } {
  const shown = all.filter((x) => x.look !== 'off' && (byNumber || x.s.date));
  return { shown, two: shown.some((x) => x.s.kind === 'exercise') };
}
