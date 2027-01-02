import { describe, expect, it } from 'vitest';
import { emptyDataset, type Dataset, type Item, type Project, type ProjectSession } from '../src/types';
import { guessType, makeName, MAKES, promptOf, PROMPTS, promptsFor, setupOf, typeOf, TYPES, WHOLES, withPrompt } from '../src/lib/projectTypes';
import { addSection, askFor, bucketOf, buckets, createProject, isBehind, moveDocs, needsOf, OLD_EXAMS, placeAll, projectState, removeSection, renameSection, sessionStates, standing, UNSORTED } from '../src/lib/projects';
import { dueList, fileDue, finishFile, firstBars, projectPlan } from '../src/lib/projectPlan';
import { finishProject, KEPT_CARDS, lookBack, neededPercent, newPlan, points, reopenProject } from '../src/lib/projectWeek';
import { markForReview } from '../src/lib/uniLinks';

const DAY = 864e5;
const NOW = new Date(2026, 11, 29, 12).getTime(); // a Tuesday
const doc = (id: string, x: Partial<Item> = {}): Item => ({ id, kind: 'pdf', title: id, folderId: 'f', pages: 20, createdAt: 0, updatedAt: 0, ...x }); // 30 minutes to read
const se = (id: string, date?: string, x: Partial<ProjectSession> = {}): ProjectSession => ({ id, kind: 'lecture', ...(date ? { date } : {}), ...x });
const proj = (x: Partial<Project> = {}): Project => ({ id: 'p', title: 'Statistics', color: '#fff', folderId: 'f', sessions: [], make: [], needs: ['read'], auto: false, createdAt: 0, updatedAt: 0, ...x });
const base = (p: Partial<Project> = {}, x: Partial<Dataset> = {}): Dataset => ({ ...emptyDataset(), folders: [{ id: 'f', name: 'Statistics', parentId: null, color: '#fff', createdAt: 0 }], projects: [proj(p)], ...x });
const P = (d: Dataset) => d.projects![0];

describe('the kinds', () => {
  it('each one only offers what has a prompt, and starts with things it offers', () => {
    expect(TYPES.map((t) => t.id)).toEqual(['course', 'research', 'language', 'book', 'talk', 'mix']);
    for (const t of TYPES) {
      for (const m of t.on) expect(t.make).toContain(m);
      for (const m of promptsFor(t)) expect(PROMPTS[m].length, m).toBeGreaterThan(40);
    }
    expect(TYPES.find((t) => t.id === 'mix')!.make.slice().sort()).toEqual(MAKES.map((m) => m.id).sort());
    expect(TYPES.find((t) => t.id === 'mix')!.whole.slice().sort()).toEqual(WHOLES.map((m) => m.id).sort());
  });
  it('a project from before there were kinds is a course; a school has lessons', () => {
    expect(typeOf(proj()).id).toBe('course');
    expect(typeOf(proj({ school: true })).unit.one).toBe('Lesson');
    expect(makeName(typeOf(proj({ school: true })), 'review')).toBe('Lesson explained');
    expect(makeName(typeOf(proj({ type: 'talk' })), 'paper')).toBe('Source summary');
  });
  it('guesses from the name, then from the files', () => {
    expect(guessType('Chinese HSK 2')).toBe('language');
    expect(guessType('Bachelor thesis')).toBe('research');
    expect(guessType('Seminar: privacy')).toBe('talk');
    expect(guessType('Biology', ['Lecture 1.pdf', 'Lecture 2.pdf', 'Sheet 1.pdf'])).toBe('course');
    expect(guessType('Sleep', ['Walker 2017.pdf', 'Diekelmann 2010.pdf'])).toBe('research');
    expect(guessType('My thing')).toBeUndefined();
  });
  it('keeps only prompts that differ from the default', () => {
    const p = withPrompt(proj({ type: 'research', needs: undefined }), 'paper', 'Short.');
    expect(promptOf(p, 'paper')).toEqual({ text: 'Short.', own: true });
    expect(withPrompt(p, 'paper', PROMPTS.paper).prompts).toBeUndefined();
    expect(withPrompt(proj(), 'review', 'Mine').reviewPrompt).toBe('Mine');
    expect(setupOf(p)).toEqual({ type: 'research', make: [], auto: false, prompts: { paper: 'Short.' } });
  });
});

