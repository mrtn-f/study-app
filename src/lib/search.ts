/*
 * The one search behind the ⌘K spotlight: pages (titles + their headings), files, flashcard sets, actions
 * (lib/commands.ts) and what is written inside documents, cards and comments (lib/searchInside.ts). Pure; ranking: title start > word start > anywhere >
 * letters in order.
 */
import type { Dataset } from '../types';
import { headingsOf } from './ids';
import { searchInside, type InsideHit } from './searchInside';

export type Filter = 'all' | 'pages' | 'files' | 'sets' | 'actions';
export const FILTERS: { id: Filter; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'pages', label: 'Notes' },
  { id: 'files', label: 'Files' },
  { id: 'sets', label: 'Sets' },
  { id: 'actions', label: 'Actions' },
];

export interface Hit {
  key: string;
  group: Exclude<Filter, 'all'> | 'inside' | 'cards';
  title: string;
  sub?: string;
  icon: string;
  score: number;
  /** what to open */
  itemId?: string;
  anchor?: string;
  deckId?: string;
  actionId?: string;
  /** a place inside a document, a comment or a card */
  inside?: InsideHit;
}

export function score(text: string, q: string, fuzzy = true): number {
  const t = text.toLowerCase();
  if (!q) return 1;
  if (t.startsWith(q)) return 100 - Math.min(40, t.length - q.length) / 4;
  const words = t.split(/[\s\-–_/.,()]+/);
  if (words.some((w) => w.startsWith(q))) return 70;
  if (t.includes(q)) return 50;
  if (!fuzzy || q.length < 3) return 0;
  // letters in order, but close together ("lin alg" → Linear Algebra, not every title with those letters somewhere)
  let i = 0;
  let first = -1;
  for (let k = 0; k < t.length && i < q.length; k++) {
    if (t[k] === q[i] || (q[i] === ' ' && /\s/.test(t[k]))) {
      if (first < 0) first = k;
      i++;
    }
    if (i === q.length && k - first < q.length * 3) return 20;
  }
  return 0;
}

/** "> new" = actions, otherwise the given filter */
export function parseQuery(raw: string, filter: Filter): { q: string; filter: Filter } {
  const m = /^\s*>\s*/.exec(raw);
  if (m) return { q: raw.slice(m[0].length).trim().toLowerCase(), filter: 'actions' };
  return { q: raw.trim().toLowerCase(), filter };
}

