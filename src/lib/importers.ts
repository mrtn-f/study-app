/*
 * Turning outside flashcard data into MyStudy cards: CSV (our columns or any two-column sheet), Anki's plain-text
 * export, and the step that turns parsed cards into a Deck + Cards in the dataset (resolving [[Note#Section]] links).
 * Pure TypeScript — shared by the app and the Claude connector.
 */
import type { Card, CardOption, CardSource, Dataset, Deck, HiddenParts, Item } from '../types';
import { parseCardMarkdown, parseSourceRef, type ParseResult, type ParsedCard, type SetMeta } from './cardFormat';
import { parseHideLines } from './hideParts';
import { headingsOf, slugify, uid } from './ids';
import { importFolder } from './explorer';
import { ensureGroupPath } from './supersets';
import { DECK_COLORS } from './palette';

/* ------------------------------------------------------------------ CSV */

/** RFC 4180-ish: quotes, doubled quotes, newlines inside quotes; delimiter auto-detected (, ; or tab) */
export function parseCsv(text: string, delimiter?: string): string[][] {
  const src = text.replace(/^﻿/, '').replace(/\r\n?/g, '\n');
  const first = src.split('\n', 1)[0] ?? '';
  const d = delimiter ?? (['\t', ';', ','] as const).reduce((best, c) => (first.split(c).length > first.split(best).length ? c : best), ',');
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let q = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (q) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          cell += '"';
          i++;
        } else q = false;
      } else cell += ch;
    } else if (ch === '"' && cell === '') q = true;
    else if (ch === d) {
      row.push(cell);
      cell = '';
    } else if (ch === '\n') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else cell += ch;
  }
  if (cell || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows.filter((r) => r.some((c) => c.trim()));
}

