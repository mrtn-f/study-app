import { describe, expect, it } from 'vitest';
import { emptyDataset, type Card, type Dataset, type Item, type Project, type ProjectSession, type QuizSet } from '../src/types';
import { DAILY, dueList, projectPlan, shownSteps, termLine, termMarks, todayFinished, weekPlan } from '../src/lib/projectPlan';
import { habitEarned, habitLinks, ruleText } from '../src/lib/habit';
import { DUE_SCOPE } from '../src/lib/examPlan';
import { queueFor } from '../src/lib/derived';

const DAY = 864e5;
const NOW = new Date(2026, 11, 29, 12).getTime(); // a Tuesday
const doc = (id: string, x: Partial<Item> = {}): Item => ({ id, kind: 'pdf', title: id, folderId: 'f', pages: 20, createdAt: 0, updatedAt: 0, ...x }); // 30 minutes to read
const se = (id: string, date?: string, x: Partial<ProjectSession> = {}): ProjectSession => ({ id, kind: 'lecture', ...(date ? { date } : {}), ...x });
const proj = (x: Partial<Project> = {}): Project => ({ id: 'p', title: 'Statistics', color: '#fff', folderId: 'f', sessions: [], make: [], needs: ['read'], auto: true, createdAt: 0, updatedAt: 0, ...x });
const base = (p: Partial<Project> = {}, x: Partial<Dataset> = {}): Dataset => ({ ...emptyDataset(), projects: [proj(p)], ...x });
const plan = (d: Dataset, now = NOW) => projectPlan(d, d.projects![0], now);
const lectures = (n: number) => ({ sessions: Array.from({ length: n }, (_, i) => se(`l${i + 1}`, `2026-12-${String(i + 1).padStart(2, '0')}`, { itemIds: [`i${i + 1}`] })), items: Array.from({ length: n }, (_, i) => doc(`i${i + 1}`)) });
const keys = (d: ReturnType<typeof plan>) => d.days.map((x) => x.steps.map((s) => s.key));

describe('catch-up mode', () => {
  const { sessions, items } = lectures(10);
  const d = base({ sessions, catchUp: { until: '2027-01-02', from: '2026-12-29' } }, { items });
  it('spreads everything over the days until the date, oldest lecture first', () => {
    const p = plan(d);
    expect(p.days.map((x) => x.day)).toEqual(['2026-12-29', '2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02']);
    expect(p.days.map((x) => x.minutes)).toEqual([60, 60, 60, 60, 60]);
    expect(p.later).toBe(0);
    expect(keys(p)[0]).toEqual(['l1:read', 'l2:read']);
  });
  it('spreads a missed day over the rest', () => {
    const p = plan(d, NOW + 2 * DAY);
    expect(p.days).toHaveLength(3);
    expect(p.days.reduce((n, x) => n + x.minutes, 0)).toBe(300);
    expect(Math.max(...p.days.map((x) => x.minutes))).toBeLessThanOrEqual(120);
  });
  it('keeps days off free, unless every day is one', () => {
    const p = plan(base({ ...d.projects![0], restDays: [3, 5] }, { items }));
    expect(p.days.map((x) => [x.rest, x.minutes > 0])).toEqual([[false, true], [true, false], [false, true], [true, false], [false, true]]);
    expect(p.later).toBe(0);
    expect(plan(base({ ...d.projects![0], restDays: [0, 1, 2, 3, 4, 5, 6] }, { items })).later).toBe(0);
  });
  it('puts everything on today once the day is over', () => {
    const p = plan(d, NOW + 20 * DAY);
    expect(p.days).toHaveLength(1);
    expect(p.days[0].steps).toHaveLength(10);
  });
  it('plans a lecture to come on its day, not before', () => {
    const p = plan(base({ sessions: [se('n', '2026-12-31')], catchUp: { until: '2027-01-02', from: '2026-12-29' } }));
    expect(keys(p)).toEqual([[], [], ['n:read'], [], []]);
  });
  it('ignores lectures after the date', () => {
    expect(plan(base({ sessions: [se('n', '2027-01-20')], catchUp: { until: '2027-01-02', from: '2026-12-29' } })).open).toBe(0);
  });
});

