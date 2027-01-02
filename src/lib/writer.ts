/*
 * Summaries and exercises written by Claude from documents (components/Writer.tsx). The documents go to Claude cut into
 * numbered places (a section of a note, a page of a PDF); it cites the numbers as [src 3], and the links are made here,
 * so a number that doesn't exist gives no link. Pure (tests/writer.test.ts).
 */
import { replaceDrawings } from './drawing';
import type { Dataset, Item, MadeKind } from '../types';
import { headingsOf } from './ids';
import { linkText } from './links';
import { safeMarkdown } from './modelText';
import { noteLines } from './searchInside';
import { lectureOf } from './lectures';
import { MADE_NAME } from './projectTypes';
import { commonFolder } from './quizzes';
import { binEntries } from './explorer';
import { galleryMarkdown, wholeCrop, type GalleryPic } from './gallery';

export type { MadeKind };
export const KIND_NAME = MADE_NAME;

export interface Place {
  n: number;
  itemId: string;
  doc: string;
  /** the section or page a link goes to; '' = the document's start */
  section: string;
  label: string;
  text: string;
}

export const writable = (i: Item | undefined): i is Item => !!i && (i.kind === 'note' || i.kind === 'pdf') && !i.draft;

const bare = (t: string) => t.replace(/\.(pdf|md)$/i, '');

/** every section / page with text, numbered across the documents; each document gets its share of `budget` signs.
 *  `seen`: Claude also sees the pages, so a PDF page without text (only a picture) is a place too */
