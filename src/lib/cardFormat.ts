/*
 * MyStudy Card Markdown — the text format for flashcard sets (docs/CARD_FORMAT.md is the guide).
 *
 *   ---
 *   deck: Eigenvalues
 *   source: Lecture 4 – Eigenvalues        ← default note for [[#Section]] links
 *   ---
 *   ## Q: What is an eigenvalue?            ← basic card (question on the heading line, more lines before "A:")
 *   A: A scalar λ with ==Av = λv== …        ← answer (everything after "A:")
 *   @source [[#Definition 4.3]]
 *
 *   ## MC: Which are eigenvalues of …?     ← multiple choice
 *   - [ ] 2 and 2
 *   - [x] 1 and 3
 *   ? explanation
 *
 *   ## GAP                                 ← gap text: {{answer}} / {{answer|hint}} / {{a/b}} alternatives
 *   The eigenvalues are the {{roots}} of …
 *
 *   ## TF: Every 2×2 matrix has a real eigenvalue.
 *   = false
 *   @hide file:abc123 0.75 2                    ← a picture card (lib/hideParts.ts): picture, height/width, asked box
 *   @box 60,20,18,6 Outer membrane              ← one line per box, percent of the picture
 *   @ask Why can't a rotation have one?        ← a question asked Claude about the card, saved (optional on export)
 *   @answer A rotation turns every vector …    ← its answer (one @answer line per line)
 *   @followup And a reflection?                ← a follow-up question asked after it, its @answer lines below it
 *
 * Pure TypeScript (no DOM): used by the app, the Claude connector and the tests.
 */
import type { Card, CardOption, CardSource, CardType, GapMode, HiddenParts } from '../types';
import { hiddenTitle, hideLines, parseHideLines } from './hideParts';
import { stripSounds } from './sounds';

export interface ParsedSourceRef {
  /** note title ('' = the set's default source) */
  title: string;
  /** section text after # */
  section?: string;
  page?: number;
  /** @quote: the words the card was made from */
  quote?: string;
}

export interface ParsedCard {
  type: CardType;
  front: string;
  back?: string;
  options?: CardOption[];
  truth?: boolean;
  explanation?: string;
  hint?: string;
  tags?: string[];
  sourceRef?: ParsedSourceRef;
  hide?: HiddenParts;
  /** saved "Ask Claude" questions (@ask / @answer lines) */
  asks?: { q: string; a: string; more?: { q: string; a: string }[] }[];
  /** 1-based line of the card heading */
  line: number;
}

export interface SetMeta {
  deck?: string;
  description?: string;
  folder?: string;
  /** superset path, e.g. "Uni / Semester 3 / Algorithms" (lib/supersets.ts) */
  superset?: string;
  source?: string;
  tags?: string[];
}

export interface ParseResult {
  meta: SetMeta;
  cards: ParsedCard[];
  errors: { line: number; message: string }[];
}

const TYPE_WORDS: Record<string, CardType> = {
  q: 'basic',
  qa: 'basic',
  basic: 'basic',
  card: 'basic',
  mc: 'mc',
  choice: 'mc',
  quiz: 'mc',
  gap: 'gap',
  cloze: 'gap',
  tf: 'tf',
  truefalse: 'tf',
};

