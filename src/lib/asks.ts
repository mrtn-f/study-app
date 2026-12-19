/*
 * "Ask Claude" (components/AskClaude.tsx): questions asked about a flashcard, a quiz question or a document (or words
 * selected in it), saved with Claude's answer by the bookmark in the answer bubble. Pure: used by the app, the
 * connector and the tests.
 *
 *   card      → Card.asks                       (boxes around the card in reviews and quizzes)
 *   quiz      → QuizSet.questions[n].asks        (a question of a quiz Claude made from documents)
 *   item      → Item.asks                       (a note, Library page or PDF: boxes below its top bar)
 */
import type { AskNote, Card, Dataset, QuizQuestion } from '../types';

export type AskTarget = { kind: 'card'; id: string } | { kind: 'quiz'; quizId: string; id: string } | { kind: 'item'; id: string };

export const sameTarget = (a: AskTarget, b: AskTarget) => a.kind === b.kind && a.id === b.id && (a.kind !== 'quiz' || (b.kind === 'quiz' && a.quizId === b.quizId));

export function asksOf(d: Dataset, t: AskTarget): AskNote[] {
  if (t.kind === 'card') return d.cards.find((c) => c.id === t.id)?.asks ?? [];
  if (t.kind === 'quiz') return d.quizSets.find((z) => z.id === t.quizId)?.questions.find((q) => q.id === t.id)?.asks ?? [];
  return d.items.find((i) => i.id === t.id)?.asks ?? [];
}

function patchAsks(d: Dataset, t: AskTarget, fn: (a: AskNote[]) => AskNote[]): Dataset {
  const set = (a: AskNote[]) => (a.length ? a : undefined);
  if (t.kind === 'card') return { ...d, cards: d.cards.map((c) => (c.id === t.id ? { ...c, asks: set(fn(c.asks ?? [])) } : c)) };
  if (t.kind === 'quiz')
    return {
      ...d,
      quizSets: d.quizSets.map((z) => (z.id === t.quizId ? { ...z, questions: z.questions.map((q) => (q.id === t.id ? { ...q, asks: set(fn(q.asks ?? [])) } : q)) } : z)),
    };
  return { ...d, items: d.items.map((i) => (i.id === t.id ? { ...i, asks: set(fn(i.asks ?? [])), updatedAt: Date.now() } : i)) };
}

/** adds a saved question (or replaces the one with the same id) */
export const saveAsk = (d: Dataset, t: AskTarget, n: AskNote): Dataset => patchAsks(d, t, (a) => [...a.filter((x) => x.id !== n.id), n]);
export const removeAsk = (d: Dataset, t: AskTarget, id: string): Dataset => patchAsks(d, t, (a) => a.filter((x) => x.id !== id));

/** a flashcard / quiz question written out for Claude: type, question, the right answer, explanation */
export function cardText(c: Pick<Card, 'type' | 'front' | 'back' | 'options' | 'truth' | 'explanation' | 'hint'> | QuizQuestion): string {
  const l: string[] = [];
  const kind = { basic: 'question card', mc: 'multiple choice', gap: 'gap text (the {{…}} parts are the gaps the student fills in)', tf: 'true / false statement' }[c.type];
  l.push(`Type: ${kind}`);
  l.push(`${c.type === 'tf' ? 'Statement' : c.type === 'gap' ? 'Text' : 'Question'}: ${c.front}`);
  if (c.type === 'basic' && c.back) l.push(`Answer: ${c.back}`);
  if (c.type === 'mc') l.push('Options:', ...(c.options ?? []).map((o) => `- [${o.correct ? 'x' : ' '}] ${o.text}`), '(x = correct)');
  if (c.type === 'tf') l.push(`Correct answer: ${c.truth ? 'true' : 'false'}`);
  if (c.type !== 'basic' && c.back) l.push(`Extra text after answering: ${c.back}`);
  if (c.hint) l.push(`Hint: ${c.hint}`);
  if (c.explanation) l.push(`Explanation: ${c.explanation}`);
  return l.join('\n');
}

/** one line for lists (the connector, exports): "Q → A" without Markdown */
export function askLine(n: AskNote, max = 400): string {
  const a = n.a.replace(/[*_`#>=$]+/g, '').replace(/\s+/g, ' ').trim();
  return `${n.quote ? `on “${n.quote.replace(/\s+/g, ' ').slice(0, 120)}”: ` : ''}${n.q.replace(/\s+/g, ' ').trim()} → ${a.length > max ? a.slice(0, max - 1) + '…' : a}`;
}

/** reads Claude's summary reply: {"question": "…", "answer": "…"} (also inside a ``` fence or with text around it) */
export function parseSummary(s: string): { q: string; a: string } | null {
  const m = /\{[\s\S]*\}/.exec(s);
  if (!m) return null;
  try {
    const j = JSON.parse(m[0]) as { question?: unknown; answer?: unknown };
    if (typeof j.question === 'string' && typeof j.answer === 'string' && j.answer.trim()) return { q: j.question.trim(), a: j.answer.trim() };
  } catch {
    /* not JSON */
  }
  return null;
}

/** total saved questions of a set's cards (export asks whether to include them) */
export const deckAskCount = (d: Dataset, deckId: string) => d.cards.reduce((n, c) => n + (c.deckId === deckId ? (c.asks?.length ?? 0) : 0), 0);
