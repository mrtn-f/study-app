import { describe, expect, it } from 'vitest';
import type { Dataset, QuizResult, QuizSet } from '../src/types';
import { attemptMarks, lectureNo, mixQuestions, mixSize, questionMarks, quizRow, quizTree, quizzesIn, shelfRows, wayToFolder } from '../src/lib/quizPage';
import { duplicateQuiz, moveQuizzes, renameQuiz, resetResults } from '../src/lib/quizzes';

const DAY = 864e5;
const NOW = new Date(2026, 11, 27, 12).getTime();
const f = (id: string, parentId: string | null = null, name = id) => ({ id, name, parentId, color: '#000', createdAt: 0 });
const doc = (id: string, title: string, folderId: string | null, createdAt = 0) => ({ id, kind: 'note' as const, title, folderId, createdAt, updatedAt: 0 });
const quiz = (id: string, folderId: string | null, docs: string[] = [], n = 4, createdAt = 0): QuizSet => ({ id, title: id, sourceItemIds: docs, folderId, questions: Array.from({ length: n }, (_, i) => ({ id: `${id}${i}`, type: 'tf' as const, front: `${id} ${i}`, truth: true })), createdAt, updatedAt: 0 });
const took = (quizId: string, daysAgo: number, marks: string, total = marks.length): QuizResult => ({ id: `${quizId}-${daysAgo}`, deckId: '', quizId, at: NOW - daysAgo * DAY, total, correct: [...marks].filter((m) => m === '1').length, answered: marks.length, cardIds: Array.from({ length: total }, (_, i) => `${quizId}${i}`), marks });
const data = (x: Partial<Dataset>) => ({ folders: [], items: [], quizSets: [], quizzes: [], ...x }) as unknown as Dataset;

describe('marks', () => {
  it('follow the order of the quiz, whatever order the attempt had', () => {
    const z = quiz('a', null);
    const r = { ...took('a', 1, '101', 4), cardIds: ['a3', 'a1', 'a0', 'a2'] };
    expect(questionMarks(z, r)).toBe('10-1');
    expect(questionMarks(z)).toBe('----');
  });
  it('are unknown for attempts from before they were kept', () => {
    const { marks: _, ...old } = took('a', 1, '1101');
    expect(attemptMarks(old)).toBe('----');
    expect(attemptMarks({ ...old, answered: 2, marks: '1' })).toBe('1-');
  });
});

describe('lectureNo', () => {
  it('reads the usual names', () => {
    expect(['Lecture 4 – Eigenvalues', 'Eigenvalues · lecture 4', 'VL 03', '02 Matrices.pdf', 'Kapitel 7: Graphen', 'Week12'].map(lectureNo)).toEqual([4, 4, 3, 2, 7, 12]);
    expect(['Photosynthesis', '3.5 litres', '100% cotton', 'Eleven parts'].map(lectureNo)).toEqual([undefined, undefined, undefined, undefined]);
  });
});

describe('the row on top', () => {
  const items = [6, 5, 4, 7].map((n) => doc(`d${n}`, `Lecture ${n}`, 'la', 100 - n));
  const quizSets = [quiz('q6', 'la', ['d6']), quiz('q4', 'la', ['d4']), quiz('q5', 'la', ['d5']), quiz('q7', 'la', ['d7']), quiz('weak', 'bio'), quiz('new', 'bio', [], 4, 5), quiz('open', 'bio'), quiz('open2', 'bio')];
  const d = data({ folders: [f('la'), f('bio')], items, quizSets, quizzes: [took('q4', 20, '1111'), took('q5', 1, '1101'), took('weak', 1.5, '1000'), took('open', 2, '1', 4), took('open2', 1, '11', 4)] });
  it('recommends the lecture after the one finished last', () => {
    const r = quizRow(d, NOW);
    expect(r.picks[0]).toMatchObject({ quiz: { id: 'q6' }, why: 'Next after q5' });
    expect(r.picks).toHaveLength(2);
  });
  it('puts the unfinished ones in the order they were last opened', () => expect(quizRow(d, NOW).open.map((x) => x.quiz.id)).toEqual(['open2', 'open']));
  it('orders what is due next and shows nothing twice in front', () => {
    const r = quizRow(d, NOW);
    expect(r.due.map((x) => x.quiz.id)).toEqual(['q4', 'weak', 'q5']);
    expect(r.picks.map((p) => p.quiz.id)).toEqual(['q6', 'weak']);
    const front = [...r.picks.map((p) => p.quiz.id), r.due[0].quiz.id, r.open[0].quiz.id];
    expect(new Set(front).size).toBe(front.length);
  });
  it('skips lectures already taken or started, and falls back to new quizzes', () => {
    const more = { ...d, quizzes: [...d.quizzes, took('q6', 10, '1111')] };
    expect(quizRow(more, NOW).picks[0].quiz.id).toBe('q7');
    const none = quizRow({ ...d, quizzes: [] }, NOW);
    expect(none.picks[0]).toMatchObject({ quiz: { id: 'new' }, why: 'Not taken yet' });
    expect(none.due).toEqual([]);
    expect(quizRow(data({}), NOW)).toEqual({ picks: [], due: [], open: [] });
  });
});

