/*
 * "Ask your library": picks the passages of all documents and cards that go to Claude for a question, and checks what
 * comes back (components/LibraryAsk.tsx, lib/libraryJobs.ts, the connector's `library_passages`). Pure
 * (tests/libraryAsk.test.ts).
 */
import type { Dataset, LibraryAsk } from '../types';
import { outsideCode, safeMarkdown } from './modelText';
import { cardText, foldText, matchesIn, noteLines, passagesOf, queryWords, type Passage as Line } from './searchInside';

export interface Found {
  n: number;
  title: string;
  itemId?: string;
  cardId?: string;
  page?: number;
  head?: string;
  text: string;
}

/** words that say nothing about the subject, English and German */
const STOP = new Set(
  'a an and are as at be been but by can could did do does for from had has have how i if in into is it its may me my not of on or our should so some tell than that the their them then there these they this those to us was we were what when where which who why will with would you your about explain mean means between der die das den dem des ein eine einer einem einen eines und oder aber ist sind war waren wird werden wie was wer wo wann warum wieso weshalb welche welcher welches ich du er sie es wir ihr mir mich sich nicht kein keine auf aus bei mit nach von vor zu zum zur im in an am als auch nur noch schon so dass wenn weil ueber uber unter durch gegen ohne um fur erklaere erklare bedeutet heisst zwischen'.split(' '),
);

/** what to look for: the question's own words (they count fully) and Claude's */
export function searchTerms(question: string, more: string[] = []): { words: string[]; weight: number }[] {
  const out = new Map<string, { words: string[]; weight: number }>();
  const add = (s: string, weight: number) => {
    const words = queryWords(s.replace(/[^\p{L}\p{N}\s-]/gu, ' ')).filter((w) => w.length > 1 && !STOP.has(w));
    const key = words.join(' ');
    if (key && !out.has(key)) out.set(key, { words, weight });
  };
  for (const w of foldText(question).split(/[^\p{L}\p{N}-]+/u)) add(w, 1);
  for (const w of more.slice(0, 30)) add(String(w).slice(0, 60), 0.8);
  return [...out.values()].slice(0, 40);
}

interface Unit {
  doc: string;
  title: string;
  itemId?: string;
  cardId?: string;
  page?: number;
  head?: string;
  lines: Line[];
}

const UNIT = 700;
const asLine = (text: string): Line => ({ text, fold: foldText(text) });

/** every paragraph, slide and card of the library */
function units(d: Dataset, pdf: ReadonlyMap<string, string[]>): Unit[] {
  const out: Unit[] = [];
  for (const i of d.items) {
    // a summary or exercises only repeat what the documents say: cite those
    if (i.draft || i.made) continue;
    const base = { doc: i.id, itemId: i.id, title: i.title };
    if (i.kind === 'note' && i.content) {
      let unit: Unit | undefined;
      let size = 0;
      let anchor: string | undefined;
      for (const l of noteLines(i.content)) {
        if (!unit || l.anchor !== anchor || size + l.text.length > UNIT) {
          out.push((unit = { ...base, head: l.head, lines: [] }));
          anchor = l.anchor;
          size = 0;
        }
        unit.lines.push(asLine(l.text));
        size += l.text.length;
      }
    }
    if (i.kind === 'pdf') (pdf.get(i.fileId ?? '') ?? []).forEach((t, p) => t.trim() && out.push({ ...base, page: p + 1, lines: t.split('\n').map((x) => x.trim()).filter(Boolean).map(asLine) }));
    // typed text of notebooks, notes on PDF cards, comments
    const rest = new Map<number, Line[]>();
    for (const p of passagesOf(i)) if (i.kind !== 'note' || p.comment) rest.set(p.page ?? 0, [...(rest.get(p.page ?? 0) ?? []), p]);
    for (const [page, lines] of rest) out.push({ ...base, page: page || undefined, lines });
  }
  const deck = new Map(d.decks.map((k) => [k.id, k]));
  for (const c of d.cards) out.push({ doc: `deck:${c.deckId}`, cardId: c.id, title: deck.get(c.deckId)?.title ?? 'Set', lines: [cardText(c)] });
  return out;
}

/** matches of a term; a very short one only as a word of its own */
function hits(p: Line, words: string[]) {
  const all = matchesIn(p, words);
  if (words.length > 1 || words[0].length > 3) return all;
  return all.filter((m) => m.rank === 3 && !/[\p{L}\p{N}]/u.test(p.fold[m.at + m.len] ?? ''));
}

export interface PickOptions {
  pdf?: ReadonlyMap<string, string[]>;
  limit?: number;
  /** signs sent altogether */
  budget?: number;
}

/**
 * The best passages for these terms: rare words weigh more, several different ones more than one repeated, and each
 * further passage of the same document counts less, so other documents get their say.
 */