describe('the appointment counts, not its files', () => {
  // 14 lectures are over, 12 have files, 6 are still to come
  const day = (i: number) => new Date(2026, 11, 29 + (i < 14 ? (i - 14) * 2 : (i - 13) * 3), 12).toISOString().slice(0, 10);
  const sessions = Array.from({ length: 20 }, (_, i) => se(`l${i + 1}`, day(i), i < 12 ? { itemIds: [`i${i + 1}`] } : {}));
  const items = Array.from({ length: 12 }, (_, i) => doc(`i${i + 1}`));
  const of = (x: Partial<Project> = {}) => base({ sessions, auto: false, catchUp: { until: '2027-01-30', from: '2026-12-29' }, ...x }, { items });
  const reads = (d: Dataset) => plan(d).days.flatMap((x) => x.steps.filter((s) => s.kind === 'read').map((s) => s.s.id));
  it('plans past lectures without files like the others, in their order', () => {
    const r = reads(of());
    expect([...r].sort()).toEqual(sessions.map((s) => s.id).sort());
    expect(r.indexOf('l13')).toBeGreaterThan(r.indexOf('l12'));
    expect(r.indexOf('l14')).toBeGreaterThan(r.indexOf('l13'));
  });
  it('also on an own timeline', () => {
    const r = reads(of({ catchUp: { until: '2027-01-30', from: '2026-12-29', bars: [{ track: 'units', from: '2026-12-29', to: '2027-01-30' }] } }));
    expect(r).toEqual(expect.arrayContaining(['l13', 'l14']));
  });
  it('a past sheet without a file too, and nothing that is ticked or cancelled', () => {
    const ex = (x: Partial<ProjectSession>) => plan(of({ sessions: [se('e', '2026-12-10', { kind: 'exercise', ...x })] })).open;
    expect([ex({}), ex({ done: 5 }), ex({ off: true })]).toEqual([1, 0, 0]);
  });
});

