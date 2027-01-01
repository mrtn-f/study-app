/*
 * Exam plan (pages/Exam.tsx): what an exam covers, how far each lecture is, and a portion for today. Nothing of the plan
 * is stored: it is worked out from what is left and the days that are left, so a missed day spreads over the rest by
 * itself. What was done today counts towards today's portion, so it doesn't grow back while you study.
 *   new cards   lecture by lecture (read ones first), all of them seen before the last fifth of the days
 *   due cards   as the flashcard schedule says
 *   quizzes     one a day: the read lecture with the weakest score, or one without a score yet
 *   reading     unread lectures, spread over the first three fifths of the days
 * Pure (tests/examPlan.test.ts).
 */
import type { Card, Dataset, Exam, QuizSet } from '../types';
import { DAY, startOfDay, studyDay, studyDayStart } from './ids';
import { lectureCards, lectureOf, lectureQuizzes, lectureState, lecturesIn, type Lecture, type LectureState } from './lectures';
import { lastAttempt, openAttempt, quizDue } from './quizzes';
import { lectureProject } from './projects';
import { scoreOf } from './quizPage';
import { isDue, isNew } from './srs';
import { effectiveOptions, generalLimit, isLeech, studyQueue } from './studyOptions';

/** review scopes: 'x:<exam id>' = today's portion of an exam, 'l:<document id>' = the cards of a lecture, 'p:' = everything due
 *  today, without the new cards of study projects (their plan brings them, lecture by lecture) */
export const examScope = (id: string) => `x:${id}`;
export const lectureScope = (id: string) => `l:${id}`;
export const DUE_SCOPE = 'p:';
export const isPlanScope = (s: string) => s.startsWith('x:') || s.startsWith('l:') || s === DUE_SCOPE;
function dueCards(d: Dataset): Dataset {
  const theirs = new Set((d.projects ?? []).flatMap((p) => p.sessions.flatMap((s) => { const l = s.itemIds?.length && s.kind === 'lecture' ? lectureOf(d, s.itemIds[0]) : undefined; return l ? lectureCards(d, l).filter(isNew).map((c) => c.id) : []; })));
  return theirs.size ? { ...d, cards: d.cards.filter((c) => !theirs.has(c.id)) } : d;
}

export interface PlanLecture extends LectureState {
  lecture: Lecture;
  quizzes: QuizSet[];
}
export interface PlanDay {
  /** local midnight */
  day: number;
  cards: number;
  rest: boolean;
}
export interface ExamPlan {
  /** nights until the exam; 0 = today, negative = over */
  daysLeft: number;
  lectures: PlanLecture[];
  today: {
    rest: boolean;
    due: Card[];
    fresh: Card[];
    /** cards of this exam answered today */
    done: number;
    /** the lecture most of the new cards come from */
    freshFrom?: string;
    quiz?: { quiz: QuizSet; lecture: PlanLecture; done: boolean };
    read?: { lecture: PlanLecture; pages?: number; done: boolean };
    minutes: number;
    /** nothing is left to do today */
    finished: boolean;
  };
  /** today and the 13 days after it, up to the day before the exam */
  days: PlanDay[];
  /** the read lecture with the lowest score */
  weakest?: PlanLecture;
}

const noon = (key: string) => new Date(`${key}T12:00:00`).getTime();
export const daysUntil = (date: string, now = Date.now()) => Math.round((startOfDay(noon(date)) - studyDay(now)) / DAY);
const isRest = (x: Exam, day: number) => !!x.restDays?.includes(new Date(day).getDay());
/** the days to study on, today included, the day of the exam not */
function studyDays(x: Exam, now: number, left: number): number[] {
  const out: number[] = [];
  for (let i = 0; i < Math.max(left, 0); i++) if (!isRest(x, studyDay(now, i))) out.push(studyDay(now, i));
  return out;
}
/** 0..100: how well a lecture sits, from its quiz and its cards */
const strength = (l: PlanLecture) => {
  const cards = l.cards ? (l.known / l.cards) * 100 : undefined;
  return l.quiz === undefined ? (cards ?? 100) : cards === undefined ? l.quiz : (l.quiz + cards) / 2;
};
const words = (l: Lecture) => l.docs.reduce((n, i) => n + (i.kind === 'note' ? (i.content ?? '').split(/\s+/).length : 0), 0);
const pages = (l: Lecture) => l.docs.find((i) => i.kind === 'pdf')?.pages;

