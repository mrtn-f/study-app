import { describe, expect, it } from 'vitest';
import { emptyDataset, type Dataset, type Item, type Project, type ProjectSession } from '../src/types';
import { bringBack, buckets, carrySessions, createProject, editProject, examIsFree, removeProject, everySecondWeek, followDates, otherWeeks, isOldExam, moveDocs, OLD_EXAMS, onDay, patchSession, placeAll, projectOf, removeSession, sessionStates, settle, tasksOfSession } from '../src/lib/projects';
import { projectLecture } from '../mcp/projects';

const NOW = new Date(2027, 0, 2, 7).getTime();
const EXAMS = ['Exam1.pdf', 'Exam1_solutions.pdf', 'Exam2.pdf', 'Exam2_solutions.pdf'];
const doc = (id: string, title: string): Item => ({ id, kind: 'pdf', title, folderId: 'f', fileId: `x${id}`, createdAt: 5, updatedAt: 5 });
const se = (id: string, date?: string, x: Partial<ProjectSession> = {}): ProjectSession => ({ id, kind: 'lecture', ...(date ? { date } : {}), ...x });
const world = (p: Partial<Project> = {}, x: Partial<Dataset> = {}): Dataset => ({
  ...emptyDataset(), folders: [{ id: 'f', name: 'DP', parentId: null, color: '', createdAt: 0 }], items: EXAMS.map((t, i) => doc(`e${i}`, t)),
  projects: [{ id: 'p', title: 'DP', color: '#fff', folderId: 'f', make: ['review', 'cards', 'quiz'], auto: true, createdAt: 1, updatedAt: 1, sessions: [se('l13', '2026-12-07'), se('l14', '2026-12-08')], ...p }], ...x,
});
const P = (d: Dataset) => projectOf(d, 'p')!;
const inLectures = (d: Dataset) => P(d).sessions.flatMap((s) => s.itemIds ?? []);
const course = (...days: [string, string][]) => [{ name: 'VO', kind: 'lecture' as const, dates: days.map(([id, date]) => ({ id, date, time: '10:15' })) }];

describe('old exams stay where they are put', () => {
  it('all four files, moved one after the other', () => {
    let d = placeAll(world(), 'p', [], NOW);
    for (const i of ['e0', 'e1', 'e2', 'e3']) d = settle(moveDocs(d, 'p', [i], OLD_EXAMS, NOW), NOW);
    expect([...P(d).oldExams!].sort()).toEqual(['e0', 'e1', 'e2', 'e3']);
    expect(inLectures(d)).toEqual([]);
    expect(d.wishes ?? []).toEqual([]);
    // what an older version of the app goes by, so it leaves them alone
    expect([...P(d).skip!].sort()).toEqual(['e0', 'e1', 'e2', 'e3']);
  });
  it('one that another device put into a lecture too leaves it again, and nothing is written about it', () => {
    const wish = { id: 'pj_l13_review', at: 1, project: { id: 'p', sessionId: 'l13', make: 'review' as const } };
    const d = settle(world({ oldExams: ['e3', 'e1', 'e2'], skip: ['e0'], sessions: [se('l13', '2026-12-07', { itemIds: ['e1'], asked: ['review'] }), se('l14', '2026-12-08', { itemIds: ['e2'] }), se('se_e3', undefined, { itemIds: ['e3'], title: 'Exam2_solutions' })] }, { wishes: [wish] }), NOW);
    expect(P(d).sessions.map((s) => [s.id, s.itemIds, s.asked])).toEqual([['l13', [], undefined], ['l14', [], undefined]]);
    expect(P(d).oldExams).toEqual(['e3', 'e1', 'e2']);
    expect(d.wishes).toEqual([]);
    expect(settle(d, NOW)).toBe(d);
  });
  it('knows them by their names, and lectures about exams are none', () => {
    for (const t of EXAMS) expect(isOldExam({ type: 'course' }, t)).toBe(true);
    for (const t of ['Lecture 3.pdf', 'Exam preparation.pdf', 'Example 2.pdf', 'Section13.pdf']) expect(isOldExam({ type: 'course' }, t)).toBe(false);
    expect([...P(placeAll(world(), 'p', ['e0', 'e1', 'e2', 'e3'], NOW)).oldExams!].sort()).toEqual(['e0', 'e1', 'e2', 'e3']);
  });
  it('one can go to a lecture again', () => {
    const d = settle(moveDocs(moveDocs(world(), 'p', ['e0'], OLD_EXAMS, NOW), 'p', ['e0'], 'l13', NOW), NOW);
    expect(P(d).sessions[0].itemIds).toEqual(['e0']);
    expect(P(d).oldExams ?? []).not.toContain('e0');
  });
});

