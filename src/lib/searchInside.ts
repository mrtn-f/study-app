/*
 * Search inside documents, cards and comments (⌘K, the connector's `library_search`). Pure.
 *
 * Every document is a list of passages (a line of a note, a page of a PDF, a typed text in a notebook, a comment …)
 * in plain words: no Markdown marks, formulas as text (lib/texText.ts). They are kept per item object, so only a
 * document that changed is read again. A passage matches when it has the whole query, or all of its words close
 * together; capitals and accents don't count. The text of PDFs comes from lib/pdfText.ts.
 */
import { hiddenTitle } from './hideParts';
import type { Card, Dataset, Item } from '../types';
import { headingsOf } from './ids';
import { embedsAsLinks } from './embed';
import { stripDiagrams } from './mermaidMd';
import { stripLineGens } from './lineGen';
import { mathToText } from './texText';

export interface Passage {
  text: string;
  /** `text` for comparing: same length, small letters without accents */
  fold: string;
  /** PDFs and notebooks: 1-based page */
  page?: number;
  /** notes: the section it is in */
  anchor?: string;
  head?: string;
  /** a comment: its id */
  comment?: string;
}

export interface InsideHit {
  itemId?: string;
  cardId?: string;
  deckId?: string;
  title: string;
  /** the words found with the sentence around them */
  before: string;
  match: string;
  after: string;
  /** how good the match is: 3 the words start a word, 2 inside a word, 1 only the single words */
  rank: number;
  page?: number;
  anchor?: string;
  head?: string;
  comment?: string;
  /** which match on the page it is (0-based), counted like ⌘F */
  k?: number;
  /** what ⌘F looks for to show it: the words as they are written there */
  find?: string;
  /** more places in the same document */
  more: number;
}