describe('the plan is the same from the first day to the last file', () => {
  const at = (i: number) => new Date(2026, 11, 8 + i * 4, 12).toISOString().slice(0, 10);
  const needs: Project['needs'] = ['read', 'review', 'cards', 'quiz'];
  const sheets = [3, 7].map((i) => se(`e${i}`, at(i), { kind: 'exercise' }));
  /** the first `files` lectures have slides, and `made` of them everything that is written about them */
  const state = (files: number, made: number, x: Partial<Project> = {}) => {
    const n = (k: number) => Array.from({ length: k }, (_, i) => i + 1);
    const card = (i: number, k: string): Card => ({ id: `c${i}${k}`, deckId: `k${i}`, type: 'basic', front: k, back: k, source: { itemId: `i${i}` }, createdAt: 0, srs: { due: 0, interval: 0, ease: 2.5, reps: 0, lapses: 0 } });
    return base(
      { needs, sessions: [...n(8).map((i) => se(`l${i}`, at(i), i <= files ? { itemIds: [`i${i}`] } : {})), ...sheets], auto: false, catchUp: { until: '2027-01-25', from: '2026-12-29' }, ...x },
      {
        // files of very different lengths
        items: [...n(files).map((i) => doc(`i${i}`, { pages: i * 15 })), ...n(made).map((i) => doc(`t${i}`, { kind: 'note', content: 'word '.repeat(i * 900), made: { kind: 'review', from: [`i${i}`], at: 0 } as never }))],
        decks: n(made).map((i) => ({ id: `k${i}`, title: 'k', folderId: 'f', color: '', createdAt: 0, updatedAt: 0 })),
        cards: n(made).flatMap((i) => 'abcdefghijklmnopqrst'.slice(0, i * 3).split('').map((k) => card(i, k))),
        quizSets: n(made).map((i): QuizSet => ({ id: `q${i}`, title: 'q', sourceItemIds: [`i${i}`], folderId: 'f', questions: Array.from({ length: i * 4 }, (_, k) => ({ id: `${k}`, type: 'tf' as const, front: 'x', truth: true })), createdAt: 0, updatedAt: 0 })),
      },
    );
  };
  const days = (d: Dataset) => plan(d).days.map((x) => x.steps.filter((s) => s.kind !== 'upload').map((s) => s.key));
  const bars: Partial<Project> = { catchUp: { until: '2027-01-25', from: '2026-12-29', bars: [{ track: 'units', from: '2026-12-29', to: '2027-01-20' }, { track: 'second', from: '2027-01-05', to: '2027-01-25' }, { track: 'cards', from: '2026-12-30', to: '2027-01-25' }] } };
  for (const [name, x] of [['spread until a day', {}], ['on an own timeline', bars], ['without a day', { catchUp: undefined }]] as [string, Partial<Project>][])
    it(name, () => {
      const first = days(state(0, 0, x));
      for (const [f, m] of [[3, 0], [3, 2], [8, 5], [8, 8]]) expect(days(state(f, m, x))).toEqual(first);
      if (x.catchUp || !('catchUp' in x)) expect(first.flat().sort()).toEqual([...Array.from({ length: 8 }, (_, i) => ['read', 'text', 'cards', 'quiz'].map((k) => `l${i + 1}:${k}`)).flat(), 'e3:ex', 'e7:ex'].sort());
    });
  it('what isn’t made yet keeps a lecture open, and doesn’t keep a day from being finished', () => {
    const one = state(1, 0, { needs: ['read', 'cards'], sessions: [se('l1', at(1), { itemIds: ['i1'] })] });
    const read = { ...one, items: one.items.map((i) => ({ ...i, readAt: NOW })) };
    expect(plan(read).open).toBe(1);
    expect(plan(read).days.flatMap((x) => x.steps).find((s) => s.kind === 'cards')?.missing).toBe(true);
    expect(todayFinished(read, NOW)).toBe(true);
  });
});