export function pickPassages(d: Dataset, terms: { words: string[]; weight: number }[], o: PickOptions = {}): Found[] {
  if (!terms.length) return [];
  const all = units(d, o.pdf ?? new Map());
  const tf = all.map((u) => {
    const whole = asLine(u.lines.map((l) => l.text).join(' '));
    return terms.map((t) => hits(whole, t.words).length);
  });
  const rare = terms.map((_, k) => Math.log(1 + all.length / Math.max(1, tf.filter((x) => x[k]).length)));
  const scored = all
    .map((u, i) => {
      let score = 0;
      let distinct = 0;
      terms.forEach((t, k) => {
        if (!tf[i][k]) return;
        distinct++;
        score += t.weight * rare[k] * (1 + 0.15 * Math.min(4, tf[i][k] - 1));
      });
      return { u, score: score * (1 + 0.25 * Math.max(0, distinct - 1)) };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score);
  const out: Found[] = [];
  const used = new Map<string, number>();
  const best = scored[0]?.score ?? 0;
  let room = o.budget ?? 30_000;
  const left = scored.filter((x) => x.score >= best * 0.12).slice(0, 400);
  while (left.length && out.length < (o.limit ?? 24) && room > 200) {
    let at = 0;
    let top = -1;
    left.forEach((x, k) => {
      const s = x.score / (1 + 0.5 * (used.get(x.u.doc) ?? 0));
      if (s > top) (top = s), (at = k);
    });
    const [{ u }] = left.splice(at, 1);
    if ((used.get(u.doc) ?? 0) >= 8) continue;
    used.set(u.doc, (used.get(u.doc) ?? 0) + 1);
    const text = around(u, terms, rare).slice(0, room);
    room -= text.length;
    out.push({ n: out.length + 1, title: u.title, itemId: u.itemId, cardId: u.cardId, page: u.page, head: u.head, text });
  }
  return out;
}

const MAX = 1_400;
/** a long slide or paragraph: around the line that says the most (rare words count), not just the first common one */
function around(u: Unit, terms: { words: string[] }[], rare: number[]): string {
  const lines = u.lines.map((l) => l.text);
  if (lines.join('\n').length <= MAX) return lines.join('\n');
  const worth = u.lines.map((l) => terms.reduce((n, t, k) => n + (hits(l, t.words).length ? rare[k] : 0), 0));
  const at = worth.indexOf(Math.max(...worth));
  let a = at;
  let size = 0;
  while (a > 0 && size + lines[a - 1].length < MAX / 3) size += lines[--a].length;
  // one very long line: from a little before its rarest word
  const inLine = terms.map((t, k) => ({ at: hits(u.lines[at], t.words)[0]?.at, rare: rare[k] })).filter((x) => x.at !== undefined);
  const skip = size + Math.max(0, (inLine.sort((x, y) => y.rare - x.rare)[0]?.at ?? 0) - MAX / 3);
  return lines.slice(a).join('\n').slice(size + MAX / 3 < skip ? skip : 0).slice(0, MAX);
}

/** what Claude reads */
export const passagesText = (list: Found[]) =>
  list
    .map((p) => `<passage n="${p.n}" from="${p.title.replace(/["<>]/g, "'")}"${p.cardId ? ' kind="flashcard"' : p.page ? ` page="${p.page}"` : ''}>\n${p.text.replace(/<\/?passage/gi, '')}\n</passage>`)
    .join('\n\n');

/** the sentence of a passage that has most of what was looked for */
export function sentenceOf(text: string, terms: { words: string[]; weight: number }[]): string {
  const parts = text.split(/(?<=[.!?])\s+|\n+| · /).map((s) => s.trim()).filter(Boolean);
  let best = parts[0] ?? '';
  let score = 0;
  for (const s of parts) {
    const line = asLine(s);
    const n = terms.reduce((sum, t) => sum + (hits(line, t.words).length ? t.weight : 0), 0);
    if (n > score) (best = s), (score = n);
  }
  return best.length > 220 ? best.slice(0, 220).replace(/\s+\S*$/, '') : best;
}

const CITE = /[ \t]*(?:\[|【)\s*(?:(?:src|passage)\s*)?(\d+(?:\s*[,;]\s*(?:(?:src|passage)\s*)?\d+)*)\s*(?:\]|】)/gi;

/** Claude's answer made safe; only passages that exist and are cited stay, numbered [1], [2] … in the order they appear */
export function readAnswer(raw: string, found: Found[], terms: { words: string[]; weight: number }[] = []): Pick<LibraryAsk, 'a' | 'sources'> {
  const order: Found[] = [];
  const held = outsideCode(raw.replace(/\u0001/g, ''), (t) =>
    t.replace(CITE, (all: string, list: string) => {
      const marks = (list.match(/\d+/g) ?? []).flatMap((s) => {
        const p = found[Number(s) - 1];
        if (!p) return [];
        if (!order.includes(p)) order.push(p);
        return [order.indexOf(p) + 1];
      });
      return marks.length ? `${/^[ \t]/.test(all) ? ' ' : ''}\u0001${[...new Set(marks)].join(',')}\u0001` : '';
    }),
  );
  const a = safeMarkdown(held.trim()).replace(/\u0001([\d,]+)\u0001/g, (_, l: string) => l.split(',').map((n) => `\\[${n}\\]`).join(''));
  const sources = order.map((p, i) => ({
    n: i + 1,
    title: p.title,
    ...(p.itemId ? { itemId: p.itemId } : {}),
    ...(p.cardId ? { cardId: p.cardId } : {}),
    ...(p.page ? { page: p.page } : {}),
    quote: sentenceOf(p.text, terms),
  }));
  return { a, sources };
}

/** where a source's sentence is in a note: the section to scroll to */
export function anchorOf(md: string, quote: string): string | undefined {
  const want = quote.slice(0, 40);
  return noteLines(md).find((l) => l.text.includes(want) || (l.text.length > 8 && quote.startsWith(l.text)))?.anchor;
}
