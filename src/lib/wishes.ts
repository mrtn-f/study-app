/*
 * Claude on the iPad and iPhone without an API key on the server (native/claude.ts). Then a question or a quiz asked for there waits
 * as a `ClaudeWish` in the synced data; MyStudy on the Mac answers it (components/ClaudeWishes.tsx) and the answer syncs
 * back to where it was asked: a saved question on the card / document, a comment on the words, or a new quiz.
 * Pure functions.
 */
import type { AskNote, ClaudeWish, Dataset, NoteComment } from '../types';
import { asksOf, moreOf, sameTarget, saveAsk, turnsOf, type AskTarget, type Turn } from './asks';
import { addComment, patchComment } from './comments';

type Ask = NonNullable<ClaudeWish['ask']>;

export const addWish = (d: Dataset, w: ClaudeWish): Dataset => ({ ...d, wishes: [...(d.wishes ?? []), w] });
export const dropWish = (d: Dataset, id: string): Dataset => ({ ...d, wishes: d.wishes?.filter((w) => w.id !== id) });
export const failWish = (d: Dataset, id: string, error: string | undefined): Dataset => ({ ...d, wishes: d.wishes?.map((w) => (w.id === id ? { ...w, error } : w)) });
/** questions about this card, quiz question or document that have no answer yet */
export const wishesOn = (d: Dataset, t: AskTarget): ClaudeWish[] => (d.wishes ?? []).filter((w) => w.ask && sameTarget(w.ask.target, t));

/** the card, quiz question or document is still there */
export function targetExists(d: Dataset, t: AskTarget): boolean {
  if (t.kind === 'card') return d.cards.some((c) => c.id === t.id);
  if (t.kind === 'quiz') return !!d.quizSets.find((z) => z.id === t.quizId)?.questions.some((q) => q.id === t.id);
  return d.items.some((i) => i.id === t.id);
}

const commentOf = (d: Dataset, t: AskTarget, id: string): NoteComment | undefined => (t.kind === 'item' ? d.items.find((i) => i.id === t.id)?.comments?.find((c) => c.id === id) : undefined);

/** the conversation saved under this id so far ([] = none) */
export function savedTurns(d: Dataset, t: AskTarget, id: string): Turn[] {
  const c = commentOf(d, t, id);
  if (c?.ai) return turnsOf({ q: c.ai.q, a: c.text, more: c.ai.more });
  const n = asksOf(d, t).find((x) => x.id === id);
  return n ? turnsOf(n) : [];
}

export interface Talk {
  target: AskTarget;
  /** the selected words */
  quote?: string;
  page?: number;
  /** saved as a comment on these words / this picture instead */
  cm?: Ask['cm'];
}

/** stores a conversation under `id`: a comment on the selected words (first answer = its text, follow-ups in ai.more),
 *  or a saved question on the card / question / document */
export function saveTalk(d: Dataset, o: Talk, all: Turn[], id: string, short = false, now = Date.now()): Dataset {
  if (!all.length) return d;
  const [first] = all;
  const t = o.target;
  if (t.kind === 'item' && o.cm) {
    const { cm } = o;
    const old = commentOf(d, t, id);
    const ai = { q: first.q, ...(short ? { short: true } : {}), ...(all.length > 1 ? { more: moreOf(all, old?.ai?.more, now) } : {}) };
    return old
      ? patchComment(d, t.id, id, { text: first.a, ai, updatedAt: now })
      : addComment(d, t.id, {
          id,
          quote: cm.quote,
          ...(cm.prefix !== undefined ? { prefix: cm.prefix } : {}),
          ...(cm.pic ? { pic: cm.pic, ...(cm.picN ? { picN: cm.picN } : {}) } : {}),
          ...(cm.page ? { page: cm.page, rects: cm.rects ?? [] } : {}),
          text: first.a,
          ai,
          createdAt: now,
        });
  }
  const old = asksOf(d, t).find((n) => n.id === id);
  const more = moreOf(all, old?.more, now);
  const n: AskNote = {
    id,
    q: first.q,
    a: first.a,
    at: old?.at ?? now,
    ...(old?.quote ? { quote: old.quote } : o.quote ? { quote: o.quote.slice(0, 600) } : {}),
    ...(old?.page ? { page: old.page } : o.page ? { page: o.page } : {}),
    ...(short ? { short: true } : {}),
    ...(more ? { more } : {}),
  };
  return saveAsk(d, t, n);
}

/** Claude's answer goes where the question was asked, and the question no longer waits */
export function answerWish(d: Dataset, w: ClaudeWish, answer: string, now = Date.now()): Dataset {
  if (!w.ask || !d.wishes?.some((x) => x.id === w.id)) return d;
  const { target, saveAs, question } = w.ask;
  const next = targetExists(d, target) ? saveTalk(d, w.ask, [...savedTurns(d, target, saveAs), { q: question, a: answer }], saveAs, commentOf(d, target, saveAs)?.ai?.short ?? asksOf(d, target).find((x) => x.id === saveAs)?.short, now) : d;
  return dropWish(next, w.id);
}