export function examPlan(d: Dataset, x: Exam, now = Date.now()): ExamPlan {
  const left = daysUntil(x.date, now);
  const t0 = studyDayStart(now);
  const days = studyDays(x, now, left);
  const rest = left > 0 && isRest(x, studyDay(now));
  const lectures: PlanLecture[] = lecturesIn(d, x.folderIds, x.skip).map((lecture) => ({ lecture, quizzes: lectureQuizzes(d, lecture).filter((z) => z.questions.length), ...lectureState(d, lecture) }));

  /* cards: each once, although two lectures may share a set */
  const seen = new Set<string>();
  const from = new Map<string, PlanLecture>();
  const cards: Card[] = [];
  const leech = new Map<string, number>();
  for (const l of [...lectures.filter((l) => l.read), ...lectures.filter((l) => !l.read)])
    for (const c of lectureCards(d, l.lecture).sort((a, b) => a.createdAt - b.createdAt)) {
      if (c.off || seen.has(c.id)) continue;
      seen.add(c.id);
      if (!leech.has(c.deckId)) leech.set(c.deckId, effectiveOptions(d, c.deckId).leechLapses);
      if (!isNew(c) && isLeech(c, leech.get(c.deckId)!)) continue;
      cards.push(c);
      from.set(c.id, l);
    }
  const first = new Map<string, number>();
  const answered = new Set<string>();
  for (const r of d.reviews) {
    if (!seen.has(r.cardId)) continue;
    if (r.at < (first.get(r.cardId) ?? Infinity)) first.set(r.cardId, r.at);
    if (r.at >= t0) answered.add(r.cardId);
  }
  // older cards whose first answers are not in the log have more repetitions than answers
  const times = new Map<string, number>();
  for (const r of d.reviews) if (first.has(r.cardId)) times.set(r.cardId, (times.get(r.cardId) ?? 0) + 1);
  const startedToday = cards.filter((c) => (first.get(c.id) ?? 0) >= t0 && c.srs.reps <= times.get(c.id)!).length;
  const allNew = cards.filter(isNew);
  // the last fifth of the whole time is for repeating; when that has begun with new cards left, every day gets some
  const whole = studyDays(x, Math.min(now, x.createdAt || now), daysUntil(x.date, Math.min(now, x.createdAt || now))).length;
  const keep = Math.min(10, Math.floor(whole / 5));
  const newDays = Math.max(1, days.length > keep ? days.length - keep : days.length);
  const share = left > 0 && !rest ? Math.ceil((allNew.length + startedToday) / newDays) : 0;
  const fresh = left > 0 ? allNew.slice(0, Math.max(0, share - startedToday)) : [];
  const due = left > 0 && !rest ? cards.filter((c) => !isNew(c) && isDue(c, now)).sort((a, b) => a.srs.due - b.srs.due) : [];
  const count = new Map<string, number>();
  for (const c of fresh) count.set(from.get(c.id)!.lecture.title, (count.get(from.get(c.id)!.lecture.title) ?? 0) + 1);

  /* reading */
  const unread = lectures.filter((l) => !l.read);
  const readAt = lectures.flatMap((l) => l.lecture.docs.flatMap((i) => i.readAt || []));
  const readToday = lectures.filter((l) => l.read && l.lecture.docs.some((i) => (i.readAt ?? 0) >= t0));
  const perDay = (unread.length + readToday.length) / Math.max(1, Math.ceil(days.length * 0.6));
  const last = Math.max(0, ...readAt.filter((t) => t < t0));
  const turn = perDay >= 1 || !last || (studyDay(now) - studyDay(last)) / DAY >= Math.floor(1 / Math.max(perDay, 0.001));
  const wanted = left > 0 && !rest && turn ? Math.max(1, Math.ceil(perDay - 0.001)) : 0;
  const next = readToday.length < wanted ? unread[0] : undefined;
  const reading = next ? { lecture: next, pages: pages(next.lecture), done: false } : readToday.length ? { lecture: readToday[readToday.length - 1], pages: pages(readToday[readToday.length - 1].lecture), done: true } : undefined;

  /* quiz */
  const ranked = lectures.filter((l) => l.read && (l.quiz !== undefined || l.cards > 0)).sort((a, b) => strength(a) - strength(b));
  const taken = lectures.flatMap((l) => l.quizzes.flatMap((quiz) => { const r = lastAttempt(d, quiz.id); return r && r.at >= t0 ? [{ quiz, lecture: l, done: true }] : []; }))[0];
  const open = lectures.filter((l) => l.read).flatMap((l) => l.quizzes.map((quiz) => ({ quiz, lecture: l, done: false })));
  const rank = (q: (typeof open)[number]) => {
    const r = lastAttempt(d, q.quiz.id);
    // an unfinished one first, then scores from the bottom; one never taken stands where its cards are
    return openAttempt(d, q.quiz.id) ? -1 : r ? scoreOf(r) : strength({ ...q.lecture, quiz: undefined });
  };
  const ready = open.filter((q) => openAttempt(d, q.quiz.id) || quizDue(d, q.quiz) <= now).sort((a, b) => rank(a) - rank(b));
  const quiz = left > 0 && !rest ? (taken ?? ready[0]) : undefined;

  const seconds = (due.length + fresh.length) * 15 + fresh.length * 15 + (quiz && !quiz.done ? quiz.quiz.questions.length * 45 : 0) + (next ? (pages(next.lecture) ?? words(next.lecture) / 250) * 90 : 0);
  const today = {
    rest, due, fresh, done: answered.size,
    freshFrom: [...count].sort((a, b) => b[1] - a[1])[0]?.[0],
    quiz, read: reading,
    minutes: seconds ? Math.max(1, Math.round(seconds / 60)) : 0,
    finished: !due.length && !fresh.length && (!quiz || quiz.done) && !next,
  };
  return { daysLeft: left, lectures, today, days: forecast(x, cards, now, left, newDays, share), weakest: ranked[0] && strength(ranked[0]) < 80 ? ranked[0] : undefined };
}

