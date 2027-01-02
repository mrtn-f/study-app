/* What the Mac does for the study projects' waiting texts (lib/projects.ts askFor): a card set from a lecture's documents.
 * and the comparison or topic map over all of them. Summaries, reviews and exercises are written by lib/writerJobs.ts, quizzes by lib/quizJobs.ts. */
import type { ClaudeWish, Dataset, Item } from '../types';
import { api } from './api';
import { parseCardMarkdown } from './cardFormat';
import { headingsOf } from './ids';
import { importParsed } from './importers';
import { allPdfTexts } from './pdfText';
import { keepWords } from './projectWeek';
import { placeCards } from './projectCards';
import { ensureGroupPath } from './supersets';
import { DEFAULT_CARDS_PROMPT } from './studyStyle';
import { dropWish } from './wishes';
import { haveText, readCompare, readMap, DEFAULT_COLS } from './projectAcross';
import { patchProject, projectOf } from './projects';
import { material, placesOf, writable } from './writer';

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

/** Claude's Card Markdown as a new set in the project's superset, which is on the path of its folder */
export function addCardSet(d: Dataset, w: ClaudeWish, markdown: string, items: Item[]): Dataset {
  const c = w.cards!;
  const parsed = parseCardMarkdown(markdown);
  if (!parsed.cards.length) throw new Error('Claude’s answer had no cards in Card Markdown.');
  const p = w.project && projectOf(d, w.project.id);
  const g = p ? placeCards(d, p, true) : ensureGroupPath(d, c.group);
  // the set's name and place are the project's, whatever Claude wrote in the head
  const meta = { ...parsed.meta, deck: undefined, superset: undefined, folder: undefined };
  const r = importParsed(g.d, { ...parsed, meta }, { title: c.title, folderId: items[0]?.folderId ?? null, sourceItemId: items[0]?.id, groupId: g.id, origin: 'Claude' });
  const id = cardSetId(w);
  return { ...g.d, deckGroups: r.deckGroups, decks: [...g.d.decks.filter((k) => k.id !== id), { ...r.deck, id }], cards: [...g.d.cards.filter((k) => k.deckId !== id), ...r.cards.map((k) => ({ ...k, deckId: id }))] };
}

/** the first set of a language project makes its superset: the words a day are its limit from then on */
const wordsADay = (d: Dataset, w: ClaudeWish) => {
  const p = w.project && projectOf(d, w.project.id);
  return p ? keepWords(d, p) : d;
};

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
  return (d) => (d.wishes?.some((x) => x.id === w.id) ? dropWish(wordsADay(addCardSet(d, w, r.markdown!, items), w), w.id) : d);
}

/** the comparison or the map: documents that are in it already are not read again */
export async function writeAcrossWish(data: Dataset, w: ClaudeWish): Promise<(d: Dataset) => Dataset> {
  const q = w.across!;
  const p = projectOf(data, w.project!.id);
  const items = q.itemIds.map((id) => data.items.find((i) => i.id === id)).filter(writable);
  if (!p || !items.length) throw new Error('These documents are gone.');
  const cols = q.cols?.length ? q.cols : DEFAULT_COLS;
  const sameCols = JSON.stringify(cols) === JSON.stringify(p.compare?.cols);
  const old = q.make === 'compare' ? (sameCols ? p.compare : undefined) : p.map;
  const known = new Set(q.make === 'compare' ? (sameCols ? p.compare?.rows.map((r) => r.itemId) : []) : p.map?.from);
  const fresh = items.filter((i) => !known.has(i.id));
  // everything is in it: made anew
  const anew = !fresh.length || !old;
  const use = anew ? items : fresh;
  const places = placesOf(use, await allPdfTexts(use), 230_000);
  if (!places.length) throw new Error('There is no text to work from (a scanned PDF has none).');
  const r = await api<{ text?: string; error?: string }>('/api/claude/across', { method: 'POST', json: { make: q.make, material: material(places), prompt: q.prompt, ...(q.make === 'compare' ? { cols } : {}), ...(anew ? {} : { have: haveText(data, p, q.make) }) } });
  if (!r.text) throw new Error(r.error || 'Claude sent nothing.');
  const keep = anew ? undefined : old;
  const patch = q.make === 'compare' ? { compare: readCompare(r.text, places, cols, keep as typeof p.compare) } : { map: readMap(r.text, places, use.map((i) => i.id), keep as typeof p.map) };
  return (d) => (d.wishes?.some((x) => x.id === w.id) ? dropWish(patchProject(d, p.id, patch), w.id) : d);
}