describe('folders', () => {
  const d = data({ folders: [f('uni'), f('term', 'uni'), f('la', 'term'), f('st', 'term'), f('empty', 'term'), { ...f('notes'), space: 'pages' as const }], quizSets: [quiz('b', 'la'), quiz('a', 'st'), quiz('gone', 'deleted')] });
  it('leaves out empty folders and ones that only hold another folder', () => {
    const t = quizTree(d);
    expect(t.folders.map((n) => n.folder.id)).toEqual(['term']);
    expect(t.folders[0].folders.map((n) => n.folder.id)).toEqual(['la', 'st']);
    expect(t.quizzes.map((z) => z.id)).toEqual(['gone']);
    expect(wayToFolder(t.folders, 'st').map((n) => n.folder.id)).toEqual(['term', 'st']);
    expect(quizzesIn(t.folders[0]).map((z) => z.id)).toEqual(['b', 'a']);
    expect(wayToFolder(t.folders, 'uni')).toEqual([]);
  });
  it('survives folders that contain each other', () => expect(quizTree(data({ folders: [f('a', 'b'), f('b', 'a')], quizSets: [quiz('z', 'a')] })).folders).toEqual([]));
});

describe('the lecture shelf', () => {
  it('mixes quizzes and documents without one in lecture order', () => {
    const items = [doc('d3', 'Lecture 3', 'la'), doc('d1', 'Lecture 1', 'la'), doc('d2', 'Lecture 2', 'la'), doc('loose', 'Loose', null)];
    const rows = shelfRows(data({ folders: [f('la')], items, quizSets: [quiz('one', 'la', ['d1']), quiz('both', 'la', ['d1', 'd2'])] }));
    expect(rows.map((r) => r.folder?.id ?? null)).toEqual(['la', null]);
    expect(rows[0].tiles.map((t) => t.id)).toEqual(['one', 'd2', 'both', 'd3']);
    expect(rows[0]).toMatchObject({ docs: 3, covered: 2 });
    const slides = shelfRows(data({ folders: [f('la')], items: [doc('n', 'Lecture 4 notes', 'la'), doc('s', 'Lecture 4 slides.pdf', 'la')], quizSets: [quiz('four', 'la', ['n', 's'])] }));
    expect(slides[0].tiles.map((t) => t.id)).toEqual(['four']);
  });
});

describe('a mix', () => {
  const d = data({ quizSets: [quiz('a', null, [], 8), quiz('b', null, [], 8), quiz('c', null, [], 1)], quizzes: [took('a', 1, '11111100')] });
  it('takes turns and starts with what was wrong', () => {
    const l = mixQuestions(d, ['a', 'b', 'c']).map((q) => q.id);
    expect(l).toHaveLength(mixSize(d, ['a', 'b', 'c']));
    expect(new Set(l).size).toBe(10);
    expect(l).toEqual(expect.arrayContaining(['a6', 'a7', 'c0']));
  });
});

describe('changing quizzes', () => {
  const base = () =>
    ({
      quizSets: [{ id: 'z', title: 'A', sourceItemIds: [], folderId: null, questions: [{ id: 'q1', type: 'basic', front: 'f', back: 'b' }], createdAt: 1, updatedAt: 1 }],
      quizzes: [
        { id: 'r', quizId: 'z', deckId: '', at: 1, total: 1, correct: 1, answered: 1, cardIds: ['q1'] },
        { id: 'o', deckId: 'd', at: 1, total: 1, correct: 1, answered: 1, cardIds: [] },
      ],
    }) as unknown as Dataset;
  it('renames, moves, duplicates and resets without touching other results', () => {
    expect(renameQuiz(base(), 'z', '  B ').quizSets[0].title).toBe('B');
    expect(renameQuiz(base(), 'z', ' ').quizSets[0].title).toBe('A');
    expect(moveQuizzes(base(), ['z'], 'f').quizSets[0].folderId).toBe('f');
    const dup = duplicateQuiz(base(), 'z');
    expect(dup.copy!.title).toBe('A copy');
    expect(dup.copy!.questions[0].id).not.toBe('q1');
    expect(dup.data.quizzes).toHaveLength(2);
    const r = resetResults(base(), ['z']);
    expect(r.removed.map((x) => x.id)).toEqual(['r']);
    expect(r.data.quizzes.map((x) => x.id)).toEqual(['o']);
  });
});
