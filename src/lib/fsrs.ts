/*
 * The newer schedule (FSRS-6, open-spaced-repetition; review option `method: 'fsrs'`). Pure functions.
 *
 * Every card has a memory of two numbers: stability (days until the chance to remember falls to 90 %) and difficulty
 * (1–10). They are worked out from the review log each time and never stored, so undo, sync and older versions of the app
 * need nothing new. A card with ratings from before the log (Anki imports) starts from its present interval instead.
 *
 * `compareSchedules` replays the user's own ratings with both schedules and says whose prediction was closer: the test
 * shown before switching.
 */
import type { Card, Dataset, ReviewLog, Srs, StudyOptions } from '../types';
import { studyDay } from './ids';
import { schedule, type Grade } from './srs';

/** the published default weights (ts-fsrs 5, trained on some 700 million Anki reviews) */
const W = [0.212, 1.2931, 2.3065, 8.2956, 6.4133, 0.8334, 3.0194, 0.001, 1.8722, 0.1666, 0.796, 1.4835, 0.0614, 0.2629, 1.6483, 0.6014, 1.8729, 0.5425, 0.0912, 0.0658, 0.1542];
const DECAY = -W[20];
const FACTOR = 0.9 ** (1 / DECAY) - 1;
const DAY = 86_400_000;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

export interface Memory {
  /** days until the chance to remember is 90 % */
  stability: number;
  /** 1 (easy) – 10 */
  difficulty: number;
}

/** the chance to remember a card after `days` */
export const chance = (days: number, stability: number) => (1 + (FACTOR * Math.max(0, days)) / stability) ** DECAY;
/** after how many days the chance falls to `keep` (0–1) */
export const daysUntil = (stability: number, keep: number) => (stability / FACTOR) * (keep ** (1 / DECAY) - 1);

const firstDifficulty = (g: number) => W[4] - Math.exp((g - 1) * W[5]) + 1;

/** the memory after an answer; `m` null = the card's first one, `days` since the last answer (0 = the same day) */
export function remember(m: Memory | null, grade: Grade, days: number): Memory {
  if (!m) return { stability: W[grade - 1], difficulty: clamp(firstDifficulty(grade), 1, 10) };
  const { stability: s, difficulty: d } = m;
  const r = chance(days, s);
  let next: number;
  if (days < 1) {
    const f = s ** -W[19] * Math.exp(W[17] * (grade - 3 + W[18]));
    next = s * (grade >= 2 ? Math.max(f, 1) : f);
  } else if (grade === 1) {
    next = Math.min(W[11] * d ** -W[12] * ((s + 1) ** W[13] - 1) * Math.exp((1 - r) * W[14]), s / Math.exp(W[17] * W[18]));
  } else {
    next = s * (1 + Math.exp(W[8]) * (11 - d) * s ** -W[9] * (Math.exp((1 - r) * W[10]) - 1) * (grade === 2 ? W[15] : 1) * (grade === 4 ? W[16] : 1));
  }
  const nd = d + (-W[6] * (grade - 3) * (10 - d)) / 9;
  return { stability: clamp(next, 0.001, 36500), difficulty: clamp(W[7] * firstDifficulty(4) + (1 - W[7]) * nd, 1, 10) };
}

const daysBetween = (a: number, b: number) => Math.max(0, Math.round((studyDay(b) - studyDay(a)) / DAY));

/** every card's answers, oldest first (kept per review log, which is replaced when it changes) */
const logs = new WeakMap<ReviewLog[], Map<string, ReviewLog[]>>();
export function logOf(d: Dataset, cardId: string): ReviewLog[] {
  let m = logs.get(d.reviews);
  if (!m) {
    m = new Map();
    for (const r of d.reviews) {
      const l = m.get(r.cardId);
      if (l) l.push(r);
      else m.set(r.cardId, [r]);
    }
    for (const l of m.values()) l.sort((a, b) => a.at - b.at);
    logs.set(d.reviews, m);
  }
  return m.get(cardId) ?? [];
}

/** the log tells the card's whole story: it isn't known better than its answers there explain (imported cards are) */
function complete(s: Srs, log: ReviewLog[]): boolean {
  let known = 0;
  for (let i = log.length - 1; i >= 0 && log[i].grade !== 1; i--) known++;
  const forgotten = log.some((r) => r.grade === 1);
  return s.reps <= known || (forgotten && known > 0);
}

/** what is known about a card's memory now; null = never answered */
export function memoryOf(s: Srs, log: ReviewLog[], keep = 0.9): Memory | null {
  if (!log.length || !complete(s, log)) {
    if (!s.last && s.reps === 0) return null;
    if (s.interval < 1) return remember(null, 1, 0);
    // from its interval (due when the chance is `keep`) and how easy it was
    return { stability: Math.max(0.5, s.interval / daysUntil(1, keep)), difficulty: clamp(5 - (s.ease - 2.5) * 3.3, 1, 10) };
  }
  let m: Memory | null = null;
  let last = 0;
  for (const r of log) {
    m = remember(m, r.grade as Grade, last ? daysBetween(last, r.at) : 0);
    last = r.at;
  }
  return m;
}

