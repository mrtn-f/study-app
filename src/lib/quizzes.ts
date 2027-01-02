/*
 * Quizzes made from documents (QuizSet). Quizzes → "Create quiz": pick notes / PDFs or whole folders, Claude writes
 * the questions in Card Markdown (POST /api/claude/quiz, lib/claudePrompts.ts → quizPrompt), the result is filed under the
 * Library folder of its documents. Creating runs in the background (lib/quizJobs.ts), so the dialog can close at once.
 * This file is pure (the connector uses it too).
 *
 * When a quiz is due again comes from its last finished attempt: never taken → now; then 1 / 3 / 7 / 14 days
 * depending on the score (< 60 % / < 80 % / < 95 % / better).
 */
import type { Dataset, Item, QuizResult, QuizSet } from '../types';
import { parseCardMarkdown } from './cardFormat';
import { resolveSource } from './importers';
import { DAY, startOfDay, uid } from './ids';

export function lastAttempt(d: Dataset, quizId: string): QuizResult | undefined {
  return d.quizzes.filter((q) => q.quizId === quizId && q.total > 0 && q.answered >= q.total).sort((a, b) => b.at - a.at)[0];
}

export function openAttempt(d: Dataset, quizId: string): QuizResult | undefined {
  return d.quizzes.filter((q) => q.quizId === quizId && q.answered < q.total).sort((a, b) => b.at - a.at)[0];
}

/** epoch ms when the quiz is due (≤ now = due) */
export function quizDue(d: Dataset, z: QuizSet): number {
  const last = lastAttempt(d, z.id);
  if (!last) return z.createdAt;
  const pct = last.correct / last.total;
  const days = pct < 0.6 ? 1 : pct < 0.8 ? 3 : pct < 0.95 ? 7 : 14;
  return startOfDay(last.at) + days * DAY;
}

export function dueLabel(at: number, now = Date.now()): string {
  if (at <= now) return 'Due now';
  const days = Math.round((startOfDay(at) - startOfDay(now)) / DAY);
  if (days <= 0) return 'Today';
  if (days === 1) return 'Tomorrow';
  if (days < 7) return new Date(at).toLocaleDateString('en', { weekday: 'long' });
  return `In ${days} days`;
}

/** Library folders from the root down to `folderId` */
export function folderPath(d: Dataset, folderId: string | null) {
  const out: Dataset['folders'] = [];
  const seen = new Set<string>();
  let f = d.folders.find((x) => x.id === folderId);
  while (f && !seen.has(f.id)) {
    seen.add(f.id);
    out.unshift(f);
    f = d.folders.find((x) => x.id === f!.parentId);
  }
  return out;
}

/** the deepest folder all items share (null = Library root) */
export function commonFolder(d: Dataset, items: Item[]): string | null {
  if (!items.length) return null;
  const paths = items.map((i) => folderPath(d, i.folderId).map((f) => f.id));
  let common: string | null = null;
  for (let k = 0; ; k++) {
    const id = paths[0][k];
    if (!id || !paths.every((p) => p[k] === id)) break;
    common = id;
  }
  return common;
}

/** notes and PDFs of the Library inside a folder and all its sub-folders */
export function docsInFolder(d: Dataset, folderId: string): Item[] {
  const ids = new Set([folderId]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const f of d.folders) if (f.parentId && ids.has(f.parentId) && !ids.has(f.id) && f.space !== 'pages') (ids.add(f.id), (grew = true));
  }
  return d.items.filter((i) => i.space !== 'pages' && (i.kind === 'note' || i.kind === 'pdf') && i.folderId && ids.has(i.folderId));
}

/* ------------------------------------------------------------------ Card Markdown → QuizSet */

export function quizFromMarkdown(d: Dataset, markdown: string, opts: { sources: Item[]; title?: string; folderId?: string | null; origin?: string }) {
  const parsed = parseCardMarkdown(markdown);
  const now = Date.now();
  const main = opts.sources.length === 1 ? opts.sources[0] : undefined;
  const quiz: QuizSet = {
    id: uid('qz'),
    title: opts.title || parsed.meta.deck || (main ? `${main.title.replace(/\.pdf$/i, '')} quiz` : 'New quiz'),
    description: parsed.meta.description,
    sourceItemIds: opts.sources.map((i) => i.id),
    folderId: opts.folderId !== undefined ? opts.folderId : commonFolder(d, opts.sources),
    questions: parsed.cards.map((p) => ({
      id: uid('qq'),
      type: p.type,
      front: p.front,
      back: p.back,
      options: p.options,
      truth: p.truth,
      explanation: p.explanation,
      hint: p.hint,
      tags: p.tags,
      source: p.sourceRef ? resolveSource(p.sourceRef, d.items, main) : undefined,
      ...(p.asks?.length ? { asks: p.asks.map((a, k) => ({ id: uid('ak'), q: a.q, a: a.a, at: Date.now() + k, ...(a.more?.length ? { more: a.more.map((t) => ({ ...t, at: Date.now() + k })) } : {}) })) } : {}),
    })),
    createdAt: now,
    updatedAt: now,
    origin: opts.origin,
  };
  return { quiz, errors: parsed.errors };
}


/* ------------------------------------------------------------------ changes from the Quizzes page (and the connector) */

export function renameQuiz(d: Dataset, id: string, title: string): Dataset {
  const t = title.trim();
  return t ? { ...d, quizSets: d.quizSets.map((z) => (z.id === id ? { ...z, title: t, updatedAt: Date.now() } : z)) } : d;
}

export function moveQuizzes(d: Dataset, ids: string[], folderId: string | null): Dataset {
  return { ...d, quizSets: d.quizSets.map((z) => (ids.includes(z.id) && z.folderId !== folderId ? { ...z, folderId, updatedAt: Date.now() } : z)) };
}

/** a copy of the questions as a new quiz that has not been taken yet */
export function duplicateQuiz(d: Dataset, id: string): { data: Dataset; copy?: QuizSet } {
  const z = d.quizSets.find((x) => x.id === id);
  if (!z) return { data: d };
  const now = Date.now();
  const copy: QuizSet = { ...z, id: uid('qz'), title: `${z.title} copy`, questions: z.questions.map((q) => ({ ...q, id: uid('qq') })), createdAt: now, updatedAt: now };
  return { data: { ...d, quizSets: [...d.quizSets, copy] }, copy };
}

/** forgets every attempt of these quizzes (scores, marks, when they are due); `removed` brings them back */
export function resetResults(d: Dataset, ids: string[]): { data: Dataset; removed: QuizResult[] } {
  const removed = d.quizzes.filter((q) => q.quizId && ids.includes(q.quizId));
  return { data: removed.length ? { ...d, quizzes: d.quizzes.filter((q) => !removed.includes(q)) } : d, removed };
}
