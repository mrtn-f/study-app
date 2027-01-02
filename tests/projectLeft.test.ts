import { describe, expect, it } from 'vitest';
import type { Dataset, Project } from '../src/types';
import { answerLeft, keepDays, leftMinutes, leftOver, topDay } from '../src/lib/projectLeft';
import { projectPlan, tickStep } from '../src/lib/projectPlan';
import { plusDays } from '../src/lib/projects';

const at = (day: string, h = 10) => new Date(`${day}T${String(h).padStart(2, '0')}:00:00`).getTime();
const MON = '2027-01-04';
const day = (n: number) => plusDays(MON, n);
/** ten lectures that are over, one a day until the end of the plan */
const make = (p: Partial<Project> = {}): Dataset =>
  ({
    settings: { ui: {} }, folders: [], items: [], decks: [], deckGroups: [], cards: [], quizSets: [], reviews: [], exams: [],
    projects: [{ id: 'p', title: 'Algebra', color: '#888', folderId: 'f', make: [], auto: false, needs: ['read'], catchUp: { until: day(9), from: MON }, createdAt: 1, updatedAt: 1,
      sessions: Array.from({ length: 10 }, (_, i) => ({ id: `s${i + 1}`, kind: 'lecture' as const, date: plusDays(MON, i - 20) })), ...p }],
  }) as unknown as Dataset;
const p = (d: Dataset) => d.projects![0];
const plan = (d: Dataset, n: number) => projectPlan(d, p(d), at(day(n))).days.map((x) => x.steps.filter((s) => s.kind !== 'upload').map((s) => s.s.id));

describe('tasks a day left open', () => {
  it('asks on the next day about what is still open, and only then', () => {
    const d = keepDays(make(), at(MON));
    expect(p(d).dayPlan).toEqual({ day: MON, steps: ['s1:read'] });
    expect(keepDays(d, at(MON, 20))).toBe(d);
    // after midnight it is still the same study day
    expect(keepDays(d, at(day(1), 1))).toBe(d);
    expect(leftOver(d, at(MON))).toEqual([]);
    const next = keepDays(d, at(day(1)));
    expect(leftOver(next, at(day(1))).map((x) => [x.from, x.steps.map((s) => s.key)])).toEqual([[MON, ['s1:read']]]);
    expect(keepDays(next, at(day(1)))).toBe(next);
  });
  it('does not ask when everything was done, also when it is done late', () => {
    const d = keepDays(make(), at(MON));
    const step = projectPlan(d, p(d), at(MON)).days[0].steps.find((x) => x.kind === 'read')!;
    const done = tickStep(d, step, true, at(MON, 12));
    expect(leftOver(keepDays(done, at(day(1))), at(day(1)))).toEqual([]);
    const late = keepDays(d, at(day(1)));
    expect(leftOver(tickStep(late, step, true, at(day(1), 11)), at(day(1), 12))).toEqual([]);
  });
  it('on top: the next day has both, the days after stay as they were', () => {
    const d = keepDays(make(), at(MON));
    const before = plan(d, 0);
    const out = answerLeft(keepDays(d, at(day(1))), 'top', at(day(1)));
    const after = plan(out, 1);
    expect(after[0]).toEqual(['s1', ...before[1]]);
    expect(after.slice(1)).toEqual(before.slice(2));
    expect(leftOver(out, at(day(1)))).toEqual([]);
    // finished today it stays there, and nothing moves up into its place
    const s1 = projectPlan(out, p(out), at(day(1))).days[0].steps.find((x) => x.key === 's1:read')!;
    expect(plan(tickStep(out, s1, true, at(day(1), 11)), 1)).toEqual(after);
  });
  it('spread: everything moves along in its order, the oldest first', () => {
    const d = keepDays(make(), at(MON));
    const out = answerLeft(keepDays(d, at(day(1))), 'spread', at(day(1)));
    const after = plan(out, 1);
    expect(after[0][0]).toBe('s1');
    expect(after.flat()).toEqual(Array.from({ length: 10 }, (_, i) => `s${i + 1}`));
    expect(after.every((x) => x.length)).toBe(true);
    expect(p(out).onTop).toBeUndefined();
  });
  it('asks again when the day on top is not finished either', () => {
    let d = keepDays(make(), at(MON));
    d = keepDays(answerLeft(keepDays(d, at(day(1))), 'top', at(day(1))), at(day(1)));
    expect(p(d).dayPlan!.steps).toEqual(['s1:read', 's2:read']);
    d = keepDays(d, at(day(2)));
    expect(leftOver(d, at(day(2)))[0].steps.map((x) => x.key)).toEqual(['s1:read', 's2:read']);
    expect(p(d).onTop).toBeUndefined();
  });
  it('counts the days on which the app was not opened', () => {
    const d = keepDays(keepDays(make(), at(MON)), at(day(3)));
    expect(leftOver(d, at(day(3)))[0]).toMatchObject({ from: MON });
    expect(leftOver(d, at(day(3)))[0].steps.map((x) => x.key)).toEqual(['s1:read', 's2:read', 's3:read']);
  });
  it('goes on the next day that is not a day off', () => {
    // Tuesday is free
    const d = keepDays(keepDays(make({ restDays: [2] }), at(MON)), at(day(1)));
    expect(topDay(p(d), at(day(1)))).toBe(day(2));
    const out = answerLeft(d, 'top', at(day(1)));
    expect(plan(out, 1)[0]).toEqual([]);
    expect(plan(out, 1)[1][0]).toBe('s1');
    expect(plan(keepDays(out, at(day(2))), 2)[0][0]).toBe('s1');
  });
  it('works with an own timeline whose bar is over', () => {
    const d = keepDays(make({ catchUp: { until: day(5), from: MON, bars: [{ track: 'units', from: MON, to: MON }] } }), at(MON));
    const open = leftOver(keepDays(d, at(day(1))), at(day(1)));
    expect(open[0].steps.length).toBeGreaterThan(0);
    const out = answerLeft(keepDays(d, at(day(1))), 'top', at(day(1)));
    expect(plan(out, 1)[0]).toEqual(open[0].steps.map((x) => x.s.id));
  });
  it('a paused project is not asked about', () => {
    const d = keepDays(keepDays(make(), at(MON)), at(day(1)));
    const out = keepDays({ ...d, projects: [{ ...p(d), paused: true }] }, at(day(1)));
    expect(leftOver(out, at(day(1)))).toEqual([]);
    expect(p(out).dayPlan).toBeUndefined();
  });
  it('says how long the day gets with each answer', () => {
    const d = keepDays(keepDays(make(), at(MON)), at(day(1)));
    expect(leftMinutes(d, at(day(1)))).toEqual({ day: day(1), top: 70, spread: 35 });
  });
});
