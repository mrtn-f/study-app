/*
 * The numbers behind Flashcards → Stats (components/CardStats.tsx, connector flashcards_stats). Pure functions of the
 * review log (`reviews`) and the cards' schedule; nothing is stored.
 *
 * "Remembered" = the first answer to a card on a day, for cards seen on an earlier day, was not "Again". Repeats within
 * a day and the first time a card is shown say nothing about memory, so they only count as activity.
 */
import { hiddenTitle } from './hideParts';
import type { Card, Dataset, Deck } from '../types';
import { queueFor } from './derived';
import { fmtMinutes, focusStats, type FocusStats } from './focus';
import { startOfDay, studyDay } from './ids';
import { isNew } from './srs';
import { decksInGroup } from './supersets';

/** how well a card sits: not seen, being learned (under a day), young (under 3 weeks), learned */
export type Stage = 'new' | 'learning' | 'young' | 'learned';
export const stageOf = (c: Card): Stage => (isNew(c) ? 'new' : c.srs.interval < 1 ? 'learning' : c.srs.interval < 21 ? 'young' : 'learned');

/** answers that test memory: how many, and how many were remembered */
export interface Recall {
  asked: number;
  right: number;
}
export const rate = (r: Recall): number | null => (r.asked ? r.right / r.asked : null);
const none = (): Recall => ({ asked: 0, right: 0 });
const add = (r: Recall, ok: boolean) => {
  r.asked++;
  if (ok) r.right++;
};

export interface DayStat extends Recall {
  /** local midnight of the flashcard day (starts 3 am) */
  day: number;
  /** answers given, repeats included */
  answers: number;
}
export interface SetStat {
  deck: Deck;
  total: number;
  learned: number;
  due: number;
  recall: Recall;
}
export interface CardStats {
  today: number;
  /** days in a row with reviews, today or yesterday included, and the longest run ever */
  streak: number;
  best: number;
  /** last 30 days and the 30 before */
  recall: Recall;
  before: Recall;
  stages: Record<Stage, number>;
  /** the last `weeks` weeks, Monday first, up to today */
  days: DayStat[];
  /** recall per week, oldest first */
  weeks: (Recall & { from: number })[];
  /** cards coming due: today (with what is overdue), then day by day */
  ahead: { day: number; cards: number }[];
  /** recall by three-hour block of the day (0 = 0–3 h …), last 90 days */
  hours: Recall[];
  sets: SetStat[];
  /** forgotten most often */
  hard: Card[];
  /** focus timer rounds; only for all sets */
  focus?: FocusStats;
}

/** the local midnight `n` days away (daylight saving changes don't shift it) */
export const dayPlus = (day: number, n: number) => {
  const d = new Date(day);
  d.setDate(d.getDate() + n);
  return startOfDay(d.getTime());
};

