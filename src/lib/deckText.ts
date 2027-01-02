/* A whole card set as text: Card Markdown or CSV (Flashcards → Export, a project's zip file). Pure. */
import type { CardSource, Dataset, Deck } from '../types';
import { toCardMarkdown } from './cardFormat';
import { hideLines } from './hideParts';
import { CSV_COLUMNS, CSV_HIDE, toCsv } from './importers';
import { pathLabel } from './supersets';

const titleOfFn = (d: Dataset) => (id: string) => d.items.find((i) => i.id === id)?.title;

export function deckMarkdown(d: Dataset, deck: Deck, opts: { asks?: boolean } = {}) {
  const cards = d.cards.filter((c) => c.deckId === deck.id);
  const source = deck.sourceItemId ? d.items.find((i) => i.id === deck.sourceItemId)?.title : undefined;
  return toCardMarkdown(
    { deck: deck.title, description: deck.description, folder: d.folders.find((f) => f.id === deck.folderId)?.name, superset: pathLabel(d, deck.groupId).replace(/ › /g, ' / ') || undefined, source },
    cards,
    titleOfFn(d),
    opts,
  );
}

export function deckCsv(d: Dataset, deck: Deck) {
  const cards = d.cards.filter((c) => c.deckId === deck.id);
  const titleOf = titleOfFn(d);
  const ref = (s?: CardSource) => {
    if (!s) return '';
    const t = (s.itemId && titleOf(s.itemId)) || s.title || '';
    return s.page ? `[[${t}#p${s.page}]]` : s.label || s.anchor ? `[[${t}#${s.label ?? s.anchor}]]` : t ? `[[${t}]]` : '';
  };
  const pictures = cards.some((c) => c.hide);
  const rows = cards.map((c) => [
    c.type,
    c.front,
    c.type === 'tf' ? String(!!c.truth) : c.back ?? '',
    (c.options ?? []).map((o) => (o.correct ? '*' : '') + o.text).join('|'),
    c.explanation ?? '',
    ref(c.source),
    c.hint ?? '',
    (c.tags ?? []).join(' '),
    ...(pictures ? [c.hide ? hideLines(c.hide).join('\n') : ''] : []),
  ]);
  return toCsv([[...CSV_COLUMNS, ...(pictures ? [CSV_HIDE] : [])], ...rows]);
}

export const fileName = (t: string) => t.replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '-') || 'cards';