describe('exercises and what is still to come', () => {
  const NOW2 = new Date(2027, 0, 2, 7).getTime(); // a Saturday
  // as in a course that is caught up with: lectures on Mondays, sheets every second Thursday
  const course = (x: Partial<Project> = {}, sheet: Partial<ProjectSession> = {}) => {
    const days = ['2026-11-30', '2026-12-07', '2026-12-14', '2027-01-11', '2027-01-18', '2027-01-25'];
    const sheets = ['2026-12-03', '2026-12-17', '2027-01-07', '2027-01-21'];
    return base({
      make: ['cards', 'quiz'], needs: ['read', 'cards', 'quiz'], catchUp: { until: '2027-02-01', from: '2027-01-02' }, ...x,
      sessions: [...days.map((k, i) => se(`l${i + 1}`, k, i < 3 ? { itemIds: [`i${i + 1}`] } : {})), ...sheets.map((k, i) => se(`e${i + 1}`, k, { kind: 'exercise', itemIds: [`s${i + 1}`], ...sheet }))],
    }, { items: [1, 2, 3].map((i) => doc(`i${i}`)).concat([1, 2, 3, 4].map((i) => doc(`s${i}`, { title: `Sheet ${i}` }))) });
  };
  const order = (d: Dataset) => plan(d, NOW2).days.flatMap((x) => x.steps.map((s) => ({ key: s.key, day: x.day })));
  const day = (d: Dataset, key: string) => order(d).find((x) => x.key === key)?.day;
  const at = (d: Dataset, key: string) => order(d).findIndex((x) => x.key === key);
  const from = '2027-01-02';
  const bars: Partial<Project> = { catchUp: { until: '2027-02-01', from, bars: [{ track: 'units', from, to: '2027-01-15' }, { track: 'second', from, to: '2027-02-01' }, { track: 'cards', from, to: '2027-02-01' }] } };
  for (const [name, x] of [['at the same time', {}], ['one after the other', { catchUp: { until: '2027-02-01', from, order: 'seq' } }], ['on an own timeline', bars]] as [string, Partial<Project>][])
    it(`no sheet before its lectures: ${name}`, () => {
      const d = course(x);
      for (const [e, needs] of [['e1', ['l1']], ['e2', ['l1', 'l2', 'l3']], ['e3', ['l1', 'l2', 'l3']], ['e4', ['l4', 'l5']]] as const) for (const l of needs) expect([e, l, at(d, `${l}:read`) >= 0 && at(d, `${l}:read`) < at(d, `${e}:ex`)]).toEqual([e, l, true]);
      expect(plan(d, NOW2).later).toBe(0);
    });
  it('exercises first stays the user’s choice', () => {
    const d = course({ catchUp: { until: '2027-02-01', from, order: 'rev' } });
    expect(at(d, 'e1:ex')).toBeLessThan(at(d, 'l1:read'));
  });
  it('a sheet to hand in is there in time, with the lectures it is about', () => {
    const d = course({ rules: [{ id: 'r', on: 'exercise', what: 'exercise', title: '', days: 0 }] });
    expect(day(d, 'e3:ex')! <= '2027-01-07').toBe(true);
    expect(at(d, 'l3:read')).toBeLessThan(at(d, 'e3:ex'));
  });
  it('lectures until the last day are in it from their day on, with their cards and quiz', () => {
    for (const d of [course(), course(bars)])
      for (const [l, k] of [['l4', '2027-01-11'], ['l5', '2027-01-18'], ['l6', '2027-01-25']]) for (const what of ['read', 'cards', 'quiz']) expect([l, what, day(d, `${l}:${what}`)! >= k]).toEqual([l, what, true]);
    // whoever makes them
    expect(day(course({ auto: false, make: [] }), 'l4:cards')).toBe(day(course(), 'l4:cards'));
    expect(day(course({ auto: false }), 'l4:read')! >= '2027-01-11').toBe(true);
  });
});

describe('big steps are spread', () => {
  const from = '2026-12-29';
  const big = (x: { kind: string }) => x.kind === 'read' || x.kind === 'exercise';
  const perDay = (p: ReturnType<typeof plan>) => p.days.map((x) => x.steps.filter(big).length);
  // short and long slides, cards for all of them, a sheet for every second lecture, and lectures still to come every week
  const course = (until: string, x: Partial<Project> = {}) => {
    const held = [10, 40, 8, 12, 30, 6, 20, 14];
    const sessions = [
      ...held.map((_, i) => se(`l${i}`, `2026-12-${String(i * 3 + 1).padStart(2, '0')}`, { itemIds: [`i${i}`] })),
      ...[0, 2, 4, 6].map((i) => se(`e${i}`, `2026-12-${String(i * 3 + 2).padStart(2, '0')}`, { kind: 'exercise', itemIds: [`s${i}`] })),
      ...['2027-01-04', '2027-01-11', '2027-01-18'].map((k, i) => se(`n${i}`, k)),
    ];
    return base({ sessions, make: ['cards', 'quiz'], catchUp: { until, from }, ...x }, { items: [...held.map((pages, i) => doc(`i${i}`, { pages })), ...[0, 2, 4, 6].map((i) => doc(`s${i}`))] });
  };
  it('never two on a day while there are enough days', () => {
    for (const order of ['together', 'seq', 'rev', 'new'] as const)
      for (const until of ['2027-01-15', '2027-01-20', '2027-01-30']) {
        const p = projectPlan(course(until, { catchUp: { until, from, order } }), course(until, { catchUp: { until, from, order } }).projects![0], NOW);
        expect([order, until, Math.max(...perDay(p)), p.later]).toEqual([order, until, 1, 0]);
      }
  });
  it('with more of them than days no day stays without one', () => {
    const d = course('2027-01-07');
    const p = projectPlan(d, d.projects![0], NOW);
    expect(p.days).toHaveLength(10);
    expect(perDay(p).reduce((a, b) => a + b)).toBe(13);
    expect(Math.min(...perDay(p))).toBeGreaterThanOrEqual(1);
    expect(Math.max(...perDay(p))).toBe(2);
  });
  it('the lectures a sheet to hand in needs are spread over the days before it', () => {
    const { sessions, items } = lectures(3);
    const d = base({ sessions: [...sessions, se('e', '2027-01-03', { kind: 'exercise', itemIds: ['x'], due: '2027-01-03' })], catchUp: { until: '2027-01-31', from } }, { items: [...items, doc('x')] });
    expect(Math.max(...perDay(plan(d)))).toBe(1);
    expect(plan(d).days.find((x) => x.steps.some((s) => s.key === 'e:ex'))!.day <= '2027-01-03').toBe(true);
  });
  it('on an own timeline too, where its bars leave room', () => {
    const until = '2027-01-30';
    const d = course(until, { catchUp: { until, from, bars: [{ track: 'units', from, to: '2027-01-26' }, { track: 'second', from: '2027-01-02', to: until }, { track: 'cards', from, to: until }] } });
    const p = projectPlan(d, d.projects![0], NOW);
    expect([Math.max(...perDay(p)), p.later]).toEqual([1, 0]);
  });
  it('what was done today counts', () => {
    const d = course('2027-01-20');
    const read = { ...d, items: d.items.map((i) => (i.id === 'i0' ? { ...i, readAt: NOW } : i)) };
    expect(perDay(plan(read))[0]).toBe(1);
  });
});

