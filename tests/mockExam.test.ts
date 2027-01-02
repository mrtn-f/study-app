import { describe, expect, it } from 'vitest';
import type { QuizQuestion } from '../src/types';
import { attemptPercent, autoPoints, clockText, gradeLine, isAnswered, isRight, pointsOf, scoreExam, stripPoints, timeLeft, totalPoints } from '../src/lib/mockExam';

const q = (type: QuizQuestion['type'], front: string, more: Partial<QuizQuestion> = {}) => ({ id: front, type, front, ...more }) as QuizQuestion;
const mc = q('mc', 'Which are prime? (4 points)', { options: [{ text: '2', correct: true }, { text: '4', correct: false }, { text: '5', correct: true }] });
const tf = q('tf', 'Water boils at 100 °C. (2 Punkte)', { truth: true });
const gap = q('gap', 'The {{mitochondrion}} makes {{ATP}}. (3 Pkt.)');
const open = q('basic', 'Explain osmosis. (6 points)');

describe('points of a question', () => {
  it('reads English and German', () => {
    expect([pointsOf(mc), pointsOf(tf), pointsOf(gap), pointsOf(open)]).toEqual([4, 2, 3, 6]);
    expect(pointsOf(q('basic', 'x (1 point)'))).toBe(1);
    expect(pointsOf(q('basic', 'x (1 Punkt).'))).toBe(1);
    expect(pointsOf(q('basic', 'x **(2,5 Punkte)**'))).toBe(2.5);
    expect(pointsOf(q('basic', 'x [8 pts]\n\n```\ncode\n```'))).toBe(8);
  });
  it('is 1 when nothing is written', () => {
    expect(pointsOf(q('basic', 'Why?'))).toBe(1);
    expect(pointsOf(q('basic', 'A game (3 points) and then more words'))).toBe(1);
    expect(pointsOf(q('basic', 'Why? (0 points)'))).toBe(1);
  });
  it('adds up and is cut from the shown text', () => {
    expect(totalPoints([mc, tf, gap, open, q('basic', 'Why?')])).toBe(16);
    expect(stripPoints(open.front)).toBe('Explain osmosis.');
    expect(stripPoints('Why?')).toBe('Why?');
  });
});

describe('checking answers', () => {
  it('mc needs all right options and no others', () => {
    expect(isRight(mc, [2, 0])).toBe(true);
    expect(isRight(mc, [0])).toBe(false);
    expect(isRight(mc, [0, 1, 2])).toBe(false);
    expect(isRight(mc, null)).toBe(false);
  });
  it('true / false and gaps', () => {
    expect(isRight(tf, true)).toBe(true);
    expect(isRight(tf, false)).toBe(false);
    expect(isRight(gap, ['Mitochondrion', 'atp'])).toBe(true);
    expect(isRight(gap, ['mitochondrion', ''])).toBe(false);
    expect(isRight(gap, ['mitochondrion'])).toBe(false);
  });
  it('knows what is answered', () => {
    expect([isAnswered(undefined), isAnswered(null), isAnswered([]), isAnswered(['', ' ']), isAnswered('  ')]).toEqual([false, false, false, false, false]);
    expect([isAnswered(false), isAnswered([0]), isAnswered(['a', '']), isAnswered('x')]).toEqual([true, true, true, true]);
  });
});

describe('score', () => {
  const qs = [mc, tf, gap, open];
  it('gives the checked points and leaves answered open questions to the person', () => {
    expect(autoPoints(qs, [[0, 2], false, ['mitochondrion', 'ATP'], 'water moves'])).toEqual([4, 0, 3, null]);
    expect(autoPoints(qs, [null, null, null, null])).toEqual([0, 0, 0, 0]);
  });
  it('counts a question as right from half of its points', () => {
    expect(scoreExam(qs, [4, 0, 3, null])).toEqual({ points: { got: 7, of: 15 }, marks: '1010', correct: 2 });
    expect(scoreExam(qs, [4, 0, 3, 3])).toEqual({ points: { got: 10, of: 15 }, marks: '1011', correct: 3 });
    expect(scoreExam([open], [2.5]).correct).toBe(0);
    expect(scoreExam([open], [99]).points.got).toBe(6);
  });
  it('says it in words', () => {
    expect(gradeLine(10, 15)).toBe('You got 10 of 15 points, which is 67 percent.');
    expect(gradeLine(1, 1)).toBe('You got 1 of 1 point, which is 100 percent.');
    const r = { id: 'r', deckId: '', at: 0, total: 4, correct: 3, answered: 4, cardIds: [] };
    expect(attemptPercent(r)).toBe(75);
    expect(attemptPercent({ ...r, points: { got: 10, of: 16 } })).toBe(63);
  });
});

describe('the clock', () => {
  const start = 1_800_000_000_000;
  it('comes from the start time, so a reload changes nothing', () => {
    const kept = JSON.parse(JSON.stringify({ start })) as { start: number };
    expect(timeLeft(kept.start, 30, start)).toBe(30 * 60_000);
    expect(timeLeft(kept.start, 30, start + 12 * 60_000)).toBe(18 * 60_000);
    expect(timeLeft(kept.start, 30, start + 45 * 60_000)).toBe(0);
  });
  it('reads as minutes and hours', () => {
    expect([clockText(0), clockText(59_500), clockText(42 * 60_000 + 10_000), clockText(65 * 60_000)]).toEqual(['0:00', '1:00', '42:10', '1:05:00']);
  });
});
