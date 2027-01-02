import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import { emptyDataset, type Dataset, type Item, type Project } from '../src/types';
import { addStudyFile, packStudyFile, projectBundle, readStudyFile, type ProjectExportOptions } from '../src/lib/studyFile';
import { growId, sessionStates, settle } from '../src/lib/projects';

const ALL: ProjectExportOptions = { comments: true, cards: true, progress: true };
const base = { folderId: 'OLD-folder', createdAt: 1, updatedAt: 1 };
const srs = { due: 5, interval: 9, ease: 2, reps: 3, lapses: 1 };
const ask = { id: 'ask1', q: 'why SECRETQUESTION', a: 'because', at: 1 };

const project: Project = {
  id: 'OLD-p', title: 'Algebra', color: '#a896f5', folderId: 'OLD-folder', make: ['review', 'cards', 'quiz'], auto: true, keep: ['sheet'],
  courses: [{ id: 'Linear Algebra', kind: 'lecture' }],
  sessions: [
    {
      id: 'OLD-s1', kind: 'lecture', date: '2026-10-01', time: '10:15', course: 'Linear Algebra', itemIds: ['OLD-slides'], done: 11, asked: ['review', 'cards', 'summary'],
      tasks: [{ id: 'OLD-task', title: 'Read it', done: 12 }], ruled: { 'OLD-rule': 13 }, uniTasks: [{ id: 'OLD-uni', title: 'Uni', done: 14 }],
    },
    { id: 'OLD-s2', kind: 'exercise', title: 'Sheet 1', points: { got: 3, of: 4 }, itemIds: ['OLD-outside'] },
  ],
  oldExams: ['OLD-exam-doc'], skip: ['OLD-loose', 'OLD-nowhere'], rules: [{ id: 'OLD-rule', on: 'lecture', what: 'task', title: 'Repeat', days: 2 }],
  needs: ['read'], goals: [{ id: 'OLD-goal', title: 'Hand in', date: '2027-02-01' }], about: 'matrices', prompts: { summary: 'short' },
  catchUp: { until: '2027-02-01', from: '2027-01-01', bars: [{ track: 'units', from: '2027-01-01', to: '2027-01-09' }], shares: { '2027-01-02': { units: 2 } } },
  compare: { cols: [{ id: 'q', name: 'Question' }], rows: [{ itemId: 'OLD-slides', cells: { q: { text: 'what', page: 2 } } }], agree: 'see [[id:OLD-slides|here]]', at: 1 },
  map: { topics: [{ id: 't1', name: 'Rank', text: 'x', items: [{ itemId: 'OLD-slides' }] }], links: [], from: ['OLD-slides'], at: 1 },
  finished: 20, paused: true, lookedBack: '2026-12-28', createdAt: 1, updatedAt: 1,
};

const slides: Item = {
  ...base, id: 'OLD-slides', kind: 'pdf', title: 'Lecture 1.pdf', fileId: 'OLD-file', page: 4, readAt: 7, lastOpenedAt: 8, leftOff: { at: 1, f: 0, frac: 0 },
  comments: [{ id: 'c1', quote: 'x', text: 'SECRETCOMMENT', createdAt: 1 }], asks: [ask], wsDocs: ['OLD-nowhere'],
};
const note = (id: string, title: string, more: Partial<Item> = {}): Item => ({ ...base, id, kind: 'note', title, content: 'see [[id:OLD-slides]]', ...more });
const made = (kind: 'review' | 'sheet' | 'outline') => ({ made: { kind, from: ['OLD-slides'], at: 1 } });