describe('without a date', () => {
  it('plans about 45 minutes a day and keeps the rest for later', () => {
    const { sessions, items } = lectures(28);
    const p = plan(base({ sessions }, { items }));
    expect(p.days).toHaveLength(14);
    for (const x of p.days) expect(x.minutes).toBeLessThanOrEqual(DAILY * 1.2);
    expect(p.later).toBeGreaterThan(0);
  });
  it('has nothing to do in a paused project', () => {
    const { sessions, items } = lectures(3);
    const d = base({ sessions, paused: true }, { items });
    expect(plan(d).open).toBe(0);
    expect(weekPlan(d, NOW).every((x) => !x.steps.length)).toBe(true);
  });
  it('asks for missing slides, one line per project however many', () => {
    const d = base({ sessions: [se('a', '2026-12-01'), se('b', '2026-12-08'), se('c', '2027-01-05')] });
    const s = plan(d).days[0].steps;
    expect(s.map((x) => [x.kind, x.title])).toEqual([['upload', 'Add the slides of Lecture 1'], ['read', 'Lecture 1'], ['upload', 'Add the slides of Lecture 2']]);
    expect(plan(d).days[0].minutes).toBe(35);
    expect(shownSteps([...s.filter((x) => x.kind === 'upload'), { ...s[0], kind: 'read', title: 'Read' }]).map((x) => [x.title, x.more])).toEqual([['Read', undefined], ['Add the slides of 2 lectures', 2]]);
    expect(shownSteps([s[0], { ...s[1], projectId: 'q' }])).toHaveLength(2);
  });
  it('puts what is due soon first', () => {
    const { sessions, items } = lectures(6);
    const d = base({ sessions: [...sessions, se('e', '2026-12-30', { kind: 'exercise', itemIds: ['sheet'] })] }, { items: [...items, doc('sheet')] });
    expect(plan(d).days[0].steps[0].key).toBe('e:ex');
  });
  it('shows what was done today as done, yesterday’s not at all', () => {
    const { sessions, items } = lectures(2);
    const d = base({ sessions }, { items: [{ ...items[0], readAt: NOW - 3600e3 }, { ...items[1], readAt: NOW - 2 * DAY }] });
    expect(plan(d).days[0].steps.map((x) => [x.key, x.done !== undefined])).toEqual([['l1:read', true]]);
    expect(plan(d).days[0].minutes).toBe(0);
  });
  it('has reading, cards and the quiz of a lecture in this order', () => {
    const { sessions, items } = lectures(1);
    const card = (id: string): Card => ({ id, deckId: 'k', type: 'basic', front: id, back: id, source: { itemId: 'i1' }, createdAt: 0, srs: { due: 0, interval: 0, ease: 2.5, reps: 0, lapses: 0 } });
    const quiz: QuizSet = { id: 'q', title: 'q', sourceItemIds: ['i1'], folderId: 'f', questions: [{ id: 'x', type: 'tf', front: 'x', truth: true }], createdAt: 0, updatedAt: 0 };
    const d = base({ sessions, needs: ['read', 'cards', 'quiz'] }, { items, decks: [{ id: 'k', title: 'k', folderId: 'f', color: '', createdAt: 0, updatedAt: 0 }], cards: [card('a'), card('b')], quizSets: [quiz] });
    expect(plan(d).days.flatMap((x) => x.steps.map((s) => s.kind))).toEqual(['read', 'cards', 'quiz']);
    // only what a lecture needs to be done
    const kinds = (needs?: Project['needs'], rules?: Project['rules']) => plan({ ...d, projects: [proj({ sessions, needs, rules })] }).days.flatMap((x) => x.steps.map((s) => s.kind));
    expect([kinds(), kinds(['read']), kinds(['quiz'])]).toEqual([['read', 'cards'], ['read'], ['quiz']]);
    expect(kinds(['read'], [{ id: 'r', on: 'lecture', what: 'quiz', days: 40 }])).toEqual(['read']);
    // Home counts these cards as the lecture's, not as cards to review
    expect(queueFor(d, DUE_SCOPE, NOW)).toEqual([]);
    expect(queueFor({ ...d, projects: [] }, DUE_SCOPE, NOW)).toHaveLength(2);
  });
});