function parseList(v: string): string[] {
  const s = v.trim().replace(/^\[|\]$/g, '');
  return s
    .split(',')
    .map((x) => x.trim().replace(/^["']|["']$/g, ''))
    .filter(Boolean);
}

/** "[[Lecture 4#Satz 4.5]]", "[[#Satz 4.5]]", "p. 12", "[[Script.pdf#p12]]" */
export function parseSourceRef(raw: string): ParsedSourceRef | undefined {
  const s = raw.trim();
  if (!s) return undefined;
  const wiki = /\[\[([^\]#|]*)(?:#([^\]|]*))?(?:\|[^\]]*)?\]\]/.exec(s);
  const pageOf = (x?: string) => {
    const m = x ? /^(?:p\.?|page|s\.?|seite)\s*(\d+)$/i.exec(x.trim()) : null;
    return m ? Number(m[1]) : undefined;
  };
  if (wiki) {
    const title = wiki[1].trim();
    const sec = wiki[2]?.trim();
    const page = pageOf(sec);
    return page ? { title, page } : { title, section: sec || undefined };
  }
  const page = pageOf(s);
  if (page) return { title: '', page };
  return { title: '', section: s.replace(/^#/, '') };
}

const FRONT_MATTER = /^---\s*\n([\s\S]*?)\n---\s*(?:\n|$)/;

export function parseCardMarkdown(text: string): ParseResult {
  const errors: ParseResult['errors'] = [];
  const meta: SetMeta = {};
  let src = text.replace(/\r\n?/g, '\n');
  let lineOffset = 0;
  const fm = FRONT_MATTER.exec(src);
  if (fm) {
    for (const l of fm[1].split('\n')) {
      const m = /^\s*([A-Za-z_]+)\s*:\s*(.*)$/.exec(l);
      if (!m) continue;
      const k = m[1].toLowerCase();
      const v = m[2].trim().replace(/^["']|["']$/g, '');
      if (k === 'deck' || k === 'set' || k === 'title') meta.deck = v;
      else if (k === 'description') meta.description = v;
      else if (k === 'folder' || k === 'course') meta.folder = v;
      else if (k === 'superset' || k === 'group') meta.superset = v;
      else if (k === 'source' || k === 'lecture') meta.source = v.replace(/^\[\[|\]\]$/g, '');
      else if (k === 'tags') meta.tags = parseList(v);
    }
    lineOffset = fm[0].split('\n').length - 1;
    src = src.slice(fm[0].length);
  }

  const lines = src.split('\n');
  const blocks: { header: string; body: string[]; line: number }[] = [];
  let cur: { header: string; body: string[]; line: number } | null = null;
  let fence = false;
  lines.forEach((l, i) => {
    if (/^\s*```/.test(l)) fence = !fence;
    const h = !fence && /^##\s+(.*)$/.exec(l);
    if (h) {
      cur = { header: h[1], body: [], line: i + 1 + lineOffset };
      blocks.push(cur);
    } else if (cur) cur.body.push(l);
    else if (l.trim() && !/^#\s/.test(l) && !/^<!--/.test(l.trim()))
      errors.push({ line: i + 1 + lineOffset, message: 'Text outside a card (cards start with "## Q:", "## MC:", "## GAP" or "## TF:")' });
  });

  const cards: ParsedCard[] = [];
  for (const b of blocks) {
    const hm = /^([A-Za-z]+)\s*(?::\s*(.*))?$/.exec(b.header.trim());
    const type = hm ? TYPE_WORDS[hm[1].toLowerCase()] : undefined;
    if (!type) {
      errors.push({ line: b.line, message: `Unknown card type "${b.header.split(':')[0]}" — use Q, MC, GAP or TF` });
      continue;
    }
    const headText = (hm?.[2] ?? '').trim();
    const card: ParsedCard = { type, front: '', line: b.line };
    const plain: string[] = [];
    const answer: string[] = [];
    const expl: string[] = [];
    const options: CardOption[] = [];
    let inAnswer = false;
    let inExpl = false;
    let quote = '';
    let fenced = false;
    const hide: string[] = [];
    for (const raw of b.body) {
      const l = raw.replace(/\s+$/, '');
      if (/^\s*```/.test(l)) fenced = !fenced;
      if (!fenced) {
        const opt = /^\s*[-*]\s+\[( |x|X)\]\s+(.*)$/.exec(l);
        if (opt && (type === 'mc' || type === 'basic')) {
          if (card.type === 'basic') card.type = 'mc';
          options.push({ text: opt[2].trim(), correct: opt[1].toLowerCase() === 'x' });
          inExpl = false;
          continue;
        }
        const ex = /^\?\s?(.*)$/.exec(l);
        if (ex) {
          expl.push(ex[1]);
          inExpl = true;
          continue;
        }
        if (type === 'basic' && /^@(hide|box)\s/i.test(l)) {
          hide.push(l);
          inExpl = false;
          continue;
        }
        const ak = /^@(ask|answer|followup|follow-up)\b\s?:?\s?(.*)$/i.exec(l);
        if (ak) {
          const asks = (card.asks ??= []);
          const kind = ak[1].toLowerCase();
          const last = asks[asks.length - 1];
          if (kind === 'ask') asks.push({ q: ak[2].trim(), a: '' });
          else if (kind !== 'answer') last && (last.more ??= []).push({ q: ak[2].trim(), a: '' });
          else if (last) {
            // the answer belongs to the latest follow-up, else to the question itself
            const to = last.more?.length ? last.more[last.more.length - 1] : last;
            to.a = to.a ? `${to.a}\n${ak[2]}` : ak[2];
          }
          inExpl = false;
          continue;
        }
        const at = /^@(source|src|see|hint|tags|page|quote)\b\s*:?\s*(.*)$/i.exec(l);
        if (at) {
          const key = at[1].toLowerCase();
          if (key === 'hint') card.hint = at[2].trim();
          else if (key === 'quote') quote = at[2].trim();
          else if (key === 'tags') card.tags = parseList(at[2]);
          else if (key === 'page') card.sourceRef = { title: card.sourceRef?.title ?? '', page: Number(at[2]) || undefined };
          else card.sourceRef = parseSourceRef(at[2]);
          inExpl = false;
          continue;
        }
        const tf = /^=\s*(true|false|wahr|falsch|yes|no|richtig)\s*$/i.exec(l);
        if (tf && type === 'tf') {
          card.truth = /^(true|wahr|yes|richtig)$/i.test(tf[1]);
          continue;
        }
        const a = /^A:\s?(.*)$/.exec(l);
        if (a && type === 'basic' && !inAnswer) {
          inAnswer = true;
          inExpl = false;
          if (a[1]) answer.push(a[1]);
          continue;
        }
      }
      if (inExpl && l.trim()) {
        expl.push(l);
        continue;
      }
      inExpl = false;
      if (inAnswer) answer.push(raw);
      else plain.push(raw);
    }
    const join = (xs: string[]) => xs.join('\n').replace(/^\n+|\n+$/g, '');
    if (expl.length) card.explanation = join(expl);

    if (card.type === 'basic') {
      if (inAnswer) {
        card.front = join([headText, ...plain]);
        card.back = join(answer);
      } else {
        card.front = headText;
        card.back = join(plain);
      }
      const parts = hide.length ? parseHideLines(hide) : null;
      if (parts) card.hide = parts;
      else if (hide.length) errors.push({ line: b.line, message: 'The picture lines can’t be read: "@hide file:<id> <height/width> <box number>", then "@box x,y,w,h label" per box' });
      // a picture is a question of its own, and its label may be left out
      if (!card.front && !card.hide) errors.push({ line: b.line, message: 'Question is empty' });
      if (!card.back && !card.hide) errors.push({ line: b.line, message: 'Answer is empty (write it below the question or after "A:")' });
    } else if (card.type === 'mc') {
      card.front = join([headText, ...plain]);
      card.options = options;
      if (options.length < 2) errors.push({ line: b.line, message: 'A choice card needs at least two "- [ ]" options' });
      else if (!options.some((o) => o.correct)) errors.push({ line: b.line, message: 'Mark the correct option(s) with "- [x]"' });
    } else if (card.type === 'gap') {
      card.front = join([headText, ...plain]);
      if (!/\{\{[^}]+\}\}/.test(card.front)) errors.push({ line: b.line, message: 'A gap card needs at least one {{gap}}' });
    } else if (card.type === 'tf') {
      card.front = join([headText, ...plain]);
      if (card.truth === undefined) errors.push({ line: b.line, message: 'Add "= true" or "= false"' });
    }
    if (card.asks)
      card.asks = card.asks
        .filter((x) => x.q && x.a.trim())
        .map((x) => {
          const more = (x.more ?? []).filter((t) => t.q && t.a.trim()).map((t) => ({ q: t.q, a: t.a.replace(/\s+$/, '') }));
          return { q: x.q, a: x.a.replace(/\s+$/, ''), ...(more.length ? { more } : {}) };
        });
    if (!card.asks?.length) delete card.asks;
    if (!card.front && !card.hide) continue;
    if (quote && card.sourceRef) card.sourceRef.quote = quote;
    cards.push(card);
  }
  if (!cards.length && !errors.length) errors.push({ line: 1, message: 'No cards found' });
  return { meta, cards, errors };
}

/* ------------------------------------------------------------------ serialise */

function sourceToRef(s: CardSource | undefined, defaultTitle: string | undefined, titleOf: (id: string) => string | undefined): string | undefined {
  if (!s) return undefined;
  const t = (s.itemId && titleOf(s.itemId)) || s.title || '';
  const title = t && t === defaultTitle ? '' : t;
  if (s.page) return `[[${title}#p${s.page}]]`;
  if (s.label || s.anchor) return `[[${title}#${s.label ?? s.anchor}]]`;
  return title ? `[[${title}]]` : undefined;
}

/** cards → Card Markdown (download / export / Deck Tailor round trip) */
export function toCardMarkdown(
  meta: SetMeta,
  cards: (Pick<Card, 'type' | 'front' | 'back' | 'options' | 'truth' | 'explanation' | 'hint' | 'tags' | 'source' | 'hide'> & { asks?: { q: string; a: string; more?: { q: string; a: string }[] }[] })[],
  titleOf: (id: string) => string | undefined = () => undefined,
  /** also write the saved "Ask Claude" questions (@ask / @answer) */
  opts: { asks?: boolean } = {},
): string {
  const fm: string[] = ['---'];
  if (meta.deck) fm.push(`deck: ${meta.deck}`);
  if (meta.description) fm.push(`description: ${meta.description}`);
  if (meta.folder) fm.push(`folder: ${meta.folder}`);
  if (meta.superset) fm.push(`superset: ${meta.superset}`);
  if (meta.source) fm.push(`source: ${meta.source}`);
  if (meta.tags?.length) fm.push(`tags: [${meta.tags.join(', ')}]`);
  fm.push('---', '');
  const out = [fm.join('\n')];
  for (const c of cards) {
    const lines: string[] = [];
    const firstLine = (s: string) => {
      const [head, ...rest] = s.split('\n');
      return { head, rest };
    };
    if (c.type === 'basic') {
      const { head, rest } = firstLine(c.front);
      lines.push(`## Q: ${head}`, ...rest, `A: ${c.back ?? ''}`);
    } else if (c.type === 'mc') {
      const { head, rest } = firstLine(c.front);
      lines.push(`## MC: ${head}`, ...rest);
      for (const o of c.options ?? []) lines.push(`- [${o.correct ? 'x' : ' '}] ${o.text}`);
    } else if (c.type === 'gap') {
      lines.push('## GAP', c.front);
    } else {
      const { head, rest } = firstLine(c.front);
      lines.push(`## TF: ${head}`, ...rest, `= ${c.truth ? 'true' : 'false'}`);
    }
    if (c.explanation) lines.push(...c.explanation.split('\n').map((l) => `? ${l}`));
    if (c.hint) lines.push(`@hint ${c.hint}`);
    const q = c.source?.quote?.replace(/\s+/g, ' ').trim();
    // a quote needs its document named, also the set's default one
    const ref = sourceToRef(c.source, meta.source, titleOf) ?? (q && meta.source ? `[[${meta.source}]]` : undefined);
    if (ref) lines.push(`@source ${ref}`);
    if (ref && q) lines.push(`@quote ${q}`);
    if (c.tags?.length) lines.push(`@tags ${c.tags.join(', ')}`);
    if (c.hide && c.type === 'basic') lines.push(...hideLines(c.hide));
    if (opts.asks)
      for (const a of c.asks ?? [])
        for (const [i, t] of [a, ...(a.more ?? [])].entries())
          lines.push(`${i ? '@followup' : '@ask'} ${t.q.replace(/\s*\n\s*/g, ' ')}`, ...t.a.split('\n').map((x) => (x ? `@answer ${x}` : '@answer')));
    out.push(lines.join('\n') + '\n');
  }
  return out.join('\n');
}

/* ------------------------------------------------------------------ gaps */

export interface Gap {
  answers: string[];
  hint?: string;
}

/** split a gap text into text and gaps: "a {{b|hint}} c" → ["a ", {answers:[b],hint}, " c"] */
export function splitGaps(s: string): (string | Gap)[] {
  const out: (string | Gap)[] = [];
  let last = 0;
  const re = /\{\{([^}]+)\}\}/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(s))) {
    if (m.index > last) out.push(s.slice(last, m.index));
    const [ans, hint] = m[1].split('|');
    out.push({ answers: splitAnswers(ans), hint: hint?.trim() || undefined });
    last = m.index + m[0].length;
  }
  if (last < s.length) out.push(s.slice(last));
  return out;
}

/** "colour/color" → both; an answer's own slash is written "\/" ("km\/h") */
export const splitAnswers = (s: string): string[] =>
  s
    .replace(/\\\//g, '\u0001')
    .split('/')
    .map((x) => x.replace(/\u0001/g, '/').trim())
    .filter(Boolean);

/** the text with other accepted answers in its n-th gap (the first one is the answer that is shown) */
export function setGapAnswers(front: string, index: number, answers: string[]): string {
  let n = -1;
  return front.replace(/\{\{([^}]+)\}\}/g, (m, body: string) => {
    if (++n !== index) return m;
    const cut = body.indexOf('|');
    const list = answers.map((a) => a.replace(/[{}|]/g, '').trim().replace(/\//g, '\\/')).filter(Boolean);
    return list.length ? `{{${list.join('/')}${cut < 0 ? '' : body.slice(cut)}}}` : m;
  });
}

/** what a typed gap may get "wrong" (Review options → Gap texts), with the labels shown there */
export const GAP_MODES: { id: GapMode; label: string; hint: string }[] = [
  { id: 'case', label: 'Capitals', hint: 'Billion = billion' },
  { id: 'accents', label: 'Accents', hint: 'café = cafe' },
  { id: 'punct', label: 'Punctuation', hint: 'x-axis = x axis' },
  { id: 'numbers', label: 'Number format', hint: '20,000 = 20.000 = 20000' },
  { id: 'articles', label: 'Articles', hint: 'the cell = cell, der Kern = Kern' },
  { id: 'typos', label: 'Small typos', hint: 'mitochndria = mitochondria' },
];
export const DEFAULT_GAP_MODES: GapMode[] = ['case', 'accents', 'punct', 'numbers'];

function normGap(x: string, on: (m: GapMode) => boolean): string {
  let s = x.normalize('NFKC');
  if (on('accents')) s = s.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/ß/g, 'ss');
  if (on('case')) s = s.toLowerCase();
  if (on('numbers')) {
    // groups of three are thousands (20,000 · 20.000 · 20 000 · 20'000), but 0.125 stays a decimal; then a decimal comma is a point
    s = s.replace(/(^|[^\d.,])([1-9]\d{0,2}(?:([.,'’\s])\d{3})(?:\3\d{3})*)(?!\d)/g, (_m, pre: string, num: string) => pre + num.replace(/\D/g, ''));
    s = s.replace(/(\d),(?=\d)/g, '$1.');
  }
  if (on('punct')) {
    s = s
      .replace(/(\d)\.(?=\d)/g, '$1\u0001')
      .replace(/([^\s\d])[-–‐](?=[^\s\d])/g, '$1 ')
      .replace(/[\s.,;:!?"'’“”„()]+/g, ' ')
      .replace(/\u0001/g, '.');
  }
  s = s.replace(/\s+/g, ' ').trim();
  if (on('articles')) s = s.replace(/^(?:the|an?|der|die|das|den|dem|eine?|el|la|los|las|una?|le|les)\s+(?=\S)/i, '');
  return s;
}

/** at most `max` letters added, left out, changed or swapped with their neighbour */
function closeTo(a: string, b: string, max: number): boolean {
  if (Math.abs(a.length - b.length) > max) return false;
  const rows: number[][] = [Array.from({ length: b.length + 1 }, (_, j) => j)];
  for (let i = 1; i <= a.length; i++) {
    rows[i] = [i];
    for (let j = 1; j <= b.length; j++) {
      const c = a[i - 1] === b[j - 1] ? 0 : 1;
      rows[i][j] = Math.min(rows[i - 1][j] + 1, rows[i][j - 1] + 1, rows[i - 1][j - 1] + c);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) rows[i][j] = Math.min(rows[i][j], rows[i - 2][j - 2] + 1);
    }
  }
  return rows[a.length][b.length] <= max;
}

/** is what was typed one of the accepted answers? `modes` = the differences that don't matter */
export function gapMatches(given: string, answers: string[], modes: GapMode[] = DEFAULT_GAP_MODES): boolean {
  if (!given.trim()) return false;
  const on = (m: GapMode) => modes.includes(m);
  const g = normGap(given, on);
  return answers.some((a) => {
    const n = normGap(a, on);
    if (!n || !g) return given.trim() === a.trim();
    if (n === g) return true;
    // a typo only in longer words, never in numbers
    return on('typos') && n.length >= 5 && !/\d/.test(n + g) && closeTo(g, n, n.length >= 10 ? 2 : 1);
  });
}

/* ------------------------------------------------------------------ a card as plain sides (piles, the laid-out set) */

/** the question side without its sounds, gaps as "…" */
export function cardFace(c: Card): string {
  if (c.hide) return hiddenTitle({ hide: c.hide, front: stripSounds(c.front) });
  const front = stripSounds(c.front);
  return c.type === 'gap' ? splitGaps(front).map((p) => (typeof p === 'string' ? p : '…')).join('').replace(/…\./g, '…') : front;
}

/** the answer side: the right options, the filled-in text, true / false, with what is written on the back */
export function cardAnswer(c: Card): string {
  const back = stripSounds(c.back ?? '');
  if (c.type === 'gap') return splitGaps(stripSounds(c.front)).map((p) => (typeof p === 'string' ? p : `**${p.answers[0]}**`)).join('');
  if (c.type === 'mc') return [(c.options ?? []).filter((o) => o.correct).map((o) => stripSounds(o.text)).join('\n\n'), back].filter(Boolean).join('\n\n');
  if (c.type === 'tf') return [c.truth ? '**True**' : '**False**', back].filter(Boolean).join('\n\n');
  return back;
}
