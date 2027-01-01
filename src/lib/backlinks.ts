/*
 * "Linked from": which other documents link to one (pure, also used by the connector).
 * A link is [[id:ITEM#section|Text]] or a hand-written [[Title#Heading]] in the text of a note / page (found like
 * resolveWiki does it, lib/links.ts), or a link card on a PDF's workspace. Code doesn't count, nor do links to itself;
 * the Bin is not part of `data.items`, so binned documents don't count either.
 */
import type { Dataset, Item, ItemKind } from '../types';
import { headingsOf } from './ids';
import { parseWiki, resolveWiki } from './links';
import { mathToText } from './texText';

export interface BacklinkPlace {
  /** the link's own text, as it reads */
  text: string;
  /** the sentence around it, plain (≤ CONTEXT_MAX) */
  context: string;
  /** where the link's words are in `context` */
  mark?: [number, number];
  /** slug of the heading the link sits under (p12 = a PDF page); none = above the first heading */
  anchor?: string;
}
export interface Backlink {
  itemId: string;
  title: string;
  space: 'pages' | 'library';
  kind: ItemKind;
  places: BacklinkPlace[];
}

export const CONTEXT_MAX = 140;

const stem = (t: string) => t.trim().toLowerCase().replace(/\.(pdf|md)$/, '');

/* ---------------------------------------------------------------- code is no link */