export function cardStats(d: Dataset, groupId = '', now = Date.now(), span = { weeks: 26, trend: 12, ahead: 14 }): CardStats {
  const decks = groupId ? decksInGroup(d, groupId) : d.decks;
  const ids = new Set(decks.map((k) => k.id));
  const cards = d.cards.filter((c) => ids.has(c.deckId));
  const deckOf = new Map(cards.map((c) => [c.id, c.deckId]));
  const t0 = studyDay(now);
  // a moved card counts where it is now; answers to deleted cards still count for the set they were in
  const log = d.reviews.filter((r) => ids.has(deckOf.get(r.cardId) ?? r.deckId)).sort((a, b) => a.at - b.at);

  const byDay = new Map<number, DayStat>();
  const perDeck = new Map<string, Recall>();
  const hours = Array.from({ length: 8 }, none);
  const recall = none();
  const before = none();
  const weekStart = dayPlus(t0, -((new Date(t0).getDay() + 6) % 7));
  const weeks = Array.from({ length: span.trend }, (_, i) => ({ ...none(), from: dayPlus(weekStart, -7 * (span.trend - 1 - i)) }));
  const lastDay = new Map<string, number>();
  const d30 = dayPlus(t0, -29);
  const d60 = dayPlus(t0, -59);
  const d90 = dayPlus(t0, -89);
  for (const r of log) {
    const day = studyDay(r.at);
    let s = byDay.get(day);
    if (!s) byDay.set(day, (s = { day, answers: 0, ...none() }));
    s.answers++;
    const seen = lastDay.get(r.cardId);
    lastDay.set(r.cardId, day);
    if (seen === undefined || seen === day) continue;
    const ok = r.grade > 1;
    add(s, ok);
    if (day >= d30) add(recall, ok);
    else if (day >= d60) add(before, ok);
    if (day >= d90) {
      add(hours[Math.floor(new Date(r.at).getHours() / 3)], ok);
      const k = deckOf.get(r.cardId) ?? r.deckId;
      if (!perDeck.has(k)) perDeck.set(k, none());
      add(perDeck.get(k)!, ok);
    }
    for (let i = weeks.length - 1; i >= 0; i--)
      if (day >= weeks[i].from) {
        add(weeks[i], ok);
        break;
      }
  }

  const days: DayStat[] = [];
  for (let day = dayPlus(weekStart, -7 * (span.weeks - 1)); day <= t0; day = dayPlus(day, 1)) days.push(byDay.get(day) ?? { day, answers: 0, ...none() });

  let streak = 0;
  for (let day = byDay.has(t0) ? t0 : dayPlus(t0, -1); byDay.has(day); day = dayPlus(day, -1)) streak++;
  let best = 0;
  let run = 0;
  let prev = 0;
  for (const day of byDay.keys()) {
    run = prev && dayPlus(prev, 1) === day ? run + 1 : 1;
    best = Math.max(best, run);
    prev = day;
  }

  const stages: Record<Stage, number> = { new: 0, learning: 0, young: 0, learned: 0 };
  for (const c of cards) stages[stageOf(c)]++;

  const active = new Set(decks.filter((k) => !k.inactive).map((k) => k.id));
  const ahead = Array.from({ length: span.ahead }, (_, i) => ({ day: dayPlus(t0, i), cards: 0 }));
  for (const c of cards) {
    if (c.off || isNew(c) || !active.has(c.deckId)) continue;
    const day = Math.max(t0, studyDay(c.srs.due));
    const slot = ahead.find((a) => a.day === day);
    if (slot) slot.cards++;
  }

  const sets = decks
    .map((deck): SetStat => {
      const own = cards.filter((c) => c.deckId === deck.id);
      return { deck, total: own.length, learned: own.filter((c) => stageOf(c) === 'learned').length, due: deck.inactive ? 0 : queueFor(d, deck.id, now).length, recall: perDeck.get(deck.id) ?? none() };
    })
    .filter((s) => s.total > 0)
    // the shakiest first; sets without answers yet at the end
    .sort((a, b) => (rate(a.recall) ?? 2) - (rate(b.recall) ?? 2) || a.deck.title.localeCompare(b.deck.title));

  return {
    today: byDay.get(t0)?.answers ?? 0,
    streak,
    best,
    recall,
    before,
    stages,
    days,
    weeks,
    ahead,
    hours,
    sets,
    ...(groupId ? {} : { focus: focusStats(d, now) }),
    hard: cards.filter((c) => c.srs.lapses > 1).sort((a, b) => b.srs.lapses - a.srs.lapses || a.srs.ease - b.srs.ease).slice(0, 5),
  };
}

const pct = (r: Recall) => (r.asked ? `${Math.round((r.right / r.asked) * 100)} % of ${r.asked}` : 'no reviews yet');
/** focus minutes in words, for the connector */
export const focusText = (f: FocusStats) =>
  `Today ${fmtMinutes(f.today)}, this week ${fmtMinutes(f.week)}, ${fmtMinutes(f.total)} in all. Per lecture: ${f.lectures.slice(0, 12).map((l) => `${l.title} ${fmtMinutes(l.minutes)}`).join(', ')}`;

/** the stats in words, for the connector */
export function statsText(s: CardStats, of: string): string {
  const day = (t: number) => new Date(t).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
  return [
    `# Flashcard stats: ${of}`,
    `Remembered (first answer of a day, cards seen before): ${pct(s.recall)} in the last 30 days, ${pct(s.before)} in the 30 days before`,
    `Streak: ${s.streak} days (longest ${s.best}) · answers today: ${s.today}`,
    `Cards: ${s.stages.new} new, ${s.stages.learning} learning, ${s.stages.young} getting there (back within 3 weeks), ${s.stages.learned} learned`,
    `Reviews due: ${s.ahead.slice(0, 7).map((a, i) => `${i ? day(a.day) : 'today'} ${a.cards}`).join(', ')}`,
    `By time of day (last 90 days): ${s.hours.flatMap((h, i) => (h.asked ? [`${i * 3}–${i * 3 + 3} h ${pct(h)}`] : [])).join(', ') || 'no reviews yet'}`,
    '',
    '## Sets, weakest first (last 90 days)',
    ...s.sets.map((x) => `- ${x.deck.title} (${x.deck.id}): remembered ${pct(x.recall)} · ${x.learned}/${x.total} learned · ${x.deck.inactive ? 'inactive' : `${x.due} due`}`),
    ...(s.focus?.total ? ['', '## Focus time (focus timer)', focusText(s.focus)] : []),
    '',
    '## Hardest cards',
    ...(s.hard.length ? s.hard.map((c) => `- ${hiddenTitle(c).replace(/\s+/g, ' ').slice(0, 140)} (${c.id}, set ${c.deckId}): forgotten ${c.srs.lapses}×`) : ['(none forgotten more than once)']),
  ].join('\n');
}