describe('papers', () => {
  const files = [doc('a', { title: 'Walker 2017.pdf' }), doc('b', { title: 'Lecture 3 by Smith.pdf' }), doc('n', { kind: 'note', title: 'Introduction', content: 'x' })];
  const d = placeAll(base({ type: 'research', make: ['paper', 'facts'], auto: true }, { items: files }), 'p', ['a', 'b', 'n'], NOW);
  it('each is a unit of its own, a note is a chapter, and each gets its texts', () => {
    expect(P(d).sessions.map((s) => [s.kind, s.title])).toEqual([['exercise', 'Introduction'], ['lecture', 'Lecture 3 by Smith'], ['lecture', 'Walker 2017']]);
    expect(d.wishes!.map((w) => [w.write!.kind, w.write!.itemIds[0]])).toEqual([['paper', 'b'], ['facts', 'b'], ['paper', 'a'], ['facts', 'a']]);
    expect(d.wishes![0].write!.extra).toContain('in two minutes');
  });
  it('is counted, never behind', () => {
    expect(standing(P(d), projectState(d, P(d), NOW))).toBe('0 of 2 papers read');
    expect(sessionStates(d, P(d), NOW).some((x) => isBehind(x, P(d)))).toBe(false);
  });
  it('moves between themes and stays the same unit', () => {
    const s = addSection(d, 'p', 'Memory');
    const m = moveDocs(s.data, 'p', ['a'], s.id);
    expect(buckets(m, P(m)).map((b) => [b.title, b.docs.map((i) => i.id)])).toEqual([['Without a theme', ['b']], ['Memory', ['a']], ['Own chapters', ['n']]]);
    expect(P(m).sessions.find((x) => x.itemIds?.includes('a'))!.asked).toEqual(['paper', 'facts']);
    const r = renameSection(m, 'p', s.id, 'Sleep');
    expect(buckets(r, P(r))[1].title).toBe('Sleep');
    const gone = removeSection(r, 'p', '#g:Sleep');
    expect(buckets(gone, P(gone))[0].docs).toHaveLength(2);
  });
});

describe('arranging the files of a course', () => {
  const items = ['l1', 'l2', 's1', 'x'].map((i) => doc(i, { title: { l1: 'Lecture 1.pdf', l2: 'Lecture 2.pdf', s1: 'Sheet 1.pdf', x: 'Klausur 2024.pdf' }[i] }));
  const d = placeAll(base({ sessions: [se('a', '2026-12-01'), se('b', '2026-12-08'), se('e', '2026-12-03', { kind: 'exercise' })], make: ['review'], auto: true }, { items }), 'p', items.map((i) => i.id), NOW);
  it('sorts by number, old exams apart', () => {
    expect(['l1', 'l2', 's1', 'x'].map((i) => bucketOf(d, P(d), i))).toEqual(['a', 'b', 'e', OLD_EXAMS]);
  });
  it('a moved file takes what was asked for it along, nothing is written again', () => {
    const c = addSection(d, 'p', 'Extra', 'lecture', NOW, 'c');
    const m = moveDocs(c.data, 'p', ['l2'], 'c');
    expect(bucketOf(m, P(m), 'l2')).toBe('c');
    expect(P(m).sessions.find((s) => s.id === 'c')!.asked).toEqual(['review']);
    expect(P(m).sessions.find((s) => s.id === 'b')).toMatchObject({ itemIds: [], asked: undefined });
    expect(m.wishes).toHaveLength(d.wishes!.length);
  });
  it('can be taken out and is not put back by itself', () => {
    const m = moveDocs(d, 'p', ['l1', 'x'], UNSORTED);
    expect(bucketOf(m, P(m), 'l1')).toBe(UNSORTED);
    expect([...P(m).skip!].sort()).toEqual(['l1', 'x']);
    expect(bucketOf(moveDocs(m, 'p', ['x'], OLD_EXAMS), P(moveDocs(m, 'p', ['x'], OLD_EXAMS)), 'x')).toBe(OLD_EXAMS);
  });
  it('a section with a name keeps its files in the folder when it goes', () => {
    const m = removeSection(moveDocs(addSection(d, 'p', 'Extra', 'lecture', NOW, 'c').data, 'p', ['l2'], 'c'), 'p', 'c');
    expect(m.items).toHaveLength(4);
    expect(bucketOf(m, P(m), 'l2')).toBe(UNSORTED);
  });
});