const data = (): Dataset => ({
  ...emptyDataset(),
  folders: [
    { id: 'OLD-folder', name: 'Algebra', parentId: null, color: '#000', createdAt: 1 },
    { id: 'f_ex_OLD-p', name: 'Exercises', parentId: 'OLD-folder', color: '#000', createdAt: 1 },
    { id: 'OLD-else', name: 'Else', parentId: null, color: '#000', createdAt: 1 },
  ],
  items: [
    slides,
    note('OLD-outside', 'Sheet', { folderId: 'OLD-else' }),
    note('OLD-exam-doc', 'Old exam', { folderId: 'f_ex_OLD-p' }),
    note('OLD-loose', 'Loose'),
    note('made_pj_OLD-s1_review', 'Review', made('review')),
    note('sheet_OLD-p', 'Project overview', made('sheet')),
    note('made_pj_OLD-p_outline', 'Outline', made('outline')),
    note('OLD-private', 'Private', { folderId: 'OLD-else' }),
  ],
  decks: [
    { id: 'OLD-deck', title: 'Cards', folderId: 'OLD-folder', sourceItemId: 'OLD-slides', color: '#000', createdAt: 1, updatedAt: 1, groupId: 'OLD-group' },
  ],
  deckGroups: [{ id: 'OLD-group', title: 'Algebra', parentId: null, color: '#000', createdAt: 1, updatedAt: 1 }],
  cards: [{ id: 'OLD-card', deckId: 'OLD-deck', type: 'basic', front: 'q', back: 'a', srs, seenAt: 4, asks: [ask], createdAt: 1 }],
  quizSets: [{ id: 'OLD-quiz', title: 'Quiz', sourceItemIds: ['OLD-slides'], folderId: 'OLD-folder', questions: [{ id: 'OLD-qq', type: 'tf', front: 'q', truth: true }], createdAt: 1, updatedAt: 1 }],
  quizzes: [{ id: 'OLD-result', deckId: '', quizId: 'OLD-quiz', at: 5, total: 1, correct: 1, answered: 1, cardIds: ['OLD-qq'], marks: '1' }],
  exams: [{ id: 'OLD-x', title: 'Final', date: '2027-02-10', eventId: 'OLD-event', folderIds: ['OLD-folder'], projectId: 'OLD-p', restDays: [0], createdAt: 1, updatedAt: 1 }],
  wishes: [{ id: 'pj_OLD-s1_summary', at: 1, project: { id: 'OLD-p', sessionId: 'OLD-s1', make: 'summary' } }],
  projects: [project],
});

const file = async (id: string) => new TextEncoder().encode(id);
let n = 0;
const id = (k: string) => `${k}-new-${n++}`;
const pack = async (o: ProjectExportOptions, d = data()) => {
  const b = projectBundle(d, 'OLD-p', o);
  return (await packStudyFile(b.items, file, b.extras)).bytes;
};
const load = async (o: ProjectExportOptions, into: Dataset = emptyDataset()) => addStudyFile(into, await readStudyFile(await pack(o), id, null, 100));
const doc = (d: Dataset, title: string) => d.items.find((i) => i.title === title)!;