/** days until the card should come back after this answer (not rounded) */
export function fsrsDays(s: Srs, log: ReviewLog[], grade: Grade, now: number, keep: number): number {
  const before = memoryOf(s, log, keep);
  const last = s.last ?? log[log.length - 1]?.at;
  return daysUntil(remember(before, grade, before && last ? daysBetween(last, now) : 0).stability, keep);
}

/* ------------------------------------------------------------------ the test on your own ratings */

/** fewer answers than this say too little */
export const ENOUGH_ANSWERS = 100;

export interface ScheduleTest {
  /** answers that test memory (a card seen on an earlier day) */
  answers: number;
  /** cards they belong to */
  cards: number;
  /** share really remembered */
  real: number;
  /** what each schedule expected on average */
  now: number;
  fsrs: number;
  /** how far each was off, in points of 100: per group of answers with a similar expectation, weighted */
  nowOff: number;
  fsrsOff: number;
  /** few = not enough answers yet, same = less than half a point apart */
  better: 'fsrs' | 'now' | 'same' | 'few';
}

type Guess = { p: number; ok: boolean };
/** how far expectations are from what happened: answers sorted by expectation, in groups, root mean square */
function off(all: Guess[]): number {
  const list = [...all].sort((a, b) => a.p - b.p);
  const groups = Math.min(10, Math.max(1, Math.floor(list.length / 25)));
  let sum = 0;
  for (let g = 0; g < groups; g++) {
    const part = list.slice(Math.round((g * list.length) / groups), Math.round(((g + 1) * list.length) / groups));
    const p = part.reduce((n, x) => n + x.p, 0) / part.length;
    const ok = part.filter((x) => x.ok).length / part.length;
    sum += part.length * (p - ok) ** 2;
  }
  return list.length ? Math.sqrt(sum / list.length) * 100 : 0;
}

/**
 * Both schedules look at the same past answers and only ever at what came before each one. The present schedule expects
 * a card to be known at 90 % on the day it is due, and correspondingly more or less on another day.
 */
export function compareSchedules(d: Dataset, optionsOf: (deckId: string) => StudyOptions = () => ({})): ScheduleTest {
  const now: Guess[] = [];
  const fsrs: Guess[] = [];
  const cards = new Set<string>();
  const byId = new Map<string, Card>(d.cards.map((c) => [c.id, c]));
  const seen = new Set<string>();
  for (const { cardId } of d.reviews) {
    const card = byId.get(cardId);
    if (!card || seen.has(cardId)) continue;
    seen.add(cardId);
    const log = logOf(d, cardId);
    if (!complete(card.srs, log)) continue;
    const o = optionsOf(card.deckId);
    let m: Memory | null = null;
    let s: Srs = { due: 0, interval: 0, ease: 2.5, reps: 0, lapses: 0 };
    let last = 0;
    for (const r of log) {
      const days = last ? daysBetween(last, r.at) : 0;
      if (m && days >= 1) {
        const ok = r.grade > 1;
        fsrs.push({ p: chance(days, m.stability), ok });
        // a card still in its learning minutes was expected back the same day
        now.push({ p: chance(days, Math.max(0.5, s.interval)), ok });
        cards.add(cardId);
      }
      m = remember(m, r.grade as Grade, days);
      s = schedule(s, r.grade as Grade, r.at, o);
      last = r.at;
    }
  }
  const mean = (l: Guess[]) => (l.length ? l.reduce((n, x) => n + x.p, 0) / l.length : 0);
  const nowOff = off(now);
  const fsrsOff = off(fsrs);
  return {
    answers: fsrs.length,
    cards: cards.size,
    real: fsrs.length ? fsrs.filter((x) => x.ok).length / fsrs.length : 0,
    now: mean(now),
    fsrs: mean(fsrs),
    nowOff,
    fsrsOff,
    better: fsrs.length < ENOUGH_ANSWERS ? 'few' : Math.abs(nowOff - fsrsOff) < 0.5 ? 'same' : fsrsOff < nowOff ? 'fsrs' : 'now',
  };
}

/** the test in words (Review options and the connector) */
export function testText(t: ScheduleTest): string {
  if (t.better === 'few') return `Not enough of your own ratings yet to compare: ${t.answers} of ${ENOUGH_ANSWERS} answers on cards seen on an earlier day.`;
  const p = (v: number) => `${Math.round(v * 100)} %`;
  const by = (v: number) => `${v < 9.95 ? v.toFixed(1) : Math.round(v)} points`;
  const end = { fsrs: 'The newer schedule knows your memory better.', now: 'The present schedule knows your memory better. Keep it.', same: 'Both are about equally close.' }[t.better];
  return `Tested on ${t.answers.toLocaleString('en-US')} of your own answers. You remembered ${p(t.real)}. The present schedule expected ${p(t.now)} and was off by ${by(t.nowOff)}, the newer one expected ${p(t.fsrs)} and was off by ${by(t.fsrsOff)}. ${end}`;
}