describe('what a lecture needs to be done', () => {
  const review = doc('r', { kind: 'note', title: 'Review: Lecture 1', content: 'x '.repeat(900), made: { kind: 'review', from: ['i'], at: 1 } });
  const make = (needs: Project['needs'], x: Partial<Item> = {}, own?: Project['needs']) => {
    const d = base({ needs, sessions: [se('a', '2026-12-01', own ? { needs: own } : {})] }, { items: [doc('i', x), review] });
    return { d: { ...d, projects: [{ ...P(d), sessions: [{ ...P(d).sessions[0], itemIds: ['i'] }] }] }, done: () => sessionStates({ ...d, projects: [{ ...P(d), sessions: [{ ...P(d).sessions[0], itemIds: ['i'] }] }] }, { ...P(d), sessions: [{ ...P(d).sessions[0], itemIds: ['i'] }] }, NOW)[0].done };
  };
  it('the slides only, unless the project asks for more', () => {
    expect(make(['read'], { readAt: 5 }).done()).toBe(true);
    expect(make(['read', 'review'], { readAt: 5 }).done()).toBe(false);
    expect(make(['review'], { readAt: 5 }).done()).toBe(false);
  });
  it('one lecture can differ', () => {
    const x = make(['read', 'review'], { readAt: 5 }, ['read']);
    expect(x.done()).toBe(true);
    expect(needsOf(P(x.d), P(x.d).sessions[0])).toEqual(['read']);
  });
  it('the review gets a step of its own in the plan', () => {
    const d = make(['review'], { readAt: 5 }).d;
    expect(projectPlan(d, P(d), NOW).days[0].steps.map((s) => s.kind)).toEqual(['text']);
  });
});

describe('rules for due days', () => {
  const rules: Project['rules'] = [{ id: 'r1', on: 'lecture', what: 'read', days: 2 }, { id: 'r2', on: 'lecture', what: 'task', title: 'Ask questions', days: 1 }];
  const d = base({ rules, sessions: [se('a', '2026-12-28', { itemIds: ['i'] }), se('b', '2026-12-25', { itemIds: ['k'] })] }, { items: [doc('i'), doc('k')] });
  it('give reading and own tasks their day, and say what is late', () => {
    expect(dueList(d, NOW).map((x) => [x.key, x.date, x.overdue])).toEqual([['p:b:r2', '2026-12-26', true], ['p:b:read', '2026-12-27', true], ['p:a:r2', '2026-12-29', false], ['p:a:read', '2026-12-29', false]]);
  });
});

describe('the order of a plan', () => {
  const items = [1, 2, 3, 4].flatMap((n) => [doc(`l${n}`), doc(`e${n}`)]);
  const sessions = [1, 2, 3, 4].flatMap((n) => [se(`l${n}`, `2026-12-0${n}`, { itemIds: [`l${n}`] }), se(`e${n}`, `2026-12-0${n}`, { kind: 'exercise', itemIds: [`e${n}`] })]);
  const order = (o: NonNullable<Project['catchUp']>['order']) => projectPlan(base({ sessions, catchUp: { until: '2027-01-02', from: '2026-12-29', order: o } }, { items }), proj({ sessions, catchUp: { until: '2027-01-02', from: '2026-12-29', order: o } }), NOW).days.flatMap((x) => x.steps.map((s) => s.s.kind[0])).join('');
  it('lectures first, exercises first, or together', () => {
    expect(order('seq')).toBe('lllleeee');
    expect(order('rev')).toBe('eeeellll');
    expect(order('together')).toBe('lelelele');
  });
  it('an own timeline keeps each track inside its bar', () => {
    const bars = [{ track: 'units' as const, from: '2026-12-29', to: '2026-12-30' }, { track: 'second' as const, from: '2026-12-31', to: '2027-01-02' }];
    const p = proj({ sessions, catchUp: { until: '2027-01-02', from: '2026-12-29', bars } });
    const r = projectPlan(base({}, { items, projects: [p] }), p, NOW);
    expect(r.days.map((x) => x.steps.map((s) => s.s.kind[0]).join(''))).toEqual(['ll', 'll', 'e', 'ee', 'e']);
    expect(r.later).toBe(0);
  });
  it('says what has no room with the minutes of a day', () => {
    const p = proj({ sessions, catchUp: { until: '2027-01-02', from: '2026-12-29', minutes: 30, bars: firstBars(['units', 'second'], '2026-12-29', '2027-01-02') } });
    const r = projectPlan(base({}, { items, projects: [p] }), p, NOW);
    expect(r.later).toBeGreaterThan(0);
    expect(r.missing!.second).toBeGreaterThan(0);
  });
});

