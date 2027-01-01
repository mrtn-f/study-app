/* What the Mac does for the study projects' waiting texts (lib/projects.ts askFor): a card set from a lecture's documents.
 * Summaries, reviews and exercises are written by lib/writerJobs.ts, quizzes by lib/quizJobs.ts. */
import type { ClaudeWish, Dataset, Item } from '../types';
import { api } from './api';
import { parseCardMarkdown } from './cardFormat';
import { headingsOf } from './ids';
import { importParsed } from './importers';
import { allPdfTexts } from './pdfText';
import { ensureGroupPath } from './supersets';
import { DEFAULT_CARDS_PROMPT } from './studyStyle';
import { dropWish } from './wishes';
import { writable } from './writer';

export const cardSetId = (w: ClaudeWish) => `deck_${w.id}`;

/** the documents as one text; a PDF's pages are numbered so cards can point at them */
export function cardText(items: Item[], pdf: ReadonlyMap<string, string[]>, budget = 170_000): string {
  const each = Math.floor(budget / Math.max(1, items.length));
  return items
    .map((i) => {
      const text = i.kind === 'pdf' ? (pdf.get(i.fileId ?? '') ?? []).map((t, n) => (t.trim() ? `[page ${n + 1}]\n${t.trim()}` : '')).filter(Boolean).join('\n\n') : (i.content ?? '').trim();
      return text && items.length > 1 ? `# ${i.title}\n\n${text.slice(0, each)}` : text.slice(0, each);
    })
    .filter(Boolean)
    .join('\n\n');
}

/** Claude's Card Markdown as a new set in the project's superset */
export function addCardSet(d: Dataset, w: ClaudeWish, markdown: string, items: Item[]): Dataset {
  const c = w.cards!;
  const parsed = parseCardMarkdown(markdown);
  if (!parsed.cards.length) throw new Error('Claude’s answer had no cards in Card Markdown.');
  const g = ensureGroupPath(d, c.group);
  // the set's name and place are the project's, whatever Claude wrote in the head
  const meta = { ...parsed.meta, deck: undefined, superset: undefined, folder: undefined };
  const r = importParsed(g.d, { ...parsed, meta }, { title: c.title, folderId: items[0]?.folderId ?? null, sourceItemId: items[0]?.id, groupId: g.id, origin: 'Claude' });
  const id = cardSetId(w);
  return { ...g.d, deckGroups: r.deckGroups, decks: [...g.d.decks.filter((k) => k.id !== id), { ...r.deck, id }], cards: [...g.d.cards.filter((k) => k.deckId !== id), ...r.cards.map((k) => ({ ...k, deckId: id }))] };
}

export async function writeCardsWish(data: Dataset, w: ClaudeWish): Promise<(d: Dataset) => Dataset> {
  const items = w.cards!.itemIds.map((id) => data.items.find((i) => i.id === id)).filter(writable);
  if (!items.length) throw new Error('These documents are gone.');
  const text = cardText(items, await allPdfTexts(items));
  if (!text) throw new Error('There is no text to work from (a scanned PDF has none).');
  const main = items[0];
  const r = await api<{ markdown?: string; error?: string }>('/api/claude/tailor', {
    method: 'POST',
    json: { text, highlights: true, choice: true, gaps: true, generate: true, sourceTitle: main.title, ...(main.kind === 'pdf' ? { pages: true } : { sourceHeadings: headingsOf(main.content ?? '').map((h) => h.text) }), extra: w.cards!.extra, style: w.cards!.style || DEFAULT_CARDS_PROMPT },
  });
  if (!r.markdown) throw new Error(r.error || 'Claude sent no cards.');
  addCardSet(data, w, r.markdown, items); // an answer without cards fails here, before anything is changed
  return (d) => (d.wishes?.some((x) => x.id === w.id) ? dropWish(addCardSet(d, w, r.markdown!, items), w.id) : d);
}