const ESC = /\\([!-/:-@[-`{-~])/g;
/** capitals and accents away, white space to blanks — every sign stays one sign, so positions hold */
export function foldText(s: string): string {
  return s.replace(/\s/g, ' ').replace(/[A-Z]|[^\x00-\x7f]/g, (c) => {
    const f = c.normalize('NFD')[0].toLowerCase();
    return f.length === c.length ? f : c;
  });
}
const passage = (text: string, more: Omit<Passage, 'text' | 'fold'> = {}): Passage => ({ text, fold: foldText(text), ...more });

/** one line of Markdown in plain words */
const plainLine = (l: string) =>
  l
    .replace(ESC, (_, c: string) => `\ue000${c.charCodeAt(0)}\ue001`)
    .replace(/!\[([^\]|]*)[^\]]*\]\([^)]*\)/g, ' $1 ')
    .replace(/\[\[([^\]|]*)(?:\|([^\]]*))?\]\]/g, (_, t: string, own?: string) => own ?? t)
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/<[^>]{1,200}>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/^\s*(?:#{1,6}\s+|>\s*|[-*+]\s+(?:\[[ xX]\]\s+)?|\d+[.)]\s+)*/, '')
    .replace(/^\s*\|?(?:\s*:?-{3,}:?\s*\|)+.*$/, '')
    .replace(/==(?:\{\w+\})?/g, '')
    .replace(/\{\{([^}]*)\}\}/g, '$1')
    .replace(/(?<=\s)\||\|(?=\s|$)/g, ' ')
    .replace(/[*`]|(?<![\p{L}\p{N}])_|_(?![\p{L}\p{N}])/gu, '')
    .replace(/\ue000(\d+)\ue001/g, (_, n: string) => String.fromCharCode(Number(n)))
    .replace(/\s+/g, ' ')
    .trim();

/** the lines of a note in plain words, each with the section it is in */
export function noteLines(md: string): { text: string; anchor?: string; head?: string }[] {
  const heads = headingsOf(md);
  const out: { text: string; anchor?: string; head?: string }[] = [];
  let n = -1;
  let fence = false;
  for (const line of mathToText(embedsAsLinks(stripDiagrams(stripLineGens(md)))).split('\n')) {
    if (/^\s*```/.test(line)) {
      fence = !fence;
      continue;
    }
    if (!fence && /^#{1,6}\s+\S/.test(line)) n++;
    const text = fence ? line.trim() : plainLine(line);
    const h = heads[n];
    if (text) out.push({ text, anchor: h?.slug, head: h && h.level > 1 ? plainLine(mathToText(h.text)) : undefined });
  }
  return out;
}

const known = new WeakMap<Item, Passage[]>();
/** everything to search in a document, except a PDF's own text */
export function passagesOf(i: Item): Passage[] {
  const was = known.get(i);
  if (was) return was;
  const out: Passage[] = [];
  if (i.kind === 'note' && i.content) for (const l of noteLines(i.content)) out.push(passage(l.text, { anchor: l.anchor, head: l.head }));
  i.sheets?.forEach((s, n) => s.texts?.forEach((t) => out.push(passage(t.text, { page: n + 1 }))));
  // the workspace beside a PDF: your own words on its cards (the excerpts are the PDF's text already)
  for (const e of i.excerpts ?? []) {
    if (e.doc) continue;
    const own = [e.kind === 'excerpt' ? '' : e.text, e.note].filter(Boolean).join(' · ');
    if (own) out.push(passage(own, { page: e.page }));
  }
  for (const c of i.comments ?? []) if (c.text) out.push(passage(plainLine(mathToText(c.text).replace(/\n+/g, ' ')), { comment: c.id, page: c.page }));
  known.set(i, out);
  return out;
}

const pages = new WeakMap<string[], Passage[]>();
const pagesOf = (texts: string[]) => {
  let p = pages.get(texts);
  if (!p) pages.set(texts, (p = texts.map((t, n) => passage(t, { page: n + 1 }))));
  return p;
};

const cardPassages = new WeakMap<Card, Passage>();
export const cardText = (c: Card) => {
  let p = cardPassages.get(c);
  if (!p) {
    const parts = [c.hide ? hiddenTitle(c) : c.front, c.back, ...(c.options ?? []).map((o) => o.text), c.explanation, c.hint];
    p = passage(parts.filter(Boolean).map((t) => noteLines(t!.replace(/\[sound:[^\]]*\]/g, '')).map((l) => l.text).join(' ')).filter(Boolean).join(' · '));
    cardPassages.set(c, p);
  }
  return p;
};

const LETTER = /[\p{L}\p{N}]/u;
/** how far apart the words of a query may be */
const NEAR = 160;

/** where a passage matches: position, length and rank */
export function matchesIn(p: Passage, words: string[]): { at: number; len: number; rank: number }[] {
  const phrase = words.join(' ');
  const out: { at: number; len: number; rank: number }[] = [];
  const starts = (i: number) => i === 0 || !LETTER.test(p.fold[i - 1]);
  for (let i = p.fold.indexOf(phrase); i >= 0; i = p.fold.indexOf(phrase, i + phrase.length)) out.push({ at: i, len: phrase.length, rank: starts(i) ? 3 : 2 });
  if (out.length || words.length < 2) return out;
  const key = [...words].sort((a, b) => b.length - a.length)[0];
  for (let i = p.fold.indexOf(key); i >= 0; i = p.fold.indexOf(key, i + key.length)) {
    const around = p.fold.slice(Math.max(0, i - NEAR), i + key.length + NEAR);
    if (words.every((w) => around.includes(w))) return [{ at: i, len: key.length, rank: 1 }];
  }
  return out;
}

const cut = (s: string) => s.replace(/\s+/g, ' ');
/** the sentence around a match: from its start when that is near, never more than a couple of lines */
function around(p: Passage, at: number, len: number): Pick<InsideHit, 'before' | 'match' | 'after'> {
  const BACK = 60;
  const AHEAD = 110;
  let a = Math.max(0, at - BACK);
  const stop = Math.max(p.text.lastIndexOf('. ', at - 1), p.text.lastIndexOf('? ', at - 1), p.text.lastIndexOf('! ', at - 1)) + 2;
  if (stop > 1 && stop >= a) a = stop;
  else if (a > 0) a = Math.max(a, p.fold.indexOf(' ', a) + 1 <= at ? p.fold.indexOf(' ', a) + 1 : a);
  let b = Math.min(p.text.length, at + len + AHEAD);
  if (b < p.text.length) b = Math.max(at + len, p.fold.lastIndexOf(' ', b));
  return {
    before: (a > 0 && a !== stop ? '…' : '') + cut(p.text.slice(a, at)).trimStart(),
    match: cut(p.text.slice(at, at + len)),
    after: cut(p.text.slice(at + len, b)).trimEnd() + (b < p.text.length ? '…' : ''),
  };
}

/** a match over a line end can't be found as one: its longest word */
const findable = (s: string) => (s.includes('\n') ? s.split(/\s+/).sort((a, b) => b.length - a.length)[0] : s);

export const queryWords = (q: string) => foldText(q).split(' ').filter(Boolean);
/** too short to look inside everything: one letter (a single Chinese or Japanese character is fine) */
export const worthSearching = (words: string[]) => words.join('').length > 1 || /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/.test(words[0] ?? '');

export interface InsideOptions {
  /** the text of the PDFs, page by page, by file id */
  pdf?: ReadonlyMap<string, string[]>;
  items?: (i: Item) => boolean;
  cards?: boolean;
  /** at most this many places of one document */
  perItem?: number;
}

/** every document, comment and card with the words, best first; `places` = how many matches there are altogether */
export function searchInside(d: Dataset, q: string, o: InsideOptions = {}): { docs: InsideHit[]; cards: InsideHit[]; places: number; cardPlaces: number } {
  const words = queryWords(q);
  if (!words.length || !worthSearching(words)) return { docs: [], cards: [], places: 0, cardPlaces: 0 };
  const docs: (InsideHit & { at: number })[] = [];
  let places = 0;
  for (const i of d.items) {
    if (o.items && !o.items(i)) continue;
    const found: (InsideHit & { at: number })[] = [];
    let n = 0;
    const texts = i.kind === 'pdf' && i.fileId ? o.pdf?.get(i.fileId) : undefined;
    for (const p of texts ? [...passagesOf(i), ...pagesOf(texts)] : passagesOf(i)) {
      const ms = matchesIn(p, words);
      if (!ms.length) continue;
      n += ms.length;
      let best = 0;
      ms.forEach((m, k) => m.rank > ms[best].rank && (best = k));
      found.push({ itemId: i.id, title: i.title, ...around(p, ms[best].at, ms[best].len), rank: ms[best].rank, page: p.page, anchor: p.anchor, head: p.head, comment: p.comment, k: best, find: findable(p.text.slice(ms[best].at, ms[best].at + ms[best].len)), more: 0, at: i.updatedAt });
    }
    places += n;
    found.sort((a, b) => b.rank - a.rank);
    const top = found.slice(0, o.perItem ?? 2);
    if (top.length) top[top.length - 1].more = n - top.length;
    docs.push(...top);
  }
  docs.sort((a, b) => b.rank - a.rank || b.at - a.at);
  const cards: InsideHit[] = [];
  if (o.cards !== false) {
    const deck = new Map(d.decks.map((k) => [k.id, k]));
    for (const c of d.cards) {
      const p = cardText(c);
      const m = matchesIn(p, words)[0];
      if (m) cards.push({ cardId: c.id, deckId: c.deckId, title: deck.get(c.deckId)?.title ?? 'Set', ...around(p, m.at, m.len), rank: m.rank - (deck.get(c.deckId)?.inactive ? 0.5 : 0), more: 0 });
    }
    cards.sort((a, b) => b.rank - a.rank);
  }
  return { docs, cards, places, cardPlaces: cards.length };
}
