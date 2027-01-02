/* The Projects page (pages/Projects.tsx): every project with what matters about it, in one row. Pure, tests/projectList.test.ts. */
import type { Dataset, Project } from '../types';
import { studyDay, todayKey } from './ids';
import { daysBetween, goalOf, projectState, type ProjectState, type SessionState } from './projects';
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

/* ------------------------------------------------------------------ two ways to look at them */
/** `settings.ui`: 'graph' = the term as lines (all projects), the lectures as a path (one project); else the cards and the list */
export const PROJECTS_VIEW = 'projects.view';
export const PROJECT_VIEW = 'project.view';

/** the active project that needs work the most: what it has to get through each day until its goal, and what is behind already.
 *  One with something open today comes before those that are done for today. */
export function neediest(rows: ProjectRow[]): ProjectRow | undefined {
  const need = (r: ProjectRow) => (r.today.length ? 1000 : 0) + r.st.behind + Math.max(0, r.st.lectures - r.st.done) / Math.max(1, r.goal?.days ?? 120);
  return rows.filter((r) => r.group === 'active').reduce<ProjectRow | undefined>((a, b) => (a && need(a) >= need(b) ? a : b), undefined);
}

/** where one is in a project: the first lecture that is open and has something to work with, else the next best */
export function currentSession(all: SessionState[]): SessionState | undefined {
  const lec = all.filter((x) => x.s.kind === 'lecture' && x.look !== 'off');
  const open = lec.filter((x) => x.look === 'open');
  return open.find((x) => x.docs.length) ?? open[0] ?? lec.find((x) => x.look === 'soon') ?? all.find((x) => x.look === 'open') ?? lec[lec.length - 1] ?? all[0];
}

/** points on a path that runs to the right, turns and comes back, `cols` in a row; `w` wide, rows `h` apart, `pad` free at the turns */
export function snake(n: number, cols: number, w: number, h: number, pad: number, top: number): { at: { x: number; y: number }[]; /** the line from the first point to number `to` */ line: (to: number) => string } {
  const col = (w - 2 * pad) / cols;
  const at = Array.from({ length: n }, (_, i) => {
    const row = Math.floor(i / cols);
    const c = i % cols;
    return { x: pad + ((row % 2 ? cols - 1 - c : c) + 0.5) * col, y: top + row * h };
  });
  const out = ((col / 2 + pad - 4) * 4) / 3;
  const line = (to: number) =>
    at.slice(0, to + 1).reduce((d, q, i) => {
      if (!i) return `M${q.x} ${q.y}`;
      if (at[i - 1].y === q.y) return `${d} H${q.x}`;
      const side = q.x + (Math.floor((i - 1) / cols) % 2 ? -out : out);
      return `${d} C${side} ${at[i - 1].y} ${side} ${q.y} ${q.x} ${q.y}`;
    }, '');
  return { at, line };
}