describe('appointments in Manage project', () => {
  const two = () => world({ courses: [{ id: 'VO', kind: 'lecture' }], sessions: [se('a', '2027-01-11', { time: '10:15', course: 'VO', itemIds: ['e0'] }), se('b', '2027-01-18', { time: '10:15', course: 'VO' })], skip: ['e1', 'e2', 'e3'] });
  const same = course(['a', '2027-01-11'], ['b', '2027-01-18']);
  it('a cancelled one is listed, and its files can be moved', () => {
    const d = patchSession(two(), 'p', 'a', { off: true });
    expect(buckets(d, P(d))[0]).toMatchObject({ id: 'a', off: true, sub: expect.stringMatching(/11 Jan, cancelled$/) });
    const m = moveDocs(d, 'p', ['e0'], 'b', NOW);
    expect(P(m).sessions.map((s) => s.itemIds)).toEqual([[], ['e0']]);
    // and into it, without making it take place
    expect(P(moveDocs(m, 'p', ['e0'], 'a', NOW)).sessions[0]).toMatchObject({ off: true, itemIds: ['e0'] });
  });
  it('a deleted one is gone, MyCalendar doesn’t bring it back, the user can', () => {
    const d = removeSession(two(), 'p', P(two()).sessions[0]);
    expect(sessionStates(d, P(d), NOW).map((x) => x.s.id)).toEqual(['b']);
    expect(buckets(d, P(d)).map((b) => b.id)).not.toContain('a');
    expect(P(d).skip).toContain('e0');
    expect(followDates(P(d), same, NOW)).toBe(P(d).sessions);
    // a new date near it is a new one
    const more = followDates(P(d), course(['b', '2027-01-18'], ['c', '2027-01-12']), NOW);
    expect(more.find((s) => s.id === 'c')).toMatchObject({ date: '2027-01-12' });
    expect(sessionStates(bringBack(d, 'p'), P(bringBack(d, 'p')), NOW)).toHaveLength(2);
  });
  it('a moved one stays on its day until MyCalendar moves it', () => {
    const d0 = two();
    const d = patchSession(d0, 'p', 'a', onDay(P(d0).sessions[0], '2027-01-18', '14:00'));
    expect(P(d).sessions[0]).toMatchObject({ date: '2027-01-18', time: '14:00', moved: { date: '2027-01-11', time: '10:15' } });
    expect(followDates(P(d), same, NOW)).toBe(P(d).sessions);
    // its uni task is still found
    expect(tasksOfSession(P(d).sessions[0], [{ id: 't', title: 'VO', course: 'VO', date: '2027-01-11' }])).toHaveLength(1);
    expect(followDates(P(d), course(['a', '2027-01-13'], ['b', '2027-01-18']), NOW)[0]).toMatchObject({ date: '2027-01-13', moved: undefined });
    expect(onDay(P(d).sessions[0], '2027-01-11', '10:15').moved).toBeUndefined();
  });
  it('the connector cancels and moves too', () => {
    const r = projectLecture(two(), { project: 'DP', lecture: 'b', cancelled: true, day: '2027-01-20' }, NOW).d;
    expect(P(r).sessions[1]).toMatchObject({ off: true, date: '2027-01-20', time: '10:15' });
    expect(projectLecture(two(), { project: 'DP', documents: ['Exam1.pdf'], to: 'nowhere' }, NOW).d.projects![0].skip).toContain('e0');
  });
  it('a weekly series becomes every second week, and its sheets follow their numbers', () => {
    const days = ['2026-10-15', '2026-10-22', '2026-10-29', '2026-11-05', '2026-11-12'];
    const d = world({ courses: [{ id: 'UE', kind: 'exercise' }], sessions: days.map((k, i) => se(`x${i + 1}`, k, { kind: 'exercise', course: 'UE', time: '10:15', ...(i < 3 ? { itemIds: [`s${i + 1}`] } : {}) })) }, { items: [1, 2, 3].map((i) => doc(`s${i}`, `Exercise Sheet ${i}.pdf`)) });
    expect(otherWeeks(P(d), P(d).sessions[2]).map((s) => s.id)).toEqual(['x2', 'x4']);
    const r = everySecondWeek(d, 'p', 'x3', NOW);
    expect(sessionStates(r, P(r), NOW).map((x) => [x.s.id, x.no, x.docs.map((i) => i.id)])).toEqual([['x1', 1, ['s1']], ['x3', 2, ['s2']], ['x5', 3, ['s3']]]);
    // MyCalendar still has every week
    const weekly = [{ name: 'UE', kind: 'exercise' as const, dates: days.map((date, i) => ({ id: `x${i + 1}`, date, time: '10:15' })) }];
    expect(followDates(P(r), weekly, NOW)).toBe(P(r).sessions);
  });
});

