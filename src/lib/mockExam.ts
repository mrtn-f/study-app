/*
 * A practice exam (a QuizSet with `exam`, components/MockExam.tsx), pure and tested (tests/mockExam.test.ts): the points
 * written at the end of each question, which answers are right, the score, and the time left.
 */
import type { ExamAnswer, QuizQuestion, QuizResult } from '../types';
import { gapMatches, splitGaps, type Gap } from './cardFormat';

/** "(6 points)", "(6 Punkte)", "[2,5 Pkt.]" … at the end of a line */
const POINTS = /[ \t]*[([][ \t]*(\d+(?:[.,]\d+)?)[ \t]*(?:points?|pts?\.?|p\.?|punkten?|punkte?|pkt\.?|marks?)[ \t]*[)\]](?=[*_ \t.]*$)/gim;

const marker = (front: string) => [...front.matchAll(POINTS)].pop();

/** what a question is worth; 1 when nothing is written */
export function pointsOf(q: Pick<QuizQuestion, 'front'>): number {
  const n = Number(marker(q.front)?.[1].replace(',', '.'));
  return n > 0 ? n : 1;
}

/** the question without its points (they are shown beside it) */
export function stripPoints(front: string): string {
  const m = marker(front);
  return m ? (front.slice(0, m.index) + front.slice(m.index + m[0].length)).trim() : front;
}

export const totalPoints = (qs: Pick<QuizQuestion, 'front'>[]) => qs.reduce((n, q) => n + pointsOf(q), 0);

export const gapsOf = (q: Pick<QuizQuestion, 'front'>) => splitGaps(q.front).filter((p): p is Gap => typeof p !== 'string');

/** open questions are marked by the person */
export const isOpenQuestion = (q: Pick<QuizQuestion, 'type'>) => q.type === 'basic';

export function isAnswered(a: ExamAnswer | undefined): boolean {
  if (a === undefined || a === null) return false;
  if (typeof a === 'boolean') return true;
  if (typeof a === 'string') return !!a.trim();
  return a.some((x) => typeof x === 'number' || !!x?.trim());
}

/** is an answer to an auto-checked question right? (never for open ones) */
export function isRight(q: QuizQuestion, a: ExamAnswer | undefined): boolean {
  if (q.type === 'tf') return typeof a === 'boolean' && a === q.truth;
  if (!Array.isArray(a)) return false;
  if (q.type === 'mc') {
    const want = (q.options ?? []).flatMap((o, i) => (o.correct ? [i] : []));
    return want.length > 0 && a.length === want.length && want.every((i) => (a as number[]).includes(i));
  }
  if (q.type === 'gap') {
    const gaps = gapsOf(q);
    return gaps.length > 0 && gaps.every((g, i) => gapMatches(String(a[i] ?? ''), g.answers));
  }
  return false;
}

/** the points per question right after handing in; null = an answered open question that still has to be marked */
export const autoPoints = (qs: QuizQuestion[], answers: (ExamAnswer | undefined)[]): (number | null)[] =>
  qs.map((q, i) => (isOpenQuestion(q) ? (isAnswered(answers[i]) ? null : 0) : isRight(q, answers[i]) ? pointsOf(q) : 0));

/** the score from the given points. A question counts as right with at least half of its points */
export function scoreExam(qs: QuizQuestion[], got: (number | null)[]) {
  const each = qs.map((q, i) => Math.min(pointsOf(q), Math.max(0, got[i] ?? 0)));
  const marks = qs.map((q, i) => (each[i] >= pointsOf(q) / 2 ? '1' : '0')).join('');
  return {
    points: { got: each.reduce((a, b) => a + b, 0), of: totalPoints(qs) },
    marks,
    correct: marks.split('1').length - 1,
  };
}

export const percentOf = (got: number, of: number) => (of > 0 ? Math.round((got / of) * 100) : 0);

/** percent of an attempt: by points for an exam, else by right answers */
export const attemptPercent = (r: QuizResult) => (r.points ? percentOf(r.points.got, r.points.of) : percentOf(r.correct, r.total));

export const pointsText = (n: number) => `${Number(n.toFixed(2))} ${n === 1 ? 'point' : 'points'}`;

export const gradeLine = (got: number, of: number) => `You got ${Number(got.toFixed(2))} of ${pointsText(of)}, which is ${percentOf(got, of)} percent.`;

/** ms left on the clock, from the epoch time the exam was started (so a reload changes nothing) */
export const timeLeft = (start: number, minutes: number, now = Date.now()) => Math.max(0, start + minutes * 60_000 - now);

/** "42:10", "1:05:00" */
export function clockText(ms: number): string {
  const s = Math.ceil(ms / 1000);
  const two = (n: number) => String(n).padStart(2, '0');
  const h = Math.floor(s / 3600);
  return h ? `${h}:${two(Math.floor(s / 60) % 60)}:${two(s % 60)}` : `${Math.floor(s / 60)}:${two(s % 60)}`;
}