/** cards per day for two weeks: what is due then, the planned new ones, and both coming back as if rated Good */
function forecast(x: Exam, cards: Card[], now: number, left: number, newDays: number, share: number): PlanDay[] {
  const n = Math.max(0, Math.min(14, left));
  const out: PlanDay[] = Array.from({ length: n }, (_, i) => ({ day: studyDay(now, i), cards: 0, rest: isRest(x, studyDay(now, i)) }));
  const put = (from: number) => {
    let i = Math.max(0, from);
    while (i < n && out[i].rest) i++;
    if (i < n) out[i].cards++;
    return i;
  };
  const t0 = studyDay(now);
  const comeBack = (at: number, gap: number) => {
    for (let i = at, g = gap; i < n; g = Math.max(g + 1, Math.round(g * 2.5))) i = put(i + g);
  };
  const waiting: Card[] = [];
  for (const c of cards) {
    if (isNew(c)) waiting.push(c);
    else comeBack(put(Math.round((studyDay(c.srs.due) - t0) / DAY)), Math.max(1, Math.round(c.srs.interval * 2.5)));
  }
  const first = Math.max(0, cards.filter((c) => c.srs.last && c.srs.reps <= 1 && c.srs.last >= studyDayStart(now)).length);
  let k = 0;
  for (let i = 0, used = 0; i < n && used < newDays; i++) {
    if (out[i].rest) continue;
    used++;
    for (let m = i ? share : Math.max(0, share - first); m > 0 && k < waiting.length; m--, k++) comeBack(put(i), 1);
  }
  return out;
}

