/** numbers and lists the start pages and the flashcard pages show (pure functions of the dataset) */
import type { Card, Dataset, Deck, Item } from '../types';
import { isPlanScope, planQueue } from './examPlan';
import { studyQueue } from './studyOptions';
import { reviewDay, toReview } from './uniLinks';
import { aboutNow, startOfDay } from './ids';
import { decksInGroup } from './supersets';

/** today's queue for a scope: '' = all active sets, 'sel' = the quick selection, 'g:<id>' = a superset, 'x:' / 'l:' = an exam's portion / a lecture (lib/examPlan.ts), else one set
 *  (lib/supersets.ts), with the review options of every set (lib/studyOptions.ts) */
export function queueFor(d: Dataset, scope: string, now = aboutNow()): Card[] {
  return isPlanScope(scope) ? planQueue(d, scope, now) : studyQueue(d, scope, now);
}

/** cards, due and learned counts of a superset (all levels below it) */
export function groupStats(d: Dataset, groupId: string, now = aboutNow()) {
  const decks = decksInGroup(d, groupId);
  const ids = new Set(decks.map((k) => k.id));
  const cards = d.cards.filter((c) => ids.has(c.deckId));
  return {
    sets: decks.length,
    total: cards.length,
    due: queueFor(d, `g:${groupId}`, now).length,
    mature: cards.filter((c) => c.srs.interval >= 21).length,
  };
}

export function deckStats(d: Dataset, deck: Deck, now = aboutNow()) {
  const cards = d.cards.filter((c) => c.deckId === deck.id);
  const q = queueFor(d, deck.id, now);
  const fresh = cards.filter((c) => c.srs.reps === 0 && !c.srs.last).length;
  const mature = cards.filter((c) => c.srs.interval >= 21).length;
  return { total: cards.length, due: q.length, fresh, mature };
}

export const reviewMinutes = (n: number) => Math.max(1, Math.round((n * 15) / 60));

export interface ContinueEntry {
  key: string;
  kind: 'item' | 'quiz';
  title: string;
  detail: string;
  progress?: number;
  color: string;
  itemId?: string;
  deckId?: string;
  at: number;
}

export const KIND_LABEL: Record<string, string> = { note: 'Page', pdf: 'PDF', image: 'Image', file: 'File', notebook: 'Notebook' };
const KIND_COLOR: Record<string, string> = { note: '#8b7cf0', pdf: '#e9a05a', image: '#5b9df0', file: '#8b8e99', notebook: '#4fb99f' };

export function itemDetail(i: Item) {
  if (i.kind === 'pdf' && i.pages) return `PDF · page ${i.page ?? 1} of ${i.pages}`;
  if (i.kind === 'notebook') return `Notebook · ${i.sheets?.length ?? 0} page${i.sheets?.length === 1 ? '' : 's'}`;
  return KIND_LABEL[i.kind];
}

export function continueList(d: Dataset, max = 3): ContinueEntry[] {
  const items: ContinueEntry[] = d.items
    .filter((i) => i.lastOpenedAt)
    .map((i) => ({
      key: i.id,
      kind: 'item',
      title: i.title,
      detail: itemDetail(i),
      progress: i.kind === 'pdf' && i.pages ? (i.page ?? 1) / i.pages : undefined,
      color: KIND_COLOR[i.kind],
      itemId: i.id,
      at: i.lastOpenedAt!,
    }));
  const quizzes: ContinueEntry[] = d.quizzes
    .filter((q) => q.answered < q.total && (!q.quizId || d.quizSets.some((z) => z.id === q.quizId)))
    .map((q) => ({
      key: q.id,
      kind: 'quiz',
      title: q.quizId ? (d.quizSets.find((z) => z.id === q.quizId)?.title ?? 'Quiz') : `${d.decks.find((k) => k.id === q.deckId)?.title ?? 'Quiz'} quiz`,
      detail: `${q.answered} of ${q.total} answered`,
      progress: q.answered / q.total,
      color: '#3fb37f',
      deckId: q.quizId ? `qz:${q.quizId}` : q.deckId,
      at: q.at,
    }));
  return [...items, ...quizzes].sort((a, b) => b.at - a.at).slice(0, max);
}

export interface TodoEntry {
  key: string;
  title: string;
  detail: string;
  when: string;
  urgent: boolean;
  itemId?: string;
  deckId?: string;
}

const dayLabel = (iso: string) => {
  const t = new Date(iso + 'T12:00:00').getTime();
  const days = Math.round((startOfDay(t) - startOfDay()) / 86_400_000);
  if (days < 0) return 'Overdue';
  if (days === 0) return 'Today';
  if (days === 1) return 'Tomorrow';
  return new Date(t).toLocaleDateString(undefined, { weekday: 'short' });
};

/** to-dos: items marked for review, decks with due cards */
export function todoList(d: Dataset, max = 3): TodoEntry[] {
  const folderName = (id: string | null) => d.folders.find((f) => f.id === id)?.name ?? 'Library';
  const reviews: (TodoEntry & { sort: number })[] = d.items
    .filter(toReview)
    .map((i) => ({ i, day: reviewDay(i)! }))
    .map(({ i, day }) => ({
      key: i.id,
      title: `Review “${i.title}”`,
      detail: `${folderName(i.folderId)} · ${i.uniTasks?.some((l) => !l.done && !l.gone) ? 'uni task' : 'marked for review'}`,
      when: dayLabel(day),
      urgent: dayLabel(day) === 'Today' || dayLabel(day) === 'Overdue',
      itemId: i.id,
      sort: new Date(day + 'T12:00:00').getTime(),
    }));
  const decks = d.decks
    .filter((k) => !k.inactive)
    .map((k) => ({ k, due: queueFor(d, k.id).length }))
    .filter((x) => x.due > 0)
    .map((x) => ({
      key: x.k.id,
      title: `Practise “${x.k.title}”`,
      detail: `${folderName(x.k.folderId)} · ${x.due} card${x.due === 1 ? '' : 's'} due`,
      when: 'Today',
      urgent: true,
      deckId: x.k.id,
      sort: Date.now(),
    }));
  return [...reviews, ...decks].sort((a, b) => a.sort - b.sort).slice(0, max);
}

export const greeting = (d = new Date()) => {
  const h = d.getHours();
  return h < 5 ? 'Good night' : h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening';
};

export const partOfDay = (d = new Date()) => {
  const h = d.getHours();
  const wd = d.toLocaleDateString('en', { weekday: 'long' });
  return `${wd} ${h < 12 ? 'morning' : h < 18 ? 'afternoon' : 'evening'}`;
};

export const longDate = (d = new Date()) => d.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' });