describe('today and the week', () => {
  const { sessions, items } = lectures(2);
  const two = (x: Partial<Dataset> = {}) => ({ ...base({ sessions: [sessions[0]] }, { items, ...x }), projects: [proj({ sessions: [sessions[0]] }), proj({ id: 'q', title: 'Biology', sessions: [sessions[1]] })] });
  it('puts all projects together for seven days', () => {
    const w = weekPlan(two(), NOW);
    expect(w).toHaveLength(7);
    expect(w[0].steps.map((x) => x.projectId)).toEqual(['p', 'q']);
    expect(w[0].minutes).toBe(60);
  });
  it('is finished once everything planned for today is done', () => {
    const read = (...ids: string[]) => two({ items: items.map((i) => (ids.includes(i.id) ? { ...i, readAt: NOW - 1000 } : i)) });
    expect(todayFinished(two(), NOW)).toBe(false);
    expect(todayFinished(read('i1'), NOW)).toBe(false);
    expect(todayFinished(read('i1'), NOW, 'p')).toBe(true);
    expect(todayFinished(read('i1', 'i2'), NOW)).toBe(true);
    // nothing planned is nothing done
    expect(todayFinished(base(), NOW)).toBe(false);
  });
  it('ticks habits for one project, or for all of them', () => {
    const d = two({ items: items.map((i) => (i.id === 'i1' ? { ...i, readAt: NOW - 1000 } : i)) });
    expect(habitEarned(d, { when: 'project', ref: 'p' }, NOW)).toBe(true);
    expect(habitEarned(d, { when: 'project', ref: 'q' }, NOW)).toBe(false);
    expect(habitEarned(d, { when: 'project', ref: 'gone' }, NOW)).toBe(false);
    expect(habitEarned(d, { when: 'projects' }, NOW)).toBe(false);
    expect(ruleText(d, { id: 'l', habitId: 'h', when: 'project', ref: 'p' })).toContain('Statistics');
  });
  it('links no habit while the link is off', () => {
    const s = { ...emptyDataset().settings, habitLinks: [{ id: 'l', habitId: 'h', when: 'cards' as const }] };
    expect(habitLinks(s)).toHaveLength(1);
    expect(habitLinks({ ...s, calendarLink: false })).toEqual([]);
  });
});