export function searchAll(
  data: Dataset,
  actions: { id: string; title: string; hint?: string; icon: string; keywords?: string }[],
  rawQ: string,
  rawFilter: Filter,
  limit = 12,
): Hit[] {
  const { q, filter } = parseQuery(rawQ, rawFilter);
  const want = (g: Exclude<Filter, 'all'>) => filter === 'all' || filter === g;
  const folder = (id: string | null) => (id ? data.folders.find((f) => f.id === id)?.name : undefined);
  const hits: Hit[] = [];
  for (const i of data.items) {
    // Pages = the Pages section; Files = everything in the Library (its notes too)
    const group = i.space === 'pages' ? 'pages' : 'files';
    if (!want(group)) continue;
    const s = score(i.title, q);
    if (s) hits.push({ key: i.id, group, title: i.title, sub: i.space === 'pages' ? `Notes${folder(i.folderId) ? ` · ${folder(i.folderId)}` : ''}` : (folder(i.folderId) ?? 'Library'), icon: i.kind === 'note' ? 'page' : i.kind, score: s + (i.lastOpenedAt ? 2 : 0), itemId: i.id });
    if (q.length > 1 && i.kind === 'note' && i.content) {
      for (const h of headingsOf(i.content)) {
        if (h.level === 1) continue;
        const hs = score(h.text, q);
        if (hs >= 50) hits.push({ key: `${i.id}#${h.slug}`, group, title: h.text, sub: `in ${i.title}`, icon: 'page', score: hs - 15, itemId: i.id, anchor: h.slug });
      }
    }
  }
  if (want('sets'))
    for (const d of data.decks) {
      const s = score(d.title, q);
      if (s) hits.push({ key: d.id, group: 'sets', title: d.title, sub: `${data.cards.filter((c) => c.deckId === d.id).length} cards${d.inactive ? ' · inactive' : ''}`, icon: 'cards', score: s, deckId: d.id });
    }
  if (want('sets'))
    for (const g of data.deckGroups ?? []) {
      const s = score(g.title, q);
      if (s) hits.push({ key: `g:${g.id}`, group: 'sets', title: g.title, sub: 'Superset · study every set in it', icon: 'folder', score: s, deckId: `g:${g.id}` });
    }
  if (want('sets'))
    for (const z of data.quizSets ?? []) {
      const s = score(z.title, q);
      if (s) hits.push({ key: `qz:${z.id}`, group: 'sets', title: z.title, sub: `Quiz · ${z.questions.length} questions`, icon: 'quiz', score: s, deckId: `qz:${z.id}` });
    }
  if (want('actions'))
    for (const a of actions) {
      const s = Math.max(score(a.title, q), score(a.keywords ?? '', q, false) * 0.8);
      if (s) hits.push({ key: `a:${a.id}`, group: 'actions', title: a.title, sub: a.hint, icon: a.icon, score: s - (q ? 0 : 0.5), actionId: a.id });
    }
  // empty query: most recently opened first, then actions
  if (!q) {
    const opened = (h: Hit) => (h.itemId ? data.items.find((i) => i.id === h.itemId)?.lastOpenedAt ?? 0 : 0);
    hits.sort((a, b) => opened(b) - opened(a) || (a.group === 'actions' ? 1 : 0) - (b.group === 'actions' ? 1 : 0));
  } else hits.sort((a, b) => b.score - a.score);
  return hits.slice(0, limit);
}

/** ⌘K: titles that fit well first, then the places inside documents and cards, then titles that fit loosely */
export function searchEverything(
  data: Dataset,
  actions: Parameters<typeof searchAll>[1],
  rawQ: string,
  rawFilter: Filter,
  pdf?: ReadonlyMap<string, string[]>,
): { hits: Hit[]; places: number; cards: number } {
  const { q, filter } = parseQuery(rawQ, rawFilter);
  const titles = searchAll(data, actions, rawQ, rawFilter, 14);
  if (!q || filter === 'actions') return { hits: titles, places: 0, cards: 0 };
  const one = filter !== 'all';
  const r = searchInside(data, rawQ, {
    pdf,
    items: (i) => !i.draft && (filter === 'all' || filter === (i.space === 'pages' ? 'pages' : 'files')),
    cards: filter === 'all' || filter === 'sets',
    perItem: one ? 3 : 2,
  });
  const inside: Hit[] = r.docs.slice(0, one ? 20 : 8).map((h, n) => ({ key: `in:${n}:${h.itemId}`, group: 'inside', title: h.title, icon: h.comment ? 'comment' : iconOf(data, h.itemId), score: h.rank, itemId: h.itemId, inside: h }));
  const cards: Hit[] = r.cards.slice(0, one ? 20 : 5).map((h) => ({ key: `card:${h.cardId}`, group: 'cards', title: h.title, icon: 'cards', score: h.rank, inside: h }));
  if (!inside.length && !cards.length) return { hits: titles, places: 0, cards: 0 };
  const good = titles.filter((h) => h.score >= 50).slice(0, 6);
  return { hits: [...good, ...inside, ...cards, ...titles.filter((h) => h.score < 50 || !good.includes(h)).slice(0, 4)], places: r.places, cards: r.cardPlaces };
}
const iconOf = (d: Dataset, id?: string) => {
  const k = d.items.find((i) => i.id === id)?.kind;
  return !k || k === 'note' ? 'page' : k;
};
