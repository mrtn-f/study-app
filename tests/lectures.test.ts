import { describe, expect, it } from 'vitest';
import type { Card, Dataset, Exam, Item, QuizSet } from '../src/types';
import { isRead, lectureCards, lectureOf, lectureQuizzes, lectureState, lecturesIn, setRead } from '../src/lib/lectures';
import { comingExams, daysUntil, examPlan, folderFor, followCalendar, planQueue } from '../src/lib/examPlan';
import { examSet, examText, lectureText } from '../mcp/study';
import { queueFor } from '../src/lib/derived';
import { emptyDataset } from '../src/types';

const DAY = 864e5;
const NOW = new Date(2026, 11, 29, 12).getTime(); // a Tuesday
const doc = (id: string, title: string, folderId = 'la', x: Partial<Item> = {}): Item => ({ id, kind: 'note', title, folderId, createdAt: 0, updatedAt: 0, ...x });
const card = (id: string, itemId: string, x: Partial<Card> = {}): Card => ({ id, deckId: 'k', type: 'basic', front: id, back: id, source: { itemId }, createdAt: 0, srs: { due: 0, interval: 0, ease: 2.5, reps: 0, lapses: 0 }, ...x });
const known = (due: number, interval: number) => ({ srs: { due, interval, ease: 2.5, reps: 3, lapses: 0, last: NOW - 3 * DAY } });
const quiz = (id: string, docs: string[], n = 10): QuizSet => ({ id, title: id, sourceItemIds: docs, folderId: 'la', questions: Array.from({ length: n }, (_, i) => ({ id: `${id}${i}`, type: 'tf' as const, front: 'x', truth: true })), createdAt: 0, updatedAt: 0 });
const took = (quizId: string, at: number, correct: number) => ({ id: quizId + at, deckId: '', quizId, at, total: 10, correct, answered: 10, cardIds: [] });
const f = (id: string, name: string, parentId: string | null = null) => ({ id, name, parentId, color: '', createdAt: 0 });
const base = (x: Partial<Dataset> = {}): Dataset => ({ ...emptyDataset(), folders: [f('la', 'Linear Algebra'), f('ex', 'Exercises', 'la'), f('bio', 'Biology')], decks: [{ id: 'k', title: 'k', folderId: 'la', color: '', createdAt: 0, updatedAt: 0 }], ...x });
const exam = (days: number, x: Partial<Exam> = {}): Exam => {
  const d = new Date(NOW + days * DAY);
  return { id: 'x', title: 'LA exam', date: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`, folderIds: ['la'], createdAt: NOW, updatedAt: 0, ...x };
};

describe('lectures', () => {
  const items = [doc('n4', 'Lecture 4 notes', 'la', { createdAt: 1 }), doc('p4', 'VL 04 slides.pdf', 'la', { kind: 'pdf', createdAt: 5 }), doc('n10', 'Lecture 10'), doc('n2', 'Lecture 2'), doc('intro', 'Overview'), doc('sum', 'Summary: Lecture 4', 'la', { made: { kind: 'summary', from: ['p4'], at: 1 } }), doc('s4', 'Sheet 4', 'ex'), doc('b4', 'Lecture 4', 'bio')];
  const d = base({ items, cards: [card('a', 'n4', known(NOW + 9 * DAY, 9)), card('b', 'p4'), card('c', 'b4')], quizSets: [quiz('q', ['p4', 'n4']), quiz('both', ['p4', 'n2'])], quizzes: [took('q', NOW - DAY, 4)] });
  it('puts slides and notes of one number together, slides first, in order', () => {
    const l = lecturesIn(d, ['la']);
    expect(l.map((x) => x.docs.map((i) => i.id))).toEqual([['n2'], ['s4'], ['p4', 'n4'], ['n10'], ['intro']]);
    expect(l.find((x) => x.id === 'p4')).toMatchObject({ title: 'VL 04 slides', no: 4, made: [{ id: 'sum' }] });
  });
  it('is found from any of its documents and from the summary', () => {
    for (const id of ['p4', 'n4', 'sum']) expect(lectureOf(d, id)?.id).toBe('p4');
    expect(lectureOf(d, 'nope')).toBeUndefined();
  });
  it('knows its cards, its own quizzes and how far it is', () => {
    const l = lectureOf(d, 'p4')!;
    expect(lectureCards(d, l).map((c) => c.id)).toEqual(['a', 'b']);
    expect(lectureQuizzes(d, l).map((z) => z.id)).toEqual(['q']);
    expect(lectureState(d, l)).toMatchObject({ read: false, cards: 2, known: 1, quiz: 40 });
  });
  it('is read when marked here or done in MyCalendar, and can be taken back', () => {
    const u = base({ items: [doc('n1', 'Lecture 1', 'la', { uniTasks: [{ id: 't', title: 't', done: 5 }] })] });
    const l = lectureOf(u, 'n1')!;
    expect(isRead(l)).toBe(true);
    const off = setRead(u, l, false);
    expect(isRead(lectureOf(off, 'n1')!)).toBe(false);
    expect(isRead(lectureOf(setRead(off, l, true, NOW), 'n1')!)).toBe(true);
  });
});

describe('exam plan', () => {
  const lec = (n: number, read = true) => doc(`l${n}`, `Lecture ${n}`, 'la', read ? { readAt: NOW - (20 - n) * DAY } : {});
  const news = (n: number, itemId = 'l1', from = 0) => Array.from({ length: n }, (_, i) => card(`${itemId}-${from + i}`, itemId, { createdAt: from + i }));
  it('counts the nights and leaves out the days off', () => {
    expect([daysUntil(exam(45).date, NOW), daysUntil(exam(0).date, NOW), daysUntil(exam(-1).date, NOW)]).toEqual([45, 0, -1]);
    const p = examPlan(base({ items: [lec(1)], cards: news(100), exams: [exam(14)] }), exam(14, { restDays: [0] }), NOW);
    expect(p.days).toHaveLength(14);
    expect(p.days.filter((x) => x.rest).map((x) => new Date(x.day).getDay())).toEqual([0, 0]);
    expect(p.days.filter((x) => x.rest).every((x) => x.cards === 0)).toBe(true);
  });
  it('introduces every new card before the last fifth of the days', () => {
    // 10 days: 8 with new cards, 80 cards → 10 a day
    let d = base({ items: [lec(1)], cards: news(80) });
    const x = exam(10);
    let left = 80;
    for (let day = 0; day < 8; day++) {
      const t = NOW + day * DAY;
      const { fresh } = examPlan(d, x, t).today;
      expect(fresh).toHaveLength(10);
      const ids = new Set(fresh.map((c) => c.id));
      d = { ...d, cards: d.cards.map((c) => (ids.has(c.id) ? { ...c, srs: { ...c.srs, reps: 1, interval: 99, last: t, due: t + 99 * DAY } } : c)), reviews: [...d.reviews, ...[...ids].map((cardId) => ({ cardId, deckId: 'k', at: t, grade: 3 as const }))] };
      left -= 10;
      // the portion of the day is done and doesn't grow back
      expect(examPlan(d, x, t).today.fresh).toHaveLength(0);
    }
    expect(left).toBe(0);
  });
  it('spreads a missed day over the rest', () => {
    const d = base({ items: [lec(1)], cards: news(80) });
    const x = exam(10);
    expect(examPlan(d, x, NOW).today.fresh).toHaveLength(10);
    expect(examPlan(d, x, NOW + 3 * DAY).today.fresh).toHaveLength(16); // 7 days left, 5 with new cards
    expect(examPlan(d, x, NOW + 9 * DAY).today.fresh).toHaveLength(80);
  });
  it('takes read lectures first and leaves other courses alone', () => {
    const d = base({ items: [lec(1, false), lec(2), doc('b', 'Lecture 1', 'bio')], cards: [...news(5, 'l1'), ...news(5, 'l2'), ...news(5, 'b')], exams: [exam(1)] });
    expect(planQueue(d, 'x:x', NOW).map((c) => c.source!.itemId)).toEqual([...Array(5).fill('l2'), ...Array(5).fill('l1')]);
    expect(queueFor(d, 'x:x', NOW)).toHaveLength(10);
  });
  it('asks the quiz of the weakest read lecture, and ticks it once done', () => {
    const items = [lec(1), lec(2), lec(3), lec(4, false)];
    const quizSets = [quiz('q1', ['l1']), quiz('q2', ['l2']), quiz('q3', ['l3']), quiz('q4', ['l4'])];
    const d = base({ items, quizSets, quizzes: [took('q1', NOW - 20 * DAY, 9), took('q2', NOW - 20 * DAY, 4), took('q3', NOW - 20 * DAY, 6), took('q4', NOW - 20 * DAY, 1)] });
    const p = examPlan(d, exam(30), NOW);
    expect(p.today.quiz).toMatchObject({ quiz: { id: 'q2' }, done: false });
    expect(p.weakest?.lecture.id).toBe('l2');
    const after = examPlan({ ...d, quizzes: [...d.quizzes, took('q2', NOW, 10)] }, exam(30), NOW);
    expect(after.today.quiz).toMatchObject({ quiz: { id: 'q2' }, done: true });
  });
  it('spreads the reading, one lecture at a time when there is time', () => {
    const items = [lec(1, false), lec(2, false), lec(3, false)];
    const at = (d: Dataset, day: number) => examPlan(d, exam(30 - day), NOW).today.read;
    expect(at(base({ items }), 0)?.lecture.lecture.id).toBe('l1');
    // read yesterday: 18 reading days for 3 lectures, the next one is not due yet
    const one = base({ items: [{ ...items[0], readAt: NOW - DAY }, items[1], items[2]] });
    expect(at(one, 1)).toBeUndefined();
    const today = base({ items: [{ ...items[0], readAt: NOW }, items[1], items[2]] });
    expect(at(today, 0)).toMatchObject({ done: true });
    expect(examPlan(base({ items }), exam(2), NOW).today.read).toMatchObject({ done: false });
  });
  it('rests on a day off, and has nothing left on the day itself', () => {
    const d = base({ items: [lec(1)], cards: news(9) });
    expect(examPlan(d, exam(20, { restDays: [2] }), NOW).today).toMatchObject({ rest: true, fresh: [], due: [], finished: true });
    expect(examPlan(d, exam(0), NOW)).toMatchObject({ daysLeft: 0, days: [] });
    expect(examPlan(d, exam(-5), NOW).today.finished).toBe(true);
    expect(examPlan(base(), exam(5), NOW).lectures).toEqual([]);
  });
  it('follows MyCalendar and finds the folder a name points to', () => {
    const d = base({ exams: [exam(10, { eventId: 'e' }), exam(3, { id: 'y' })] });
    const r = followCalendar(d, [{ id: 'e', title: '', date: '2027-03-01' }], 7);
    expect(r.moved).toHaveLength(1);
    expect(r.data.exams![0]).toMatchObject({ date: '2027-03-01', updatedAt: 7 });
    expect(followCalendar(r.data, [{ id: 'e', title: '', date: '2027-03-01' }]).data).toBe(r.data);
    expect(folderFor(d, 'Klausur: Linear Algebra (Bau 2)')).toBe('la');
    expect(folderFor(d, 'Analysis exam')).toBeUndefined();
    expect(comingExams({ ...d, exams: [exam(-2), exam(9), exam(1, { id: 'z' })] }, NOW).map((e) => e.id)).toEqual(['z', 'x']);
  });
});

describe('connector: exams and lectures', () => {
  const d = base({ items: [doc('l1', 'Lecture 1'), doc('l2', 'Lecture 2'), doc('s1', 'Sheet 1', 'ex')], cards: [card('a', 'l1')] });
  it('plans an exam from names, changes it and reads it', () => {
    const { d: a, msg } = examSet(d, { title: 'LA', date: '2027-02-12', folders: ['Linear Algebra'], leave_out: ['Sheet 1'], days_off: [0] }, NOW);
    expect(a.exams).toHaveLength(1);
    expect(a.exams![0]).toMatchObject({ title: 'LA', folderIds: ['la'], skip: ['s1'], restDays: [0] });
    expect(msg).toContain('45 days left');
    expect(msg).toContain('Lecture 1 (l1): not read yet · 0 of 1 cards known · no quiz');
    const b = examSet(a, { exam: 'la', date: '2027-02-20' }, NOW).d;
    expect(b.exams![0]).toMatchObject({ date: '2027-02-20', restDays: [0], id: a.exams![0].id });
    expect(examText(b, undefined, NOW)).toContain('53 days left');
  });
  it('changes nothing when something is missing or unknown', () => {
    for (const a of [{ title: 'x' }, { title: 'x', date: '12.2.', folders: ['Linear Algebra'] }, { title: 'x', date: '2027-02-12', folders: ['Nope'] }, { exam: 'nope', title: 'y' }]) expect(examSet(d, a, NOW).d).toBe(d);
  });
  it('shows a lecture and marks it as read', () => {
    expect(lectureText(d, 'Lecture 1').d).toBe(d);
    const r = lectureText(d, 'Lecture 1', true, NOW);
    expect(r.d.items[0].readAt).toBe(NOW);
    expect(r.msg).toContain('Lecture 1 · read');
  });
});
