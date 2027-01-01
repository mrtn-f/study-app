/*
 * What a finished review shows (components/ReviewEnd.tsx) and the cards the app has set aside
 * (components/SetAside.tsx). Pure functions.
 */
import type { Card, Dataset } from '../types';
import { isNew, type Grade } from './srs';
import { effectiveOptions, isLeech } from './studyOptions';
import { queueFor } from './derived';
import { isPlanScope, planCards } from './examPlan';
import { decksInScope } from './supersets';

export interface Answer {
  card: string;
  grade: Grade;
  at: number;
}
export interface ReviewSummary {
  /** different cards */
  cards: number;
  minutes: number;
  /** cards by their first answer: Again, Hard, Good, Easy */
  by: [number, number, number, number];
  /** first answered Again or Hard */
  hard: string[];
}

/** a pause longer than this isn't studying */
const PAUSE = 120_000;

export function summary(answers: Answer[], began: number): ReviewSummary {
  const first = new Map<string, Grade>();
  let ms = 0;
  let last = began;
  for (const a of answers) {
    if (!first.has(a.card)) first.set(a.card, a.grade);
    ms += Math.min(PAUSE, Math.max(0, a.at - last));
    last = a.at;
  }
  const by: ReviewSummary['by'] = [0, 0, 0, 0];
  for (const g of first.values()) by[g - 1]++;
  return { cards: first.size, minutes: Math.max(1, Math.round(ms / 60_000)), by, hard: [...first].filter(([, g]) => g <= 2).map(([id]) => id) };
}

/** reviews waiting tomorrow in this scope (without new cards and what is left over from today) */
export function dueTomorrow(d: Dataset, scope: string, now = Date.now()): number {
  const day = new Date(now);
  day.setDate(day.getDate() + 1);
  const today = new Set(queueFor(d, scope, now).map((c) => c.id));
  return queueFor(d, scope, day.getTime()).filter((c) => !isNew(c) && !today.has(c.id)).length;
}

/** forgotten at least this often = a different card helps more than another repetition */
export const SLIPPING = 4;
/** the cards of this review that keep slipping, the worst first */
export const slipping = (d: Dataset, ids: string[], max = 3): Card[] =>
  d.cards.filter((c) => ids.includes(c.id) && c.srs.lapses >= SLIPPING).sort((a, b) => b.srs.lapses - a.srs.lapses).slice(0, max);

/** cards left out of reviews because they were forgotten too often (review option "Set aside hard cards") */
export function setAside(d: Dataset, scope = ''): Card[] {
  // '' for reviews means the active sets; this list shows every set
  const plan = isPlanScope(scope);
  const decks = scope && !plan ? decksInScope(d, scope) : d.decks;
  const limit = new Map(decks.map((k) => [k.id, effectiveOptions(d, k.id).leechLapses]));
  return (plan ? planCards(d, scope) : d.cards).filter((c) => !c.off && isLeech(c, limit.get(c.deckId) ?? 0)).sort((a, b) => b.srs.lapses - a.srs.lapses);
}

/** back into the reviews: only being forgotten that often again sets a card aside once more */
export const bringBack = (d: Dataset, ids: string[]): Dataset => ({ ...d, cards: d.cards.map((c) => (ids.includes(c.id) ? { ...c, keptAt: c.srs.lapses } : c)) });

export const missed = (c: Card) => `missed ${c.srs.lapses} ${c.srs.lapses === 1 ? 'time' : 'times'}`;
const WORDS = ['', 'One card keeps', 'These two keep', 'These three keep'];
export const slipTitle = (n: number) => `${WORDS[n] ?? `These ${n} keep`} slipping`;
