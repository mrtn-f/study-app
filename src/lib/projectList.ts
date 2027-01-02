/* The Projects page (pages/Projects.tsx): every project with what matters about it, in one row. Pure, tests/projectList.test.ts. */
import type { Dataset, Project } from '../types';
import { studyDay, todayKey } from './ids';
import { daysBetween, goalOf, projectState, type ProjectState } from './projects';
import { projectPlan, shownSteps, type Step } from './projectPlan';

export type ListGroup = 'active' | 'paused' | 'finished';
export interface ProjectRow {
  p: Project;
  group: ListGroup;
  st: ProjectState;
  /** the next exam or deadline, and the days until then */
  goal?: { title: string; date: string; examId?: string; days: number };
  /** documents in it, its cards and how many of them were seen */
  files: number;
  cards: number;
  seen: number;
  /** what is still open of today's plan, and its minutes */
  today: Step[];
  minutes: number;
  /** today had something, and all of it is done */
  ready: boolean;
}
export const groupOfProject = (p: Project): ListGroup => (p.finished ? 'finished' : p.paused ? 'paused' : 'active');

/** active ones in the order Home has them, then the paused ones, then the finished ones, the last finished first */
export function projectRows(d: Dataset, now = Date.now()): ProjectRow[] {
  const today = todayKey(new Date(now));
  const plan = todayKey(new Date(studyDay(now)));
  const rows = (d.projects ?? []).map((p): ProjectRow => {
    const group = groupOfProject(p);
    const st = projectState(d, p, now);
    const goal = group === 'finished' ? undefined : goalOf(d, p, now);
    const steps = group === 'active' ? (projectPlan(d, p, now).days.find((x) => x.day === plan)?.steps ?? []) : [];
    const open = steps.filter((x) => x.done === undefined);
    return {
      p, group, st,
      ...(goal ? { goal: { ...goal, days: daysBetween(today, goal.date) } } : {}),
      files: new Set([...st.sessions.flatMap((x) => x.docs.map((i) => i.id)), ...(p.oldExams ?? []).filter((id) => d.items.some((i) => i.id === id))]).size,
      cards: st.sessions.reduce((n, x) => n + x.cards, 0),
      seen: st.sessions.reduce((n, x) => n + x.seen, 0),
      today: shownSteps(open),
      minutes: open.reduce((n, x) => n + x.minutes, 0),
      ready: steps.length > 0 && !open.length,
    };
  });
  const of = (g: ListGroup) => rows.filter((r) => r.group === g);
  return [...of('active'), ...of('paused'), ...of('finished').sort((a, b) => b.p.finished! - a.p.finished!)];
}