/** the text with all code (fences, indented blocks, `spans`) blanked, character for character */
function maskCode(md: string): string {
  let fence = '';
  let blank = true;
  let list = false;
  let indented = false;
  const lines = md.split('\n').map((line) => {
    const f = /^\s*(?:>\s*)*(`{3,}|~{3,})(.*)$/.exec(line);
    if (fence) {
      if (f && f[1][0] === fence[0] && f[1].length >= fence.length && !f[2].trim()) fence = '';
      return ' '.repeat(line.length);
    }
    if (f) {
      fence = f[1];
      blank = false;
      return ' '.repeat(line.length);
    }
    if (!line.trim()) {
      blank = true;
      return line;
    }
    const deep = /^(?: {4}|\t)/.test(line);
    if (deep && !list && (blank || indented)) {
      indented = true;
      blank = false;
      return ' '.repeat(line.length);
    }
    indented = false;
    if (/^\s*(?:[-*+]|\d+[.)])\s/.test(line)) list = true;
    else if (!/^\s/.test(line)) list = false;
    blank = false;
    return line;
  });
  return lines.join('\n').replace(/(?<![\\`])(`+)(?!`)((?:(?!\n[ \t]*\n)[\s\S])*?[^`])\1(?!`)/g, (m) => m.replace(/[^\n]/g, ' '));
}

/* ---------------------------------------------------------------- plain text */

const OPEN = '\ue020';
const CLOSE = '\ue021';

/** Markdown → the words only (the two signs around the link stay) */
function plain(md: string): string {
  const escapes: string[] = [];
  // an embedded document counts as a link (lib/embed.ts)
  return mathToText(md.replace(/^(\s*)!(?=\ue020|\[\[)/gm, '$1'))
    .replace(/\\([!-/:-@[-`{-~])/g, (_, c: string) => `\ue000${escapes.push(c) - 1}\ue001`)
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<\/?[a-zA-Z][^>\n]*>/g, '')
    .replace(/!\[[^\]\n]*\]\([^)\n]*\)/g, '')
    .replace(/\[sound:[^\]\n]*\]/g, '')
    .replace(/\[([^\]\n]*)\]\([^)\n]*\)/g, '$1')
    .replace(/\[\[([^\]\n]+)\]\]/g, (_, w: string) => labelOf(w))
    .replace(/^\s*(?:(?:>|#{1,6}|[-*+]|\d+[.)])\s+|>)*(?:\[[ xX]\]\s+)?/gm, '')
    .replace(/==(?:\{\w+\})?|\*+|~~|`+/g, '')
    .replace(/(?<![\p{L}\p{N}])_+|_+(?![\p{L}\p{N}])/gu, '')
    .replace(/^\s*\|?[\s:|-]+\|[\s:|-]*$/gm, '')
    .replace(/\|/g, ' ')
    .replace(/&nbsp;|\u200b/g, ' ')
    .replace(/\ue000(\d+)\ue001/g, (_, n: string) => escapes[Number(n)])
    .replace(/\s+/g, ' ')
    .trim();
}

/** what a [[…]] reads as (as renderMarkdown writes it); an id without text shows the title */
function labelOf(wiki: string, title = ''): string {
  const bar = wiki.indexOf('|');
  const w = parseWiki(wiki);
  if (bar >= 0 && w.text) return w.text;
  const note = w.id ? title : w.title;
  return note ? (w.section && !w.id ? `${note} › ${w.section}` : note) : (w.section ?? '');
}

/** the sentence of the marked words, cut to CONTEXT_MAX around them */
function sentence(text: string): { context: string; mark?: [number, number] } {
  const a = text.indexOf(OPEN);
  const b = text.indexOf(CLOSE);
  const clean = (s: string) => s.replace(/[\ue020\ue021]/g, '');
  if (a < 0 || b < a) return { context: cut(clean(text), 0, 0).context };
  const word = clean(text.slice(a, b));
  const before = clean(text.slice(0, a));
  const after = clean(text.slice(b));
  const all = before + word + after;
  let from = 0;
  let to = all.length;
  const end = /[.!?…]["”’)\]]?\s+(?=["“‘(\[]?[\p{Lu}\p{N}])/gu;
  for (let m = end.exec(all); m; m = end.exec(all)) {
    const next = m.index + m[0].length;
    if (next <= before.length) from = next;
    else if (m.index >= before.length + word.length) {
      to = m.index + m[0].trimEnd().length;
      break;
    }
  }
  return cut(all.slice(from, to), before.length - from, word.length);
}

function cut(s: string, at: number, len: number): { context: string; mark?: [number, number] } {
  let from = 0;
  let to = s.length;
  if (s.length > CONTEXT_MAX) {
    const room = CONTEXT_MAX - 2;
    from = Math.max(0, Math.min(at - Math.floor(Math.max(0, room - len) / 2), s.length - room));
    to = from + room;
    // whole words at both ends
    if (from > 0) {
      const sp = s.indexOf(' ', from);
      if (sp >= 0 && sp < at) from = sp + 1;
    }
    if (to < s.length) {
      const sp = s.lastIndexOf(' ', to);
      if (sp > at + len) to = sp;
    }
  }
  const head = from > 0 ? '…' : '';
  const context = head + s.slice(from, to).trim() + (to < s.length ? '…' : '');
  const start = at - from + head.length;
  const stop = Math.min(start + len, context.length);
  return { context, mark: len && stop > start ? [start, stop] : undefined };
}

/* ---------------------------------------------------------------- places */

/** a line that begins a block of its own (so a hard-wrapped sentence isn't joined across it) */
const BLOCK = /^\s*(?:#{1,6}\s|>|[-*+]\s|\d+[.)]\s|\||```|~~~|:::)/;

function notePlaces(src: Item, target: Item, resolves: (title: string) => boolean): BacklinkPlace[] {
  let body = src.content ?? '';
  // the title line the editors hide (splitTitleLine, lib/notes.ts), so slugs match what is on screen
  const head = /^\s*#\s+(.+)\n/.exec(body);
  if (head && !src.autoTitle && head[1].trim().toLowerCase() === src.title.trim().toLowerCase()) body = body.slice(head[0].length).replace(/^\n+/, '');
  const lines = body.split('\n');
  const masked = maskCode(body).split('\n');
  let heads: ReturnType<typeof headingsOf> | undefined;
  const out: BacklinkPlace[] = [];
  masked.forEach((line, n) => {
    if (!line.includes('[[')) return;
    for (const m of line.matchAll(/(?<!\\)\[\[([^\]\n]+)\]\]/g)) {
      const wiki = m[1].trim().replace(/\\\|/g, '|');
      const w = parseWiki(wiki);
      if (!(w.id ? w.id === target.id : !!w.title && resolves(w.title))) continue;
      const text = plain(labelOf(wiki, target.title));
      // the paragraph around it: hard-wrapped lines belong together
      let from = n;
      let to = n;
      const joins = (i: number) => !!masked[i]?.trim() && !BLOCK.test(masked[i]);
      while (!BLOCK.test(lines[from]) && joins(from - 1)) from--;
      while (!/^\s*(?:#{1,6}\s|\|)/.test(lines[n]) && joins(to + 1)) to++;
      const marked = lines[n].slice(0, m.index) + OPEN + labelOf(wiki, target.title) + CLOSE + lines[n].slice(m.index + m[0].length);
      const block = [...lines.slice(from, n), marked, ...lines.slice(n + 1, to + 1)].join(' ');
      heads ??= headingsOf(body);
      let anchor: string | undefined;
      for (const h of heads) if (h.line <= n) anchor = h.slug;
      out.push({ text, ...sentence(plain(block)), anchor });
    }
  });
  return out;
}

function pdfPlaces(src: Item, target: Item): BacklinkPlace[] {
  return (src.excerpts ?? [])
    .filter((e) => e.kind === 'link' && e.itemId === target.id)
    .map((e) => {
      const text = plain(e.text || target.title);
      const note = plain(e.note ?? '');
      return { text, ...(note ? { context: cut(note, 0, 0).context } : sentence(OPEN + text + CLOSE)), anchor: e.page ? `p${e.page}` : undefined };
    });
}

export function backlinksOf(data: Pick<Dataset, 'items'>, itemId: string): Backlink[] {
  const target = data.items.find((i) => i.id === itemId);
  if (!target) return [];
  const name = stem(target.title);
  const idMark = `id:${itemId}`;
  // hand-written titles lead where resolveWiki says (the first of that name); looked up once per spelling
  const seen = new Map<string, boolean>();
  const resolves = (title: string) => {
    const key = title.trim().toLowerCase();
    let hit = seen.get(key);
    if (hit === undefined) seen.set(key, (hit = stem(key) === name && resolveWiki(data as Dataset, title)?.itemId === itemId));
    return hit;
  };
  const out: (Backlink & { at: number })[] = [];
  for (const src of data.items) {
    if (src.id === itemId || src.draft) continue;
    let places: BacklinkPlace[];
    if (src.kind === 'pdf') places = src.excerpts ? pdfPlaces(src, target) : [];
    else {
      const md = src.content;
      // cheap look first: without the id or the title in it, nothing links here
      if (src.kind !== 'note' || !md || !md.includes('[[') || !(md.includes(idMark) || (name && md.toLowerCase().includes(name)))) continue;
      places = notePlaces(src, target, resolves);
    }
    if (places.length) out.push({ itemId: src.id, title: src.title || 'Untitled', space: src.space === 'pages' ? 'pages' : 'library', kind: src.kind, places, at: src.updatedAt });
  }
  return out.sort((a, b) => b.at - a.at).map(({ at: _, ...b }) => b);
}