describe('a whole project', () => {
  it('comes back with everything, under new ids', async () => {
    const out = await load(ALL);
    const [p] = out.projects!;
    expect(out.items.map((i) => i.title).sort()).toEqual(['Lecture 1.pdf', 'Loose', 'Old exam', 'Outline', 'Project overview', 'Review', 'Sheet']);
    // nothing of the old ids anywhere, and no link to MyCalendar
    expect(JSON.stringify(out)).not.toMatch(/OLD|Linear Algebra|eventId|uniTasks|"course/);
    const slidesNow = doc(out, 'Lecture 1.pdf');
    const [lecture, exercise] = p.sessions;
    expect(lecture.itemIds).toEqual([slidesNow.id]);
    expect(exercise.itemIds).toEqual([doc(out, 'Sheet').id]);
    expect(p.oldExams).toEqual([doc(out, 'Old exam').id]);
    expect(p.skip).toEqual([doc(out, 'Loose').id]);
    expect(doc(out, 'Project overview').id).toBe(growId(p, 'sheet'));
    expect(doc(out, 'Outline').id).toBe(`made_pj_${p.id}_outline`);
    expect(doc(out, 'Review').id).toBe(`made_pj_${lecture.id}_review`);
    expect(doc(out, 'Review').made!.from).toEqual([slidesNow.id]);
    expect(doc(out, 'Review').content).toBe(`see [[id:${slidesNow.id}]]`);
    expect(p.compare!.rows[0].itemId).toBe(slidesNow.id);
    expect(p.compare!.agree).toBe(`see [[id:${slidesNow.id}|here]]`);
    expect(p.map!.topics[0].items[0].itemId).toBe(slidesNow.id);
    expect(p.map!.from).toEqual([slidesNow.id]);
    expect(Object.keys(lecture.ruled!)).toEqual([p.rules![0].id]);
    expect(p.catchUp).toEqual(project.catchUp);
    expect([p.needs, p.about, p.prompts, p.goals![0].title]).toEqual([['read'], 'matrices', { summary: 'short' }, 'Hand in']);
    // a text that was still waiting for Claude is not counted as asked for
    expect(lecture.asked).toEqual(['review', 'cards']);
    expect(out.folders.find((f) => f.id === p.folderId)!.name).toBe('Algebra');
    expect(doc(out, 'Sheet').folderId).toBe(p.folderId);
    expect(out.exams![0]).toMatchObject({ title: 'Final', date: '2027-02-10', restDays: [0], projectId: p.id, folderIds: [p.folderId] });
    // progress
    expect([lecture.done, lecture.tasks![0].done, exercise.points, p.finished, p.paused]).toEqual([11, 12, { got: 3, of: 4 }, 20, true]);
    expect([slidesNow.readAt, slidesNow.page]).toEqual([7, 4]);
    expect(out.cards[0]).toMatchObject({ srs, seenAt: 4 });
    expect(out.quizzes[0]).toMatchObject({ quizId: out.quizSets[0].id, cardIds: [out.quizSets[0].questions[0].id], marks: '1' });
    expect(out.decks[0]).toMatchObject({ sourceItemId: slidesNow.id, folderId: p.folderId });
    expect(slidesNow.comments).toHaveLength(1);
    expect(sessionStates(out, p)[0].done).toBe(true);
    expect(settle(out).projects![0].sessions).toHaveLength(2);
  });

  it('leaves out comments', async () => {
    const out = await load({ ...ALL, comments: false });
    expect(JSON.stringify(out)).not.toMatch(/SECRET|"comments"|"asks"/);
    expect(out.cards).toHaveLength(1);
  });

  it('leaves out cards and quizzes', async () => {
    const out = await load({ ...ALL, cards: false });
    expect([out.decks, out.cards, out.quizSets, out.quizzes, out.deckGroups]).toEqual([[], [], [], [], []]);
    expect(out.projects![0].sessions[0].asked).toEqual(['review']);
  });

  it('leaves out progress', async () => {
    const out = await load({ ...ALL, progress: false });
    const [p] = out.projects!;
    const [lecture, exercise] = p.sessions;
    expect([lecture.done, lecture.ruled, lecture.tasks![0].done, exercise.points, p.finished, p.paused, p.lookedBack]).toEqual(Array(7).fill(undefined));
    const s = doc(out, 'Lecture 1.pdf');
    expect([s.readAt, s.page, s.leftOff, s.lastOpenedAt]).toEqual(Array(4).fill(undefined));
    expect(out.cards[0].srs).toMatchObject({ due: 0, reps: 0 });
    expect(out.cards[0].seenAt).toBeUndefined();
    expect(out.quizzes).toEqual([]);
  });

  it('can be imported twice, as two projects of their own', async () => {
    const out = await load(ALL, await load(ALL));
    const [a, b] = out.projects!;
    expect([a.title, b.title]).toEqual(['Algebra', 'Algebra (2)']);
    expect(a.id).not.toBe(b.id);
    expect(a.folderId).not.toBe(b.folderId);
    expect(out.folders.find((f) => f.id === b.folderId)!.name).toBe('Algebra (2)');
    expect(out.deckGroups.map((g) => g.title)).toEqual(['Algebra', 'Algebra (2)']);
    for (const list of [out.items, out.folders, out.decks, out.cards, out.quizSets, out.quizzes, out.exams!]) expect(new Set(list.map((x) => x.id)).size).toBe(list.length);
    expect(new Set(out.projects!.flatMap((p) => p.sessions.map((s) => s.id))).size).toBe(4);
  });

  it('works without any document', async () => {
    const d = { ...emptyDataset(), projects: [{ ...project, sessions: [], oldExams: undefined, compare: undefined, map: undefined }] };
    const out = addStudyFile(emptyDataset(), await readStudyFile(await pack(ALL, d), id, null, 100));
    expect(out.projects![0].title).toBe('Algebra');
    expect(out.folders[0].id).toBe(out.projects![0].folderId);
  });

  it('drops what is malformed instead of failing', async () => {
    const z = await JSZip.loadAsync(await pack(ALL));
    const j = JSON.parse(await z.file('mystudy.json')!.async('string'));
    expect(j.version).toBe(3);
    Object.assign(j.project, {
      type: 'nonsense', color: 'red;}body{', make: 'cards', needs: 5, rules: [null, { id: 1 }], goals: {}, restDays: ['x', 9], catchUp: { until: 'soon' },
      compare: { cols: 'x', rows: [null] }, map: { topics: [{ id: '__proto__' }] }, prompts: [1], words: 'many', pace: { n: -1 },
      sessions: [null, 7, { id: 'a', kind: 'party' }, { kind: 'lecture' }, { id: 'OLD-s1', kind: 'lecture', date: 'tomorrow', title: {}, itemIds: [3, null, 'gone'], tasks: 'x', ruled: [], points: { got: 'a' } }],
    });
    j.exams = [null, { projectId: 'OLD-p', title: 3 }];
    j.results = 'no';
    j.cards[0].srs = { due: 'x' };
    j.items[0].made = { from: 'x' };
    z.file('mystudy.json', JSON.stringify(j));
    const out = addStudyFile(emptyDataset(), await readStudyFile(await z.generateAsync({ type: 'uint8array' }), id, null, 100));
    const [p] = out.projects!;
    expect(p).toMatchObject({ title: 'Algebra', color: '#a896f5', make: [] });
    expect(p.sessions).toEqual([{ id: p.sessions[0].id, kind: 'lecture' }]);
    for (const k of ['type', 'rules', 'goals', 'restDays', 'catchUp', 'compare', 'map', 'prompts', 'words', 'pace'] as const) expect(p[k]).toBeUndefined();
    expect([out.exams, out.quizzes]).toEqual([[], []]);
    expect(out.cards[0].srs.reps).toBe(0);
  });

  it('a project without a title is dropped, its documents stay', async () => {
    const z = await JSZip.loadAsync(await pack(ALL));
    const j = JSON.parse(await z.file('mystudy.json')!.async('string'));
    j.project.title = 5;
    z.file('mystudy.json', JSON.stringify(j));
    const out = addStudyFile(emptyDataset(), await readStudyFile(await z.generateAsync({ type: 'uint8array' }), id, null, 100));
    expect(out.projects).toBeUndefined();
    expect(out.items.length).toBeGreaterThan(0);
  });

  it('keeps comments and questions to Claude apart', async () => {
    const d = data();
    d.items = d.items.map((x) => (x.id === 'OLD-slides' ? { ...x, comments: [...x.comments!, { id: 'c2', quote: 'y', text: 'ANSWER', ai: { q: 'SECRETQ' }, createdAt: 2 }] } : x));
    const only = async (o: Partial<ProjectExportOptions>) => JSON.stringify(projectBundle(d, 'OLD-p', { ...ALL, ...o }));
    const noAsks = await only({ asks: false });
    expect(noAsks).toContain('SECRETCOMMENT');
    expect(noAsks).not.toMatch(/SECRETQ/);
    const noComments = await only({ comments: false, asks: true });
    expect(noComments).not.toContain('SECRETCOMMENT');
    expect(noComments).toMatch(/SECRETQ[^U]/);
    expect(noComments).toContain('SECRETQUESTION');
  });

  it('leaves out single documents, sets and quizzes, and nothing leads to them', async () => {
    const out = await load({ ...ALL, without: ['OLD-slides', 'OLD-quiz', '#map', 'OLD-exam-doc'] });
    const [p] = out.projects!;
    expect(out.items.map((i) => i.title).sort()).toEqual(['Loose', 'Outline', 'Project overview', 'Review', 'Sheet']);
    expect([out.decks.length, out.quizSets.length, out.quizzes.length, p.map, p.oldExams ?? [], p.compare?.rows ?? []]).toEqual([1, 0, 0, undefined, [], []]);
    expect(out.decks[0].sourceItemId).toBeUndefined();
    // the day stays, and the text can be written once there are documents again
    expect(p.sessions[0]).toMatchObject({ date: '2026-10-01' });
    expect(p.sessions[0].asked).toBeUndefined();
  });

  it('leaves out dates, prompts and markings', async () => {
    const d = data();
    d.items = d.items.map((x) => (x.id === 'OLD-slides' ? { ...x, marks: [{ id: 'm', page: 1, rects: [], color: 'y', text: 'MARK' } as never], ink: { 1: [] } } : x));
    const b = projectBundle(d, 'OLD-p', { ...ALL, dates: false, prompts: false, marks: false });
    expect(JSON.stringify(b)).not.toMatch(/MARK|2026-10-01|2027-02|matrices|"catchUp"|"goals"/);
    expect(b.extras.exams).toEqual([]);
    expect(b.extras.project!.sessions.map((x) => x.title)).toEqual(['Lecture 1', 'Sheet 1']);
  });

  it('leaves the data it is taken from as it was', async () => {
    const d = data();
    const before = JSON.stringify(d);
    await pack({ comments: false, cards: false, progress: false }, d);
    expect(JSON.stringify(d)).toBe(before);
  });
});