export function toCsv(rows: string[][]): string {
  return rows.map((r) => r.map((c) => (/[",\n;]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c)).join(',')).join('\n') + '\n';
}

export const CSV_COLUMNS = ['type', 'front', 'back', 'options', 'explanation', 'source', 'hint', 'tags'] as const;
/** one more column, only written when there are picture cards: their @hide / @box lines */
export const CSV_HIDE = 'hide';

/** CSV with our header (type,front,back,options,…) or any sheet: first column = front, second = back */
export function parseCardCsv(text: string): ParseResult {
  const rows = parseCsv(text);
  const errors: ParseResult['errors'] = [];
  if (!rows.length) return { meta: {}, cards: [], errors: [{ line: 1, message: 'The file is empty' }] };
  const head = rows[0].map((h) => h.trim().toLowerCase());
  const known = head.includes('front') || head.includes('question') || head.includes('type');
  const col = (names: string[]) => head.findIndex((h) => names.includes(h));
  const ix = known
    ? {
        type: col(['type', 'kind']),
        front: col(['front', 'question', 'prompt', 'text']),
        back: col(['back', 'answer']),
        options: col(['options', 'choices']),
        explanation: col(['explanation', 'why', 'note']),
        source: col(['source', 'see']),
        hint: col(['hint']),
        tags: col(['tags']),
        hide: col([CSV_HIDE]),
      }
    : { type: -1, front: 0, back: 1, options: -1, explanation: -1, source: -1, hint: -1, tags: 2, hide: -1 };
  const body = known ? rows.slice(1) : rows;
  const cards: ParsedCard[] = [];
  body.forEach((r, i) => {
    const line = i + (known ? 2 : 1);
    const get = (k: keyof typeof ix) => (ix[k] >= 0 ? (r[ix[k]] ?? '').trim() : '');
    const front = get('front');
    const hide = get('hide') ? parseHideLines(get('hide').split('\n')) : null;
    if (!front && !hide) return;
    let type = (get('type').toLowerCase() || '') as string;
    const optRaw = get('options');
    if (!type) type = optRaw ? 'mc' : /\{\{[^}]+\}\}/.test(front) ? 'gap' : 'basic';
    const card: ParsedCard = { type: 'basic', front, line };
    if (['mc', 'choice', 'quiz'].includes(type)) {
      card.type = 'mc';
      const back = get('back');
      card.options = optRaw
        .split('|')
        .map((o) => o.trim())
        .filter(Boolean)
        .map((o): CardOption => ({ text: o.replace(/^\*\s*|\s*\*$/g, ''), correct: o.startsWith('*') || o.endsWith('*') }));
      if (back && !card.options.some((o) => o.correct)) {
        // back = the right option's text or its number
        const n = Number(back);
        card.options.forEach((o, k) => (o.correct = n ? k === n - 1 : o.text.toLowerCase() === back.toLowerCase()));
      }
      if (card.options.length < 2) errors.push({ line, message: 'Choice card needs at least two options separated by |' });
      else if (!card.options.some((o) => o.correct)) errors.push({ line, message: 'Mark the right option with * (e.g. "*1 and 3|2 and 2")' });
    } else if (['gap', 'cloze'].includes(type)) {
      card.type = 'gap';
    } else if (['tf', 'truefalse'].includes(type)) {
      card.type = 'tf';
      card.truth = /^(true|wahr|yes|1|richtig)$/i.test(get('back'));
    } else {
      card.back = get('back');
      if (hide) card.hide = hide;
      else if (!card.back) errors.push({ line, message: 'Answer is empty' });
    }
    if (get('explanation')) card.explanation = get('explanation');
    if (get('hint')) card.hint = get('hint');
    if (get('source')) card.sourceRef = parseSourceRef(get('source'));
    if (get('tags')) card.tags = get('tags').split(/[,\s]+/).filter(Boolean);
    cards.push(card);
  });
  return { meta: {}, cards, errors };
}

/* ------------------------------------------------------------------ Anki */

/** Anki field HTML → our markdown (bold, italic, line breaks, cloze → gaps, MathJax → $…$) */
export function ankiHtmlToMarkdown(html: string): string {
  return html
    .replace(/\{\{c\d+::(.*?)(?:::(.*?))?\}\}/g, (_m, a: string, h?: string) => `{{${a}${h ? `|${h}` : ''}}}`)
    .replace(/\\\((.*?)\\\)/g, (_m, x: string) => `$${x}$`)
    .replace(/\\\[(.*?)\\\]/g, (_m, x: string) => `$$${x}$$`)
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(div|p|li)>/gi, '\n')
    .replace(/<li[^>]*>/gi, '- ')
    .replace(/<(b|strong)>(.*?)<\/\1>/gi, '**$2**')
    .replace(/<(i|em)>(.*?)<\/\1>/gi, '*$2*')
    .replace(/<(u|mark)>(.*?)<\/\1>/gi, '==$2==')
    .replace(/<img[^>]*src="([^"]+)"[^>]*>/gi, '![]($1)')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** two fields of an Anki note → a card (cloze notes become gap cards) */
export function ankiFieldsToCard(fields: string[], tags: string[], line: number): ParsedCard | null {
  const front = ankiHtmlToMarkdown(fields[0] ?? '');
  if (!front) return null;
  if (/\{\{[^}]+\}\}/.test(front) && /\{\{c\d+::/.test(fields[0] ?? '')) {
    const extra = ankiHtmlToMarkdown(fields[1] ?? '');
    return { type: 'gap', front, explanation: extra || undefined, tags: tags.length ? tags : undefined, line };
  }
  return { type: 'basic', front, back: ankiHtmlToMarkdown(fields[1] ?? ''), tags: tags.length ? tags : undefined, line };
}

/** Anki "Notes in Plain Text" export (.txt): #headers, tab-separated fields */
export function parseAnkiText(text: string): ParseResult {
  const cards: ParsedCard[] = [];
  let sep = '\t';
  let tagsCol = -1;
  let deck: string | undefined;
  text
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .forEach((l, i) => {
      if (l.startsWith('#')) {
        const m = /^#(\w+):(.*)$/.exec(l);
        if (m?.[1] === 'separator') sep = { tab: '\t', comma: ',', semicolon: ';', pipe: '|', space: ' ' }[m[2].trim().toLowerCase()] ?? m[2];
        if (m?.[1] === 'tags column') tagsCol = Number(m[2]) - 1;
        if (m?.[1] === 'deck') deck = m[2].trim();
        return;
      }
      if (!l.trim()) return;
      const f = parseCsv(l, sep)[0] ?? [];
      const tags = tagsCol >= 0 ? (f[tagsCol] ?? '').split(/\s+/).filter(Boolean) : [];
      const c = ankiFieldsToCard(f, tags, i + 1);
      if (c) cards.push(c);
    });
  return { meta: { deck }, cards, errors: cards.length ? [] : [{ line: 1, message: 'No notes found in this Anki export' }] };
}

/** pick the parser from the file name / content */
export function parseAnyCardText(name: string, text: string): ParseResult {
  const n = name.toLowerCase();
  if (n.endsWith('.csv') || n.endsWith('.tsv')) return parseCardCsv(text);
  if (/^##\s+(q|mc|gap|tf|cloze|basic)\b/im.test(text) || n.endsWith('.md')) return parseCardMarkdown(text);
  if (/^#separator:/m.test(text) || (n.endsWith('.txt') && /\t/.test(text))) {
    const a = parseAnkiText(text);
    if (a.cards.length) return a;
  }
  return parseCardCsv(text);
}

/* ------------------------------------------------------------------ into the dataset */

export interface ImportOptions {
  /** deck title (falls back to meta.deck / file name) */
  title?: string;
  folderId?: string | null;
  /** note used for [[#Section]] links */
  sourceItemId?: string;
  origin?: string;
  /** add to this deck instead of making a new one */
  intoDeckId?: string;
  /** superset for a new set (else meta.superset is used) */
  groupId?: string | null;
}

const findNote = (items: Item[], title: string) => {
  const t = title.trim().toLowerCase();
  return items.find((i) => i.title.trim().toLowerCase() === t) ?? items.find((i) => i.title.trim().toLowerCase().replace(/\.(pdf|md)$/, '') === t);
};

/** [[Note#Section]] → item id + heading anchor (the closest heading by slug, then by contained text) */
export function resolveSource(ref: ParsedSourceRef | undefined, items: Item[], defaultItem?: Item): CardSource | undefined {
  if (!ref) return defaultItem ? { itemId: defaultItem.id, title: defaultItem.title } : undefined;
  const item = ref.title ? findNote(items, ref.title) : defaultItem;
  const src: CardSource = { itemId: item?.id, title: item?.title ?? (ref.title || defaultItem?.title) };
  if (ref.page) src.page = ref.page;
  if (ref.quote) src.quote = ref.quote;
  if (ref.section) {
    src.label = ref.section;
    const want = slugify(ref.section);
    const hs = item?.content ? headingsOf(item.content) : [];
    const h = hs.find((x) => x.slug === want) ?? hs.find((x) => x.slug.startsWith(want)) ?? hs.find((x) => slugify(x.text).includes(want));
    src.anchor = h?.slug ?? want;
    if (h) src.label = h.text;
  }
  return src;
}
type ParsedSourceRef = ParsedCard['sourceRef'];

export const newSrs = () => ({ due: 0, interval: 0, ease: 2.5, reps: 0, lapses: 0 });

/** parsed cards → a new deck (or more cards in an existing one); returns the changed dataset parts */
export function importParsed(
  data: Dataset,
  parsed: { meta: SetMeta; cards: ParsedCard[] },
  opts: ImportOptions = {},
): { deck: Deck; cards: Card[]; folders: Dataset['folders']; deckGroups: Dataset['deckGroups'] } {
  const now = Date.now();
  let deckGroups = data.deckGroups ?? [];
  let groupId = opts.groupId ?? null;
  if (!opts.groupId && parsed.meta.superset) {
    const r = ensureGroupPath({ ...data, deckGroups }, parsed.meta.superset);
    deckGroups = r.d.deckGroups;
    groupId = r.id;
  }
  let folders = data.folders;
  let folderId = opts.folderId ?? null;
  if (folderId === null && parsed.meta.folder) {
    const r = importFolder({ ...data, folders }, parsed.meta.folder);
    folders = r.d.folders;
    folderId = r.id;
  }
  const defaultItem = opts.sourceItemId
    ? data.items.find((i) => i.id === opts.sourceItemId)
    : parsed.meta.source
      ? findNote(data.items, parsed.meta.source)
      : undefined;
  const existing = opts.intoDeckId ? data.decks.find((d) => d.id === opts.intoDeckId) : undefined;
  const deck: Deck = existing ?? {
    id: uid('d'),
    title: opts.title || parsed.meta.deck || 'New set',
    description: parsed.meta.description,
    folderId,
    sourceItemId: defaultItem?.id,
    color: DECK_COLORS[data.decks.length % DECK_COLORS.length],
    createdAt: now,
    updatedAt: now,
    origin: opts.origin,
    ...(groupId ? { groupId } : {}),
  };
  // new box ids for each import, the same for the cards of one picture: importing twice makes two separate pictures
  const boxIds = new Map<string, string>();
  const boxId = (k: string) => boxIds.get(k) ?? boxIds.set(k, uid('bx')).get(k)!;
  const fresh = (h: HiddenParts): HiddenParts => ({ ...h, boxes: h.boxes.map((b) => ({ ...b, id: boxId(`${h.fileId}/${b.id}`) })), ask: boxId(`${h.fileId}/${h.ask}`) });
  const cards: Card[] = parsed.cards.map((p, i) => ({
    id: uid('c'),
    deckId: deck.id,
    type: p.type,
    front: p.front,
    back: p.back,
    options: p.options,
    truth: p.truth,
    explanation: p.explanation,
    hint: p.hint,
    ...(p.hide ? { hide: fresh(p.hide) } : {}),
    tags: p.tags ?? parsed.meta.tags,
    source: p.sourceRef ? resolveSource(p.sourceRef, data.items, defaultItem) : undefined,
    ...(p.asks?.length ? { asks: p.asks.map((a, k) => ({ id: uid('ak'), q: a.q, a: a.a, at: now + k, ...(a.more?.length ? { more: a.more.map((t) => ({ ...t, at: now + k })) } : {}) })) } : {}),
    srs: newSrs(),
    createdAt: now + i,
  }));
  return { deck: { ...deck, updatedAt: now }, cards, folders, deckGroups };
}