export function placesOf(items: Item[], pdf: ReadonlyMap<string, string[]>, budget = 150_000, seen = false): Place[] {
  const out: Place[] = [];
  const each = Math.max(6_000, Math.floor(budget / Math.max(1, items.length)));
  for (const i of items) {
    let room = each;
    const add = (section: string, label: string, text: string) => {
      const t = text.trim().slice(0, Math.min(room, 12_000));
      if (!t) return;
      room -= t.length;
      out.push({ n: out.length + 1, itemId: i.id, doc: i.title, section, label, text: t });
    };
    if (i.kind === 'pdf') (pdf.get(i.fileId ?? '') ?? []).forEach((t, p) => add(`p${p + 1}`, `p. ${p + 1}`, t.trim() || (seen ? '(no text, only a picture)' : '')));
    else {
      // the Markdown itself (formulas and lists matter), cut at its headings
      const lines = (i.content ?? '').split('\n');
      const heads = headingsOf(i.content ?? '');
      const cuts = [{ line: 0, slug: '', text: '' }, ...heads];
      cuts.forEach((h, k) => {
        const part = lines.slice(h.line, cuts[k + 1]?.line ?? lines.length).join('\n');
        // a heading with nothing under it is no place
        if (!noteLines(part.replace(/^#{1,6}\s.*$/m, '')).length) return;
        const head = h.text ? (noteLines(`# ${h.text}`)[0]?.text ?? h.text) : '';
        add(h.slug, head || bare(i.title), part);
      });
    }
  }
  return out;
}

export const material = (places: Place[]) => {
  const docs = [...new Set(places.map((p) => p.itemId))];
  return docs
    .map((id) => {
      const list = places.filter((p) => p.itemId === id);
      return `<document title="${list[0].doc.replace(/["<>]/g, "'")}">\n${list.map((p) => `[src ${p.n}] ${p.label}\n${p.text.replace(/<\/?document/gi, '')}`).join('\n\n')}\n</document>`;
    })
    .join('\n\n');
};

const MARK = /[ \t]*[[(]\s*src[\s.:]*(\d+(?:\s*(?:,|;|and|-)?\s*(?:src\s*)?\d+)*)\s*[\])]/gi;
const HELD = /\u0001([\d,]*)\u0001/g;

/** Claude's text made safe, with its citations held aside */
const held = (md: string, diagrams = false) =>
  safeMarkdown(md.replace(/\u0001/g, '').replace(MARK, (_, list: string) => `\u0001${(list.match(/\d+/g) ?? []).join(',')}\u0001`), diagrams);

function linksFor(nums: number[], places: Place[]): string {
  const several = new Set(places.map((p) => p.itemId)).size > 1;
  const seen = new Set<string>();
  const out: string[] = [];
  for (const n of nums) {
    const p = places.find((x) => x.n === n);
    if (!p || seen.has(`${p.itemId}#${p.section}`)) continue;
    seen.add(`${p.itemId}#${p.section}`);
    const name = bare(p.doc);
    const label = several && p.label !== name ? `${name.length > 24 ? name.slice(0, 23).trim() + '…' : name}, ${p.label}` : p.label;
    out.push(`[[id:${p.itemId}${p.section ? `#${p.section}` : ''}|${linkText(label)}]]`);
  }
  return out.join(' ');
}
const nums = (s: string) => [...s.matchAll(HELD)].flatMap((m) => m[1].split(',').map(Number));

/** every line that cites ends with its links */
export function buildSummary(raw: string, places: Place[], diagrams = false): { content: string; foldLocks: string[] } {
  let fence = false;
  const out: string[] = [];
  for (const line of held(raw.replace(/^\s*#\s+.*\n/, ''), diagrams).split('\n')) {
    if (/^\s*(```|~~~)/.test(line)) fence = !fence;
    const links = fence ? '' : linksFor(nums(line), places);
    const pages = new Set(nums(line).map((n) => places.find((p) => p.n === n)?.section));
    // "(p. 2)" says nothing more when the link behind the line is page 2
    const rest = line.replace(HELD, '').replace(/\s*\((?:pp?\.|page|S\.|Seite)\s*(\d+)\)/gi, (m, p: string) => (links && pages.has(`p${p}`) && !/\|\s*$/.test(line) ? '' : m)).replace(/[ \t]+$/, '');
    // a table cell or a formula on its own line can't take a link behind it
    if (!links || /\|$/.test(rest)) out.push(rest);
    else if (/\$\$$/.test(rest)) out.push(rest, '', links);
    else out.push(rest ? `${rest} ${links}` : links);
  }
  const content = out.join('\n').replace(/\n{3,}/g, '\n\n').trim();
  if (!content) throw new Error('Claude sent no summary.');
  return { content: content + '\n', foldLocks: [] };
}

/** a line on which Claude asks for a page as a picture: [picture 12 | Header | Caption] */
const PICTURE = /^[ \t]*(?:[-*][ \t]+)?\[picture[ \t]+(?:src[ \t]*)?(\d+)[ \t]*(?:\|([^|\n]*))?(?:\|([^\n]*))?\][ \t]*$/gim;
/** the PDF pages a review wants to show, each once */
export function picturedPlaces(raw: string, places: Place[]): Place[] {
  const wanted = new Set([...raw.matchAll(PICTURE)].map((m) => Number(m[1])));
  return places.filter((p) => wanted.has(p.n) && /^p\d+$/.test(p.section));
}
/** a header or caption: plain words, nothing that could be read as a link or HTML */
const words = (s: string | undefined) => (s ?? '').replace(HELD, '').replace(/[[\]<>`\\*_|=]/g, '').replace(/:\/\/|\bwww\./gi, ' ').replace(/\s+/g, ' ').trim().slice(0, 300);

/** a lecture review: like a summary, with diagrams, pages as pictures (`files`: place number → stored picture and its height / width), drawings as pictures (`drawn`: by their order) and the
 *  solutions of its exercises folded away */
export function buildReview(raw: string, places: Place[], files: ReadonlyMap<number, { id: string; ratio: number }> = new Map(), drawn: ReadonlyMap<number, { id: string; ratio: number }> = new Map()): { content: string; foldLocks: string[] } {
  const pics: GalleryPic[] = [];
  const used = new Set<number>();
  const own = replaceDrawings(raw.replace(/\u0002/g, ''), (d, k) => {
    const file = drawn.get(k);
    if (!file) return '';
    pics.push({ src: `file:${file.id}`, crop: wholeCrop(file.ratio), head: words(d.head) || 'Graphic', cap: words(d.cap) });
    return `\u0002${pics.length - 1}\u0002`;
  });
  const text = own.replace(PICTURE, (_, no: string, head?: string, cap?: string) => {
    const n = Number(no);
    const file = files.get(n);
    const p = places.find((x) => x.n === n);
    if (!file || !p || used.has(n)) return '';
    used.add(n);
    pics.push({ src: `file:${file.id}`, crop: wholeCrop(file.ratio), head: words(head), cap: `${words(cap)} (${p.label})`.trim() });
    return `\u0002${pics.length - 1}\u0002`;
  });
  // a slide alone is shown whole with its caption below, slides right after each other become one gallery
  const content = buildSummary(text, places, true)
    .content.replace(/(?:^[ \t]*\u0002\d+\u0002[ \t]*(?:\n\s*|(?![\s\S])))+/gm, (run) => {
      const list = [...run.matchAll(/\u0002(\d+)\u0002/g)].map((m) => pics[Number(m[1])]);
      const [p] = list;
      return `\n${list.length > 1 ? galleryMarkdown({ size: 'm', pics: list }) : `![${p.head || 'Slide'}](${p.src})${p.cap ? `\n\n*${p.cap}*` : ''}`}\n\n`;
    })
    .replace(/\n{3,}/g, '\n\n')
    .trim() + '\n';
  const seen = new Map<string, number>();
  const foldLocks: string[] = [];
  // the keys of HeadingFolds: level, words, and which one of the same name it is
  for (const h of headingsOf(content)) {
    const k = `H${h.level}:${h.text}`;
    const n = seen.get(k) ?? 0;
    seen.set(k, n + 1);
    if (h.level > 2 && /^(solution|lösung|solución|solution\b)/i.test(h.text)) foldLocks.push(`${k}:${n}`);
  }
  return { content, foldLocks };
}

const word = (s: string, or: string) => s.replace(/[^\p{L}\p{N} .:-]/gu, '').trim().slice(0, 40) || or;
/** no headings inside a problem: they would end the folded solution */
const flat = (s: string) => s.replace(HELD, '').replace(/^[ \t]*#{1,6}[ \t]+(.*)$/gm, '**$1**').replace(/[ \t]+$/gm, '').trim();

/** problems with their solution under a heading that starts folded (Item.foldLocks) and the source above it */
export function buildExercises(raw: string, places: Place[], count: number): { content: string; foldLocks: string[] } {
  const blocks = held(raw).split(/^##(?!#)[ \t]+/m).slice(1);
  const seen = new Map<string, number>();
  const out: string[] = [];
  const foldLocks: string[] = [];
  for (const b of blocks) {
    if (out.length >= count) break;
    const [head, ...body] = b.split('\n');
    const m = /^###(?!#)[ \t]+(.*)$/m.exec(body.join('\n'));
    if (!m) continue;
    const all = body.join('\n');
    const question = flat(all.slice(0, m.index));
    const solution = flat(all.slice(m.index + m[0].length));
    if (!question || !solution) continue;
    const sol = word(m[1].replace(HELD, ''), 'Solution');
    const k = seen.get(sol) ?? 0;
    seen.set(sol, k + 1);
    foldLocks.push(`H3:${sol}:${k}`);
    const links = linksFor(nums(b), places);
    out.push([`## ${word(head.replace(HELD, ''), `Problem ${out.length + 1}`)}`, question, links, `### ${sol}`, solution].filter(Boolean).join('\n\n'));
  }
  if (!out.length) throw new Error('Claude’s answer had no problems with solutions.');
  return { content: out.join('\n\n') + '\n', foldLocks };
}

/* ------------------------------------------------------------------ the note */

/** what the documents are called together: the lecture they are, else their names */
export function sourceName(d: Dataset, items: Item[]): string {
  if (items.length === 1) return bare(items[0].title);
  const lectures = items.map((i) => lectureOf(d, i.id));
  if (lectures[0] && lectures.every((l) => l?.id === lectures[0]!.id)) return lectures[0].title;
  if (items.length === 2) return `${bare(items[0].title)} and ${bare(items[1].title)}`;
  return `${bare(items[0]?.title ?? '')} and ${items.length - 1} more`;
}

export const madeTitle = (d: Dataset, kind: MadeKind, items: Item[]) => `${KIND_NAME[kind]}: ${sourceName(d, items)}`;

/** the note already written for exactly these documents */
export const madeFor = (d: Dataset, kind: MadeKind, ids: string[]) =>
  d.items.find((i) => i.made?.kind === kind && i.made.from.length === ids.length && ids.every((id) => i.made!.from.includes(id)));

/** adds the finished note beside its documents; `replace` = a note to write over (its old text goes to the Bin) */
export function addMade(d: Dataset, o: { id: string; kind: MadeKind; from: string[]; content: string; foldLocks: string[]; replace?: string; now?: number; title?: string; folderId?: string }): { data: Dataset; id: string } {
  const now = o.now ?? Date.now();
  const sources = o.from.map((id) => d.items.find((i) => i.id === id)).filter((i): i is Item => !!i);
  const made = { kind: o.kind, from: o.from, at: now };
  const patch = { content: o.content, foldLocks: o.foldLocks.length ? o.foldLocks : undefined, made, updatedAt: now };
  const old = d.items.find((i) => i.id === o.replace);
  if (old) {
    const copy = { ...old, id: `${o.id}_old`, made: undefined };
    const next = binEntries({ ...d, items: [...d.items, copy] }, { items: [copy.id], folders: [] }).data;
    return { data: { ...next, items: next.items.map((i) => (i.id === old.id ? { ...i, ...patch } : i)) }, id: old.id };
  }
  const notes = sources.length > 0 && sources.every((i) => i.space === 'pages');
  const title = o.title ?? madeTitle(d, o.kind, sources);
  const taken = new Set(d.items.map((i) => i.title));
  let name = title;
  for (let n = 2; taken.has(name); n++) name = `${title} (${n})`;
  const item: Item = { id: o.id, kind: 'note', title: name, folderId: notes ? sources[0].folderId : (d.folders.some((f) => f.id === o.folderId) ? o.folderId! : commonFolder(d, sources)), createdAt: now, ...(notes ? { space: 'pages' as const } : {}), ...patch };
  return { data: { ...d, items: [...d.items.filter((i) => i.id !== o.id), item] }, id: o.id };
}

/** a note that grows with every lecture (look-up sheet, glossary): made once in the project's folder, then only its text changes */
export function addGrown(d: Dataset, o: { id: string; kind: MadeKind; from: string[]; content: string; title: string; folderId?: string; now?: number }): Dataset {
  const now = o.now ?? Date.now();
  const old = d.items.find((i) => i.id === o.id);
  const made = { kind: o.kind, from: [...new Set([...(old?.made?.from ?? []), ...o.from])], at: now };
  if (old) return { ...d, items: d.items.map((i) => (i.id === o.id ? { ...i, content: o.content, made, updatedAt: now } : i)) };
  return { ...d, items: [...d.items, { id: o.id, kind: 'note', title: o.title, folderId: d.folders.some((f) => f.id === o.folderId) ? o.folderId! : null, createdAt: now, updatedAt: now, content: o.content, made }] };
}
