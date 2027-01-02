import { describe, expect, it } from 'vitest';
import { emptyDataset, type Dataset, type Project } from '../src/types';
import { labelRows, offList, planBoard, timed, toggleOff } from '../src/lib/projectBoard';
import { projectPlan } from '../src/lib/projectPlan';
import { plusDays } from '../src/lib/projects';

const NOW = new Date(2026, 11, 29, 12).getTime(); // a Tuesday
const TODAY = '2026-12-29';
const proj = (id: string, x: Partial<Project> = {}): Project => ({ id, title: id, color: '#fff', folderId: 'f', sessions: [], make: [], needs: ['read'], auto: true, createdAt: 0, updatedAt: 0, ...x });
const lec = (id: string, date: string, x = {}) => ({ id, kind: 'lecture' as const, date, itemIds: [`i-${id}`], ...x });
const base = (projects: Project[], x: Partial<Dataset> = {}): Dataset => ({
  ...emptyDataset(),
  projects,
  items: projects.flatMap((p) => p.sessions.flatMap((s) => (s.itemIds ?? []).map((id) => ({ id, kind: 'pdf' as const, title: id, folderId: 'f', pages: 20, createdAt: 0, updatedAt: 0 })))),
  ...x,
});
const two = (until = '2027-01-20') =>
  base(
    [
      proj('a', { sessions: [lec('a1', '2026-12-01'), lec('a2', '2026-12-08')], catchUp: { from: TODAY, until }, goals: [{ id: 'g', title: 'Talk', date: '2027-02-10' }, { id: 'old', title: 'Past', date: '2026-12-01' }] }),
      proj('rest', { paused: true, sessions: [lec('r1', '2026-12-01')] }),
      proj('b', { sessions: [lec('b1', '2026-12-02'), lec('b2', '2026-12-09')] }),
    ],
    { exams: [{ id: 'x', title: 'Final', date: '2027-02-01', folderIds: ['f'], projectId: 'a', createdAt: 0, updatedAt: 0 }] },
  );

describe('the plan of all projects as a picture', () => {
  it('has every step of every active plan on its day, with its project', () => {
    const d = two();
    const b = planBoard(d, NOW);
    expect(b.projects.map((x) => `${x.p.id}${x.tone}`)).toEqual(['a0', 'b1']);
    const want = d.projects!.filter((p) => !p.paused).flatMap((p) => projectPlan(d, p, NOW).days.flatMap((y) => y.steps.map((s) => `${y.day} ${p.id}:${s.key}`)));
    expect(want.length).toBeGreaterThan(3);
    expect(b.days.flatMap((y) => y.steps.map((s) => `${y.day} ${s.key}`)).sort()).toEqual(want.sort());
  });
  it('runs from today to the last goal, without gaps, and knows the goals to come', () => {
    const b = planBoard(two(), NOW);
    expect([b.days[0].day, b.days[b.days.length - 1].day]).toEqual([TODAY, '2027-02-10']);
    b.days.forEach((x, i) => expect(x.day).toBe(plusDays(TODAY, i)));
    expect(b.projects[0].goals.map((g) => `${g.title} ${g.exam}`)).toEqual(['Final true', 'Talk false']);
    expect(planBoard(base([proj('n')]), NOW).days).toHaveLength(14);
  });
  it('leaves out projects that are blended out, but keeps them in the row and their colours', () => {
    const b = planBoard(two(), NOW, ['a']);
    expect(b.projects.map((x) => [x.p.id, x.off, x.tone])).toEqual([['a', true, 0], ['b', false, 1]]);
    expect(new Set(b.days.flatMap((x) => x.steps.map((s) => s.of.p.id)))).toEqual(new Set(['b']));
    expect(b.days).toHaveLength(14);
  });
  it('counts only open minutes, and a step without minutes is no block', () => {
    const d = two();
    const p = d.projects![0];
    const done = { ...d, projects: [{ ...p, sessions: [{ ...p.sessions[0], done: NOW - 1000 }, { id: 'new', kind: 'lecture' as const, date: '2026-12-10' }] }] };
    const t = planBoard(done, NOW).days[0];
    expect(t.steps.some((s) => s.x.done !== undefined)).toBe(true);
    expect(t.minutes).toBe(t.steps.reduce((n, s) => n + (s.x.done === undefined ? s.x.minutes : 0), 0));
    const all = planBoard(done, NOW).days;
    expect(all.some((y) => y.steps.some((s) => s.x.kind === 'upload'))).toBe(true);
    expect(all.some((y) => timed(y).some((s) => s.x.kind === 'upload'))).toBe(false);
  });
  it('goes on after two weeks for a project without a catch-up day, and its first two weeks stay as they are everywhere else', () => {
    const p = proj('p', { sessions: [...Array.from({ length: 9 }, (_, i) => lec(`o${i}`, '2026-12-01')), ...Array.from({ length: 8 }, (_, i) => lec(`n${i}`, plusDays(TODAY, 5 + i * 7)))], restDays: [0] });
    const d = base([p]);
    const near = projectPlan(d, p, NOW);
    const b = planBoard(d, NOW);
    expect(b.days.slice(0, 14).map((x) => x.steps.map((s) => s.x.key))).toEqual(near.days.map((x) => x.steps.map((s) => s.key)));
    const keys = b.days.flatMap((x) => x.steps.map((s) => s.x.key));
    expect(new Set(keys).size).toBe(keys.length);
    expect(keys).toHaveLength(17);
    b.days.forEach((x) => x.steps.forEach((s) => expect(!s.x.s.date || s.x.s.date <= x.day || s.x.done !== undefined).toBe(true)));
    expect(b.days.filter((x) => x.steps.length && new Date(`${x.day}T12:00`).getDay() === 0)).toEqual([]);
    const ext = projectPlan(d, p, NOW, '2027-03-01');
    expect([ext.open, ext.minutes, ext.later]).toEqual([near.open, near.minutes, near.later]);
  });
  it('blends a project out and in again', () => {
    expect(toggleOff(undefined, 'a')).toBe('a');
    expect(offList(toggleOff('a', 'b'))).toEqual(['a', 'b']);
    expect(toggleOff('a b', 'a')).toBe('b');
  });
  it('puts names that would run into each other on rows of their own', () => {
    expect(labelRows([{ at: 0.05, w: 0.2 }, { at: 0.5, w: 0.2 }, { at: 0.6, w: 0.2 }, { at: 0.9, w: 0.2 }])).toEqual([
      { row: 0, left: false },
      { row: 1, left: true },
      { row: 0, left: true },
      { row: 0, left: true },
    ]);
  });
});