describe('appointments changed while a project is edited', () => {
  const calendar = course(['c1', '2027-01-11'], ['c2', '2027-01-18'], ['c3', '2027-01-25']).map((c) => ({ ...c, name: 'VO' }));
  it('moved, cancelled, deleted and new ones arrive, the rest stays as it is now', () => {
    const start = world({ courses: [{ id: 'VO', kind: 'lecture' }], sessions: [se('c1', '2027-01-11', { course: 'VO', time: '10:15' }), se('c2', '2027-01-18', { course: 'VO', time: '10:15' }), se('own', '2027-01-20'), se('own2', '2027-01-21', { itemIds: ['e0'] }), se('q')] }, { wishes: [{ id: 'w', at: 1, project: { id: 'p', sessionId: 'own2', make: 'review' } }] });
    const before = P(start);
    let draft = patchSession(start, 'p', 'c1', onDay(before.sessions[0], '2027-01-13', '10:15'), NOW);
    draft = patchSession(draft, 'p', 'own', { off: true }, NOW);
    for (const i of ['c2', 'own2']) draft = removeSession(draft, 'p', P(draft).sessions.find((s) => s.id === i)!);
    draft = { ...draft, projects: [{ ...P(draft), sessions: [...P(draft).sessions, se('new', '2027-02-01')] }] };
    // meanwhile another lecture was finished
    const now = patchSession(start, 'p', 'q', { done: NOW }, NOW);
    const out = carrySessions(editProject(now, 'p', { ...before, calendar, catchUp: undefined, sessions: undefined }, NOW), 'p', before, P(draft), NOW);
    const s = (id: string) => P(out).sessions.find((x) => x.id === id);
    expect(s('c1')).toMatchObject({ date: '2027-01-13', moved: { date: '2027-01-11' } });
    expect(s('c2')).toMatchObject({ gone: true });
    expect(s('c3')).toMatchObject({ date: '2027-01-25' });
    expect(s('own')!.off).toBe(true);
    expect(s('own2')).toBeUndefined();
    expect(s('q')!.done).toBe(NOW);
    expect(s('new')!.date).toBe('2027-02-01');
    expect([P(out).skip, out.wishes]).toEqual([['e0'], []]);
    // MyCalendar doesn't take any of it back
    expect(followDates(P(out), calendar, NOW)).toEqual(P(out).sessions);
  });
  it('nothing changed, nothing happens to the appointments', () => {
    const d = world();
    expect(P(carrySessions(d, 'p', P(d), P(d), NOW)).sessions).toEqual(P(d).sessions);
  });
});

describe('an exam of MyCalendar chosen for a project', () => {
  const o = { title: 'DP', color: '', make: [], auto: false, folderId: 'f' } as const;
  const exam = { title: 'DP exam', date: '2027-02-10', eventId: 'ev' };
  const made = () => createProject(world({}, { projects: [] }), { ...o, make: [], exams: [exam] }, NOW, 'p').data;
  it('can be chosen again after its project was deleted, without a second exam plan', () => {
    const d = made();
    expect([examIsFree(d, 'q', 'ev'), examIsFree(d, 'p', 'ev')]).toEqual([false, true]);
    const gone = removeProject(d, 'p');
    expect(examIsFree(gone, 'q', 'ev')).toBe(true);
    const again = createProject(gone, { ...o, make: [], exams: [exam] }, NOW, 'q').data;
    expect(again.exams).toMatchObject([{ id: d.exams![0].id, projectId: 'q', eventId: 'ev', folderIds: ['f'] }]);
    expect(examIsFree(again, 'p2', 'ev')).toBe(false);
  });
  it('taken off and chosen again in the same window stays the same exam', () => {
    const d = made();
    const out = editProject(d, 'p', { ...o, make: [], exams: [exam] }, NOW);
    expect(out.exams).toHaveLength(1);
    expect(out.exams![0].id).toBe(d.exams![0].id);
    expect(editProject(d, 'p', { ...o, make: [], exams: [] }, NOW).exams).toEqual([]);
  });
});