describe('what is due', () => {
  it('lists sheets, tasks, uni tasks and exams by day', () => {
    const d = base(
      { sessions: [se('e1', '2026-12-31', { kind: 'exercise' }), se('late', '2026-12-20', { kind: 'exercise', itemIds: ['s'] }), se('lost', '2026-12-10', { kind: 'exercise' }), se('done', '2027-01-02', { kind: 'exercise', done: 1 }), se('l', '2027-01-04', { tasks: [{ id: 't', title: 'Essay', due: '2027-01-08' }] }), se('far', '2027-02-20', { kind: 'exercise' })] },
      { items: [doc('s')], uniTasks: [{ id: 'u', title: 'E-Test', due: '2027-01-03', course: 'Bio' } as never], exams: [{ id: 'x', title: 'Exam', date: '2027-02-12', folderIds: [], projectId: 'p', createdAt: 0, updatedAt: 0 }] },
    );
    expect(dueList(d, NOW).filter((x) => x.kind !== 'step').map((x) => [x.kind, x.date, x.overdue])).toEqual([['uni', '2027-01-03', false], ['exam', '2027-02-12', false]]);
    // the rest is what the plans have, on the same days
    const steps = dueList(d, NOW).filter((x) => x.kind === 'step');
    expect(steps.map((x) => [x.date, x.step!.key])).toEqual(plan(d).days.flatMap((x) => x.steps.map((s) => [x.day, s.key])));
    expect(steps.find((x) => x.step!.key === 't')?.by).toBe('2027-01-08');
    expect(dueList({ ...d, settings: { ...d.settings, calendarUni: false } }, NOW).some((x) => x.kind === 'uni')).toBe(false);
  });
});

describe('the line of the term', () => {
  it('runs from the first lecture to the exam, with today on it', () => {
    const d = base({ sessions: [se('a', '2026-11-03'), se('b', '2027-01-26')] }, { exams: [{ id: 'x', title: 'Exam', date: '2027-02-12', folderIds: [], projectId: 'p', createdAt: 0, updatedAt: 0 }] });
    const t = termLine(d.projects!, NOW)!;
    expect([t.from, t.to]).toEqual(['2026-10-31', '2027-01-29']);
    expect(t.months.map((m) => m.label)).toEqual(['Nov', 'Dec', 'Jan']);
    expect(t.at(t.from)).toBe(0);
    expect(t.at(t.to)).toBe(100);
    expect(t.today).toBeCloseTo(t.at('2026-12-29'));
  });
  it('needs days', () => {
    expect(termLine([proj({ sessions: [se('a')] })], NOW)).toBeNull();
  });
});

describe('the marks on a line', () => {
  const mark = (id: string, kind: ProjectSession['kind'], date?: string, look = 'open') => ({ s: { id, kind, date } as ProjectSession, look });
  it('exercises without a day take no second line in Time, so the lectures stand in the middle', () => {
    const all = [mark('a', 'lecture', '2026-12-01'), mark('b', 'exercise')];
    expect(termMarks(all, false)).toEqual({ shown: [all[0]], two: false });
    expect(termMarks(all, true).two).toBe(true);
  });
  it('exercises with a day do, cancelled ones don’t', () => {
    expect(termMarks([mark('a', 'lecture', '2026-12-01'), mark('b', 'exercise', '2026-12-03')], false).two).toBe(true);
    expect(termMarks([mark('a', 'lecture', '2026-12-01'), mark('b', 'exercise', '2026-12-03', 'off')], false).two).toBe(false);
  });
});