describe('marked for review', () => {
  const d = base({ sessions: [se('a', '2026-12-01', { itemIds: ['i'] })] }, { items: [doc('i'), doc('o', { folderId: null })] });
  it('files of a project are due when it plans them, others when they are marked', () => {
    expect(fileDue(d, d.items[0], NOW)).toBe(true);
    expect(fileDue(d, d.items[1], NOW)).toBe(false);
    const m = markForReview(d, 'o', '2026-12-29');
    expect(fileDue(m, m.items[1], NOW)).toBe(true);
    expect(dueList(m, NOW).map((x) => [x.kind, x.item?.id])).toEqual([['file', 'o'], ['step', undefined]]);
    // one that is marked and planned stands there once
    expect(dueList(markForReview(d, 'i', '2026-12-29'), NOW).map((x) => [x.kind, x.item?.id])).toEqual([['file', 'i']]);
  });
  it('finished ticks the lecture too', () => {
    const f = finishFile(d, 'i', NOW);
    expect(f.items[0].readAt).toBeTruthy();
    expect(fileDue(f, f.items[0], NOW)).toBe(false);
    expect(sessionStates(f, P(f), NOW)[0].done).toBe(true);
  });
});

describe('points, looking back and finishing', () => {
  it('adds the sheets up and says what the others must bring', () => {
    const ex = (id: string, got?: number) => se(id, undefined, { kind: 'exercise', ...(got !== undefined ? { points: { got, of: 20 } } : {}) });
    const p = proj({ admission: 50, sessions: [ex('a', 8), ex('b', 8), ex('c'), ex('d')] });
    expect(points(p)).toEqual({ got: 16, of: 40, percent: 40, sheets: 2 });
    expect(neededPercent(p)).toBe(60);
    expect(neededPercent({ ...p, sessions: p.sessions.slice(0, 2) })).toBe(101);
    expect(neededPercent({ ...p, sessions: [ex('a', 20), ex('b', 20), ex('c')] })).toBe(0);
  });
  it('once a week: what was done and what slipped', () => {
    const d = base({ sessions: [se('a', '2026-12-21', { itemIds: ['i'] }), se('b', '2026-12-22', { itemIds: ['k'] }), se('c', '2026-12-28', { itemIds: ['m'] })] }, { items: [doc('i', { readAt: NOW - 4 * DAY }), doc('k'), doc('m')] });
    const l = lookBack(d, P(d), NOW)!;
    expect([l.week, l.done, l.slipped]).toEqual(['2026-12-28', ['Lecture 1'], ['Lecture 2']]);
    expect(l.offer!.plan.until > '2026-12-29').toBe(true);
    expect(lookBack(d, { ...P(d), lookedBack: '2026-12-28' }, NOW)).toBeUndefined();
    expect(newPlan(d, { ...P(d), sessions: [] }, NOW)).toBeUndefined();
  });
  it('a finished project keeps a few of its cards coming, and can be taken up again', () => {
    const d = base({ catchUp: { until: '2027-01-02', from: '2026-12-29' } }, { deckGroups: [{ id: 'g', title: 'Statistics', parentId: null, color: '', createdAt: 0, updatedAt: 0 }] });
    d.projects![0].cardsAt = { group: 'g', at: 'f' };
    const f = finishProject(d, 'p', NOW);
    expect(P(f)).toMatchObject({ finished: NOW, paused: true, catchUp: undefined });
    expect(f.deckGroups[0].study).toMatchObject({ reviewsPerDay: KEPT_CARDS });
    const r = reopenProject(f, 'p');
    expect([P(r).paused, r.deckGroups[0].study?.reviewsPerDay, r.deckGroups[0].study?.newPerDay]).toEqual([undefined, undefined, undefined]);
  });
});

describe('a new project', () => {
  it('takes its kind, goals, pace and own sessions', () => {
    const r = createProject(base(), { title: 'Python', color: '#fff', type: 'book', make: ['chapter'], auto: true, pace: { n: 2, from: '2026-12-29' }, goals: [{ id: 'g', title: 'Done', date: '2027-02-01' }], prompts: {}, sessions: [se('c1'), se('c2'), se('c3')] }, NOW, 'q');
    const p = r.data.projects![1];
    expect(p).toMatchObject({ type: 'book', pace: { n: 2 } });
    expect('prompts' in p).toBe(false);
    expect(sessionStates(r.data, p, NOW).map((x) => x.due)).toEqual(['2027-01-01', '2027-01-04', '2027-01-08']);
  });
  it('a growing sheet is asked for with every lecture', () => {
    const d = askFor(base({ keep: ['sheet'], make: ['cards'], sessions: [se('a', '2026-12-01', { itemIds: ['i'] })] }, { items: [doc('i')] }), 'p', 'a');
    expect(d.wishes!.map((w) => [w.project!.make, w.write?.replace, w.write?.grow])).toEqual([['cards', undefined, undefined], ['sheet', 'sheet_p', true]]);
  });
});