/** the cards of a plan scope, in the order they are asked */
export function planQueue(d: Dataset, scope: string, now = Date.now()): Card[] {
  if (scope === DUE_SCOPE) return studyQueue(dueCards(d), '', now);
  const id = scope.slice(2);
  if (scope.startsWith('x:')) {
    const x = d.exams?.find((e) => e.id === id);
    if (!x) return [];
    const { due, fresh } = examPlan(d, x, now).today;
    return [...due, ...fresh];
  }
  const l = lectureOf(d, id);
  if (!l) return [];
  const cards = lectureCards(d, l).filter((c) => !c.off && (isNew(c) || !isLeech(c, effectiveOptions(d, c.deckId).leechLapses)));
  const fresh = cards.filter(isNew).sort((a, b) => a.createdAt - b.createdAt);
  return [...cards.filter((c) => !isNew(c) && isDue(c, now)).sort((a, b) => a.srs.due - b.srs.due), ...(lectureProject(d, id)?.catchUp ? fresh : fresh.slice(0, Math.min(fresh.length, generalLimit(d, 'newPerDay', now))))];
}
/** every card of a plan scope, for counts after a review */
export function planCards(d: Dataset, scope: string): Card[] {
  if (scope === DUE_SCOPE) return dueCards(d).cards;
  const id = scope.slice(2);
  if (scope.startsWith('x:')) {
    const x = d.exams?.find((e) => e.id === id);
    const ids = new Set(x ? lecturesIn(d, x.folderIds, x.skip).flatMap((l) => lectureCards(d, l).map((c) => c.id)) : []);
    return d.cards.filter((c) => ids.has(c.id));
  }
  const l = lectureOf(d, id);
  return l ? lectureCards(d, l) : [];
}
export function planTitle(d: Dataset, scope: string): string {
  if (scope === DUE_SCOPE) return 'Cards due today';
  return (scope.startsWith('x:') ? d.exams?.find((e) => e.id === scope.slice(2))?.title : lectureOf(d, scope.slice(2))?.title) ?? 'Cards';
}

/** exams that are still to come, the next one first */
export const comingExams = (d: Dataset, now = Date.now()) => (d.exams ?? []).filter((x) => daysUntil(x.date, now) >= 0).sort((a, b) => a.date.localeCompare(b.date));

/** how much of it sits, 0..100: cards known over all cards */
export const knownShare = (p: ExamPlan) => {
  const [k, n] = p.lectures.reduce(([a, b], l) => [a + l.known, b + l.cards], [0, 0]);
  return n ? Math.round((k / n) * 100) : 0;
};

/* ------------------------------------------------------------------ MyCalendar */

export interface CalendarExam {
  id: string;
  title: string;
  date: string;
}
/** the date in MyCalendar moved: the exam moves with it */
export function followCalendar(d: Dataset, events: CalendarExam[], now = Date.now()): { data: Dataset; moved: Exam[] } {
  const by = new Map(events.map((e) => [e.id, e]));
  const moved: Exam[] = [];
  const exams = d.exams?.map((x) => {
    const e = x.eventId ? by.get(x.eventId) : undefined;
    if (!e || e.date === x.date) return x;
    const y = { ...x, date: e.date, updatedAt: now };
    moved.push(y);
    return y;
  });
  return moved.length ? { data: { ...d, exams }, moved } : { data: d, moved };
}
/** the folder an exam's name points to ("Linear Algebra exam" → "Linear Algebra") */
export function folderFor(d: Dataset, title: string): string | undefined {
  const w = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  const t = ` ${w(title)} `;
  return d.folders
    .filter((f) => f.space !== 'pages' && w(f.name).length > 1 && t.includes(` ${w(f.name)} `))
    .sort((a, b) => b.name.length - a.name.length)[0]?.id;
}
export const longDay = (date: string) => new Date(`${date}T12:00:00`).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' });

