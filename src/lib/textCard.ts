/*
 * A flashcard from selected words: the sentence around them, gaps, the text of a PDF without its line breaks, finding
 * the words again, which set the card goes into, adding and taking it back. Pure (tests/textCard.test.ts); reading the
 * selection from the page is lib/textCardDom.ts.
 */
import type { Card, CardSource, Dataset, Deck, Item } from '../types';
import { newSrs } from './importers';
import { DECK_COLORS } from './palette';

/* ------------------------------------------------------------------ sentences */

/** formulas and code blanked out (same length), so their dots don't end a sentence */
const masked = (s: string) => s.replace(/(\$\$?)(?:\\.|[^$\\])+\1|`[^`]*`/g, (m) => 'X'.repeat(m.length));
const ABBR = /(?:^|[\s("„'])(?:e\.g|i\.e|z\.\s?B|d\.\s?h|u\.\s?a|bzw|cf|vs|vgl|Nr|Fig|Abb|Eq|Gl|Mr|Mrs|Dr|Prof|resp|approx|incl|\p{Lu})$/u;

/** where each sentence of a paragraph starts and ends */
export function sentences(text: string): [number, number][] {
  const m = masked(text);
  const ends: number[] = [];
  const re = /[.!?…]+[)\]"”’*_=]*(?=\s|$)|\n/g;
  for (let x = re.exec(m); x; x = re.exec(m)) {
    const end = x.index + x[0].length;
    // "e.g. Gauss" goes on, and so does anything followed by a small letter or a number ("p. 12")
    if (x[0][0] === '.' && (ABBR.test(m.slice(0, x.index)) || /^\s+[a-zäöüß0-9]/.test(m.slice(end)))) continue;
    ends.push(end);
  }
  ends.push(text.length);
  const out: [number, number][] = [];
  let from = 0;
  for (const end of ends) {
    const raw = text.slice(from, end);
    const s = from + raw.length - raw.trimStart().length;
    const e = from + raw.trimEnd().length;
    if (e > s) out.push([s, e]);
    from = end;
  }
  return out;
}

/** the whole sentences that hold the characters [a, b) */
export function sentenceAround(text: string, a: number, b: number): [number, number] {
  const all = sentences(text);
  const first = all.find(([, e]) => e > a) ?? all[all.length - 1];
  const last = [...all].reverse().find(([s]) => s < b) ?? first;
  return first ? [first[0], Math.max(first[1], last[1])] : [a, b];
}

/* ------------------------------------------------------------------ gaps */

/** blanks and the punctuation around a selection don't belong in a gap */
function tighten(text: string, a: number, b: number): [number, number] {
  while (a < b && /[\s.,;:!?]/.test(text[a])) a++;
  while (b > a && /[\s.,;:!?]/.test(text[b - 1])) b--;
  return [a, b];
}

/** a typed answer has no Markdown marks; "/" means "or" in a gap, so a real one is written "\/" */
const answerText = (s: string) =>
  s
    .split(/(\$[^$]*\$)/)
    .map((p, i) => (i % 2 ? p : p.replace(/<\/?u>|\*+|~~|==(?:\{\w+\})?|`/g, '').replace(/\\([!-/:-@[-`{-~])/g, '$1')))
    .join('')
    .replace(/\//g, '\\/');

/** false for words a gap can't hold: braces (LaTeX such as \frac{a}{b}) and "|" (the hint) */
export const canGap = (words: string) => !/[{}|]/.test(words);

const GAP = /\{\{[^}]+\}\}/g;

/** makes [a, b) a gap; a gap that is already there is taken off again. null = nothing to do */
export function makeGap(text: string, a: number, b: number): string | null {
  for (let m = (GAP.lastIndex = 0, GAP.exec(text)); m; m = GAP.exec(text)) {
    const end = m.index + m[0].length;
    if (a < end && b > m.index) return text.slice(0, m.index) + m[0].slice(2, -2).split('|')[0].replace(/\\\//g, '/') + text.slice(end);
  }
  [a, b] = tighten(text, a, b);
  const words = text.slice(a, b);
  if (!words || !canGap(words)) return null;
  return `${text.slice(0, a)}{{${answerText(words)}}}${text.slice(b)}`;
}

/** the sentence(s) with the selected words as a gap; `whole` = all of it was selected, so the person picks the words */
export function gapDraft(text: string, a: number, b: number): { front: string; whole: boolean } {
  const [s, e] = sentenceAround(text, a, b);
  const word = /[\p{L}\p{N}$]/u;
  const whole = !word.test(text.slice(s, Math.max(s, a))) && !word.test(text.slice(Math.min(e, b), e));
  const front = text.slice(s, e);
  return { front: (!whole && makeGap(front, Math.max(0, a - s), Math.min(e, b) - s)) || front, whole };
}

/* ------------------------------------------------------------------ PDF text */

/**
 * The text of a PDF page as running text: words hyphenated at a line end are one again, lines are joined. A short line
 * before a capital stays a break (a heading, the end of a paragraph). `marks` are positions, carried along.
 */
export function pdfJoin(raw: string, marks: number[] = []): { text: string; marks: number[] } {
  const lines = raw.replace(/\u00ad/g, '\u0001').split('\n');
  const max = Math.max(...lines.map((l) => l.trim().length));
  const map: number[] = [];
  let out = '';
  lines.forEach((line, n) => {
    const next = lines[n + 1]?.trimStart() ?? '';
    const t = line.trimEnd();
    const soft = t.endsWith('\u0001');
    const hyphen = !soft && /\p{L}[-‐]$/u.test(t) && !!next;
    // "Ein- und Ausgang" keeps its hyphen and the blank
    const cut = soft || (hyphen && /^\p{Ll}/u.test(next) && !/^(?:und|and|or|oder|sowie)\b/.test(next));
    for (let i = 0; i < line.length; i++) {
      map.push(out.length);
      if (line[i] === '\u0001' || (cut && i >= t.length - 1) || (hyphen && /\p{L}/u.test(next[0]) && i >= t.length && !/^(?:und|and|or|oder|sowie)\b/.test(next))) continue;
      out += line[i];
    }
    if (n === lines.length - 1) return;
    map.push(out.length);
    if (cut || (hyphen && !/^(?:und|and|or|oder|sowie)\b/.test(next))) return;
    const brk = t.trim().length < max * 0.6 && /^[\p{Lu}\p{N}•▪–-]/u.test(next);
    if (!/\s$/.test(out) || brk) out += brk ? '\n' : ' ';
  });
  map.push(out.length);
  return { text: out, marks: marks.map((m) => map[Math.max(0, Math.min(map.length - 1, m))]) };
}

/* ------------------------------------------------------------------ finding the words again */

/** blanks and hyphens don't count: a line break or a hyphenation must not lose the place */
const loose = (s: string) => {
  let text = '';
  const at: number[] = [];
  for (let i = 0; i < s.length; i++) if (!/[\s\u00ad\-‐‑]/.test(s[i])) (text += s[i]), at.push(i);
  return { text, at };
};

/** [start, end) of the quote in a text, preferably after `from` (its section); null when the words are gone */
export function locate(text: string, quote: string, from = 0): [number, number] | null {
  const hay = loose(text);
  const q = loose(quote).text;
  if (!q) return null;
  const after = hay.at.findIndex((p) => p >= from);
  let i = hay.text.indexOf(q, Math.max(0, after));
  if (i < 0) i = hay.text.indexOf(q);
  return i < 0 ? null : [hay.at[i], hay.at[i + q.length - 1] + 1];
}

/* ------------------------------------------------------------------ the set */

/** the set a new card from this document goes into; null = a new set of its own */
export function pickDeck(d: Pick<Dataset, 'decks' | 'cards'>, itemId: string, last?: string): string | null {
  if (last && d.decks.some((x) => x.id === last)) return last;
  const own = d.decks.filter((x) => x.sourceItemId === itemId).sort((a, b) => b.updatedAt - a.updatedAt)[0];
  if (own) return own.id;
  const n = new Map<string, number>();
  for (const c of d.cards) if (c.source?.itemId === itemId) n.set(c.deckId, (n.get(c.deckId) ?? 0) + 1);
  return [...n].sort((a, b) => b[1] - a[1]).find(([id]) => d.decks.some((x) => x.id === id))?.[0] ?? null;
}

/** the set made for a document: filed in its Library folder, pointing back at it */
export function deckFor(d: Pick<Dataset, 'decks'>, item: Item, id: string, now = Date.now()): Deck {
  return { id, title: item.title, folderId: item.space === 'pages' ? null : item.folderId, sourceItemId: item.id, color: DECK_COLORS[d.decks.length % DECK_COLORS.length], createdAt: now, updatedAt: now };
}

export interface NewTextCard {
  id: string;
  /** an existing set, or the one to create */
  deck: string | Deck;
  type: 'basic' | 'gap';
  front: string;
  back?: string;
  source: CardSource;
}

export function addTextCard(d: Dataset, c: NewTextCard, now = Date.now()): Dataset {
  const fresh = typeof c.deck === 'string' ? null : c.deck;
  const deckId = typeof c.deck === 'string' ? c.deck : c.deck.id;
  const card: Card = { id: c.id, deckId, type: c.type, front: c.front.trim(), ...(c.type === 'basic' ? { back: (c.back ?? '').trim() } : {}), source: c.source, srs: newSrs(), createdAt: now };
  return { ...d, decks: fresh ? [...d.decks, fresh] : d.decks.map((x) => (x.id === deckId ? { ...x, updatedAt: now } : x)), cards: [...d.cards, card] };
}

/** Undo: the card goes, and the set made for it if nothing else went into it meanwhile */
export function undoTextCard(d: Dataset, cardId: string, newDeckId?: string): Dataset {
  const cards = d.cards.filter((c) => c.id !== cardId);
  return { ...d, cards, decks: newDeckId && !cards.some((c) => c.deckId === newDeckId) ? d.decks.filter((x) => x.id !== newDeckId) : d.decks };
}
