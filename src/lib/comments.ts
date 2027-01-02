/*
 * Comments on notes and PDFs (Item.comments): pure helpers, shared by the app (components/Comments.tsx) and the
 * connector (mcp/server.ts).
 *
 * A comment on a note is anchored to the words it was made on (`quote`) plus a few characters before them (`prefix`),
 * so it survives edits elsewhere and nothing has to be written into the Markdown. Matching ignores whitespace, so the
 * read view, the Text editor and the Notes editor (which put different whitespace between blocks) all find the same
 * spot. A comment on a PDF remembers its page and the text rectangles (page coordinates 0..1), like an excerpt.
 *
 * Whether comments are shown is a switch per window: `ui['comments.show']` ('0' = hidden), see lib/windowUi.ts.
 */
import type { Item, NoteComment } from '../types';
import { parseVideo } from './video';
import { pinLabel, pinWhere } from './pins';

export const SHOW_KEY = 'comments.show';
export const RESOLVED_KEY = 'comments.resolved';
/** the comment history sidebar is open ('1'), in every document */
export const SIDE_KEY = 'comments.side';
/** Settings → Comments: ask before marking a comment done ('1' = ask) */
export const CONFIRM_KEY = 'comments.confirmResolve';
/** the confirmation is off for a new (empty) library; libraries that existed before the setting keep it on */
export function confirmDefault(ui: Record<string, string>, hasData: boolean): Record<string, string> {
  return CONFIRM_KEY in ui ? ui : { ...ui, [CONFIRM_KEY]: hasData ? '1' : '0' };
}
/** Settings → Comments: the history lists deleted comments with a restore button ('0' = not; they are kept either way) */
export const DELETED_KEY = 'comments.showDeleted';
export const showDeleted = (ui: Record<string, string>) => ui[DELETED_KEY] !== '0';
/** Settings → Comments: what hidden comments leave behind: '' small boxes at the edge, 'marks' a number beside their line, 'none' nothing */
export const HIDDEN_KEY = 'comments.hiddenLook';
export type HiddenLook = '' | 'marks' | 'none';
export const HIDDEN_LOOKS: [HiddenLook, string][] = [['', 'Small boxes'], ['marks', 'Numbers'], ['none', 'Nothing']];
export const hiddenLook = (ui: Record<string, string>): HiddenLook => (ui[HIDDEN_KEY] === 'marks' || ui[HIDDEN_KEY] === 'none' ? ui[HIDDEN_KEY] : '');
/** comments on (nearly) the same line share one mark; `y` = how far down it is. Comments whose words are gone come last */
export function markGroups(list: { id: string; y: number | null }[], near = 24): { y: number; ids: string[] }[] {
  const out: { y: number; ids: string[] }[] = [];
  for (const c of list.filter((x) => x.y !== null).sort((a, b) => a.y! - b.y!)) {
    const last = out[out.length - 1];
    if (last && c.y! - last.y < near) last.ids.push(c.id);
    else out.push({ y: c.y!, ids: [c.id] });
  }
  const lost = list.filter((x) => x.y === null).map((x) => x.id);
  if (lost.length) out.push({ y: (out[out.length - 1]?.y ?? 0) + 40, ids: lost });
  return out;
}
export const shown = (ui: Record<string, string>) => ui[SHOW_KEY] !== '0';
const PREFIX = 32;

export const strip = (s: string) => s.replace(/\s+/g, '');
/** what a comment block shows of its quote: one line, whitespace collapsed */
export const tidyQuote = (s: string) => s.replace(/\s+/g, ' ').trim();

/** the open (not resolved) comments of an item */
export const openComments = (item: Pick<Item, 'comments'>) => (item.comments ?? []).filter((c) => !c.resolved);

/**
 * Text of a page without whitespace, with where each character came from. `parts` are the page's text nodes in order;
 * `at[i]` = [part, offset in that part] of character i.
 */
export interface TextIndex {
  text: string;
  at: [number, number][];
}
export function indexParts(parts: string[]): TextIndex {
  let text = '';
  const at: [number, number][] = [];
  parts.forEach((p, n) => {
    for (let i = 0; i < p.length; i++) {
      if (/\s/.test(p[i])) continue;
      text += p[i];
      at.push([n, i]);
    }
  });
  return { text, at };
}

/** the anchor for characters [start, end) of an index (whitespace-free positions) */
export function anchorAt(ix: TextIndex, start: number): { prefix: string } {
  return { prefix: ix.text.slice(Math.max(0, start - PREFIX), start) };
}

/** how many characters at the end of a match b's end */
function commonTail(a: string, b: string) {
  let n = 0;
  while (n < a.length && n < b.length && a[a.length - 1 - n] === b[b.length - 1 - n]) n++;
  return n;
}

/**
 * Where a comment's quote is in a page's whitespace-free text: [start, end) or null when the words are gone. With
 * several matches, the one whose preceding text agrees best with the saved prefix wins (the first one on a tie).
 */
export function findQuote(text: string, c: Pick<NoteComment, 'quote' | 'prefix'> & { pic?: string; pin?: unknown }): [number, number] | null {
  // a comment on a picture or a spot has no words in the text
  if (c.pic || c.pin) return null;
  const q = strip(c.quote);
  if (!q) return null;
  let best: [number, number] | null = null;
  let bestScore = -1;
  const pre = strip(c.prefix ?? '');
  for (let i = text.indexOf(q); i >= 0; i = text.indexOf(q, i + 1)) {
    const score = pre ? commonTail(text.slice(Math.max(0, i - pre.length), i), pre) : 0;
    if (score > bestScore) {
      best = [i, i + q.length];
      bestScore = score;
      if (score === pre.length) break;
    }
  }
  return best;
}

/**
 * Lays comment blocks out in the margin without overlaps, each as close to its text as it can be: a crowd spreads
 * evenly around its words, up and down (stacking them only downwards put every further comment lower below its text).
 * The active one sits exactly beside its text; blocks above it move up and blocks below move down to make room. When
 * the ones above don't all fit under the top of the page, those next to it go below it instead of pushing it down.
 * `want` = top of its text (px), `h` = the block's height. Returns the tops, in the order given.
 */
export function layoutBlocks(blocks: { id: string; want: number; h: number }[], active: string | string[] | null, gap = 10): Record<string, number> {
  const order = blocks.map((b, i) => ({ ...b, i })).sort((a, b) => a.want - b.want || a.i - b.i);
  type B = (typeof order)[number];
  const top: Record<string, number> = {};
  /** blocks in order between two limits, each cluster around the middle of what its blocks want */
  const spread = (list: B[], from: number, to = Infinity) => {
    const cl: { bs: B[]; size: number; sum: number; y: number }[] = [];
    const place = (c: { size: number; sum: number; bs: B[] }) => Math.max(from, Math.min(c.sum / c.bs.length, to - c.size));
    for (const b of list) {
      let c = { bs: [b], size: b.h, sum: b.want, y: 0 };
      c.y = place(c);
      for (let p = cl[cl.length - 1]; p && p.y + p.size + gap > c.y; p = cl[cl.length - 1]) {
        cl.pop();
        const off = p.size + gap;
        c = { bs: [...p.bs, ...c.bs], size: off + c.size, sum: p.sum + c.sum - off * c.bs.length, y: 0 };
        c.y = place(c);
      }
      cl.push(c);
    }
    for (const c of cl) {
      let y = c.y;
      for (const b of c.bs) {
        top[b.id] = y;
        y += b.h + gap;
      }
    }
  };
  // several active ones (comments on the same words): the first sits level with its words, the others right below it
  const group = Array.isArray(active) ? active : active ? [active] : [];
  const k = order.findIndex((b) => b.id === group[0]);
  if (k < 0) {
    spread(order, 0);
    return top;
  }
  const main = order[k];
  top[main.id] = Math.max(0, main.want);
  let y = top[main.id] + main.h + gap;
  for (const id of group.slice(1)) {
    const b = order.find((x) => x.id === id);
    if (!b || b === main) continue;
    top[b.id] = y;
    y += b.h + gap;
  }
  const above = order.slice(0, k).filter((b) => !group.includes(b.id));
  const below = order.slice(k + 1).filter((b) => !group.includes(b.id));
  const limit = top[main.id] - gap;
  let used = 0;
  let fits = 0;
  while (fits < above.length && used + above[fits].h <= limit) used += above[fits++].h + gap;
  spread(above.slice(0, fits), 0, limit);
  spread([...above.slice(fits), ...below], y);
  return top;
}

/**
 * The key a picture comment keeps (`NoteComment.pic`) for a picture's own source ('file:<id>', a URL, a data: URL):
 * short sources as they are, long ones (data: URLs) as a hash.
 */
export function picKey(src: string): string {
  if (src.length <= 300) return src;
  let h = 5381;
  for (let i = 0; i < src.length; i++) h = ((h << 5) + h + src.charCodeAt(i)) | 0;
  return `h:${(h >>> 0).toString(36)}:${src.length}`;
}
/** how lists and exports name what a comment is on: “the words”, [picture “Name”] or [pin on page 3, …] (the page it
 *  is on now when the document is passed) */
export const onWhat = (c: Pick<NoteComment, 'quote' | 'pic' | 'pin' | 'sheet'>, item?: Pick<Item, 'kind' | 'sheets'>) =>
  c.pin ? `[pin on ${(item ? pinLabel(item, c) : c.quote).toLowerCase()}, ${pinWhere(c.pin)}]` : c.pic ? `[picture${c.quote && c.quote !== 'Picture' ? ` “${tidyQuote(c.quote)}”` : ''}]` : `“${tidyQuote(c.quote)}”`;
/** what a picture comment shows as its quote: the picture's header / alt text, else "Picture" */
export const picLabel = (name: string | undefined | null) => (name ?? '').replace(/\s+/g, ' ').trim().slice(0, 80) || 'Picture';

/**
 * Answers about a picture saved before picture comments existed were kept as a document question (`Item.asks`, quote
 * "Picture “Name”" or "A picture"). They become comments beside their picture: the picture whose header / alt text is
 * that name, or the note's only picture for "A picture". Ones whose picture can't be told apart stay as they are.
 * Deterministic (comment id from the question's id), so every device converts them the same way.
 */
export function migratePictureAsks(item: Item): Item {
  const asks = item.asks ?? [];
  if (!asks.length || !item.content) return item;
  const old = asks.filter((a) => a.quote && /^(Picture “.*”|A picture)$/s.test(a.quote));
  if (!old.length) return item;
  // every picture of the note in order: text pictures ![alt|width](src) and gallery lines ![Header](src "crop") Caption
  const pics: { name: string; src: string }[] = [];
  for (const m of item.content.matchAll(/!\[([^\]]*)\]\(\s*<?([^)\s>]+)>?(?:\s+"([^"]*)")?\s*\)/g))
    if (!parseVideo(m[2], m[3])) pics.push({ name: m[1].replace(/\|\s*\d+\s*$/, '').trim(), src: m[2] });
  if (!pics.length) return item;
  const moved: string[] = [];
  const made: NoteComment[] = [];
  for (const a of old) {
    const name = /^Picture “(.*)”$/s.exec(a.quote!)?.[1]?.trim();
    const hits = name ? pics.filter((p) => p.name === name) : pics.length === 1 ? pics : [];
    if (!hits.length || new Set(hits.map((h) => h.src)).size > 1) continue;
    const pic = picKey(hits[0].src);
    const n = pics.filter((p) => picKey(p.src) === pic).indexOf(hits[0]);
    const id = `cm-${a.id}`;
    if (!(item.comments ?? []).some((c) => c.id === id))
      made.push({ id, quote: picLabel(name), pic, ...(n > 0 ? { picN: n } : {}), text: a.a, ai: { q: a.q, ...(a.short ? { short: true } : {}) }, createdAt: a.at });
    moved.push(a.id);
  }
  if (!moved.length) return item;
  return { ...item, asks: asks.filter((a) => !moved.includes(a.id)), comments: [...(item.comments ?? []), ...made] };
}

/** short "when" for a block: just now · 5 min · 3 h · 12 Mar */
export function whenLabel(t: number, now = Date.now()): string {
  const s = Math.max(0, now - t) / 1000;
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
}

/* ---------------------------------------------------------------- changes (app + connector) */

type WithComments = { items: Item[] };
const onItem = <D extends WithComments>(d: D, itemId: string, fn: (l: NoteComment[]) => NoteComment[]): D => ({
  ...d,
  items: d.items.map((i) => {
    if (i.id !== itemId) return i;
    const next = fn(i.comments ?? []);
    return { ...i, comments: next.length ? next : undefined };
  }),
});
export const addComment = <D extends WithComments>(d: D, itemId: string, c: NoteComment) => onItem(d, itemId, (l) => [...l, c]);
export const patchComment = <D extends WithComments>(d: D, itemId: string, id: string, patch: Partial<NoteComment>) =>
  onItem(d, itemId, (l) => l.map((c) => (c.id === id ? { ...c, ...patch, updatedAt: Date.now() } : c)));
/** mark done / reopen, keeping the times for the history */
export const resolveComment = <D extends WithComments>(d: D, itemId: string, id: string, done: boolean, now = Date.now()) =>
  onItem(d, itemId, (l) => l.map((c) => (c.id !== id ? c : done ? { ...c, resolved: true, resolvedAt: now } : { ...c, resolved: undefined, reopenedAt: now })));

/** every comment of a document for the history: newest first, with what happened when (deleted ones too, if asked) */
export function historyOf(
  item: Pick<Item, 'comments' | 'deletedComments'>,
  deleted = false,
): { c: NoteComment; deleted: boolean; events: { at: number; what: string }[] }[] {
  const all = [...(item.comments ?? []).map((c) => ({ c, deleted: false })), ...(deleted ? (item.deletedComments ?? []) : []).map((c) => ({ c, deleted: true }))];
  return all
    .map(({ c, deleted }) => {
      const events = [{ at: c.createdAt, what: 'Added' }];
      if (c.updatedAt && c.updatedAt - c.createdAt > 60_000) events.push({ at: c.updatedAt, what: 'Edited' });
      if (c.resolvedAt) events.push({ at: c.resolvedAt, what: 'Marked done' });
      if (c.reopenedAt) events.push({ at: c.reopenedAt, what: 'Reopened' });
      if (c.restoredAt) events.push({ at: c.restoredAt, what: 'Restored' });
      if (c.deletedAt) events.push({ at: c.deletedAt, what: 'Deleted' });
      events.sort((a, b) => a.at - b.at);
      return { c, deleted, events };
    })
    .sort((a, b) => b.events[b.events.length - 1].at - a.events[a.events.length - 1].at);
}

/**
 * Delete a comment. One with text is kept in `Item.deletedComments` (for the history's restore button, whether or not
 * the history shows deleted ones right now); an empty one (a new comment left without text) just goes.
 */
export function removeComment<D extends WithComments>(d: D, itemId: string, id: string, now = Date.now()): D {
  const c = d.items.find((i) => i.id === itemId)?.comments?.find((x) => x.id === id);
  const next = onItem(d, itemId, (l) => l.filter((x) => x.id !== id));
  if (!c || !c.text.trim()) return next;
  return {
    ...next,
    items: next.items.map((i) => (i.id !== itemId ? i : { ...i, deletedComments: [...(i.deletedComments ?? []).filter((x) => x.id !== id), { ...c, deletedAt: now }] })),
  };
}
/** a deleted comment back beside the text */
export function restoreComment<D extends WithComments>(d: D, itemId: string, id: string, now = Date.now()): D {
  const c = d.items.find((i) => i.id === itemId)?.deletedComments?.find((x) => x.id === id);
  if (!c) return d;
  const { deletedAt: _gone, ...back } = c;
  void _gone;
  const next = {
    ...d,
    items: d.items.map((i) => {
      if (i.id !== itemId) return i;
      const rest = (i.deletedComments ?? []).filter((x) => x.id !== id);
      return { ...i, deletedComments: rest.length ? rest : undefined };
    }),
  };
  return onItem(next, itemId, (l) => [...l.filter((x) => x.id !== id), { ...back, restoredAt: now }]);
}

/**
 * The comments that share words with comment `id` (it first): on a note the words overlap (ranges given by `span`,
 * whitespace-free offsets), on a PDF a rectangle on the same page overlaps. They show together.
 */
export function together(list: NoteComment[], id: string, span?: (c: NoteComment) => [number, number] | null): string[] {
  const c = list.find((x) => x.id === id);
  if (!c) return [id];
  const hit = (x: NoteComment) => {
    if (c.pin || x.pin) return false;
    if (c.pic || x.pic) return c.pic === x.pic && (c.picN ?? 0) === (x.picN ?? 0);
    if (c.rects && x.rects) return x.page === c.page && x.rects.some((a) => c.rects!.some((b) => a[0] < b[0] + b[2] && b[0] < a[0] + a[2] && a[1] < b[1] + b[3] && b[1] < a[1] + a[3]));
    const [p, q] = [span?.(c), span?.(x)];
    if (p && q) return p[0] < q[1] && q[0] < p[1];
    return strip(x.quote) === strip(c.quote) && strip(x.prefix ?? '') === strip(c.prefix ?? '');
  };
  return [id, ...list.filter((x) => x.id !== id && hit(x)).map((x) => x.id)];
}

/* ---------------------------------------------------------------- export (with the document) */

const fmtTime = (t: number) => new Date(t).toISOString().slice(0, 16).replace('T', ' ');
const sorted = (item: Pick<Item, 'comments'>) => [...(item.comments ?? [])].sort((a, b) => (a.page ?? 0) - (b.page ?? 0) || a.createdAt - b.createdAt);

/** what a comment says, for lists and exports: a question to Claude reads "Asked Claude: … — answer" */
export const commentBody = (c: Pick<NoteComment, 'text' | 'ai'>) =>
  c.ai ? [`Asked Claude: ${c.ai.q} — ${c.text}`, ...(c.ai.more ?? []).map((t) => `Follow-up: ${t.q} — ${t.a}`)].join('\n') : c.text;

/** a "Comments" section for the end of an exported note (Markdown): open ones and done ones, with their times */
export function commentsMarkdown(item: Pick<Item, 'comments'>): string {
  const list = sorted(item);
  if (!list.length) return '';
  const esc = (s: string) => s.replace(/\n+/g, ' ');
  const rows = list.map((c) => {
    const when = `added ${fmtTime(c.createdAt)}${c.resolved && c.resolvedAt ? `, done ${fmtTime(c.resolvedAt)}` : ''}`;
    return `- ${c.resolved ? '~~' : ''}${esc(onWhat(c))}${c.page ? ` (p. ${c.page})` : ''}: ${esc(commentBody(c))}${c.resolved ? '~~ ✓' : ''} *(${when})*`;
  });
  return `\n---\n\n## Comments\n\n${rows.join('\n')}\n`;
}

/** the same as plain text */
export function commentsText(item: Pick<Item, 'comments'>): string {
  const list = sorted(item);
  if (!list.length) return '';
  const rows = list.map((c) => `• ${onWhat(c)}${c.page ? ` (p. ${c.page})` : ''}: ${commentBody(c).replace(/\n+/g, ' ')}${c.resolved ? ' [done]' : ''} (added ${fmtTime(c.createdAt)}${c.resolvedAt && c.resolved ? `, done ${fmtTime(c.resolvedAt)}` : ''})`);
  return `\n————————————\nComments\n\n${rows.join('\n')}\n`;
}

/** a box behind commented words (px) */
export type Row = { l: number; t: number; r: number; b: number };
/**
 * The boxes of a comment's words (pieces of text and formulas, in reading order) as one even box per row: pieces of the
 * same line that are beside each other become one, as tall as the tallest. `line` = the paragraph, list item … they are in.
 */
export function bandRows(parts: (Row & { line?: unknown })[]): Row[] {
  const rows: (Row & { line?: unknown })[] = [];
  for (const p of parts) {
    const c = rows[rows.length - 1];
    const over = c ? Math.min(c.b, p.b) - Math.max(c.t, p.t) : 0;
    if (c && c.line === p.line && over > Math.min(c.b - c.t, p.b - p.t) / 2) {
      c.l = Math.min(c.l, p.l);
      c.r = Math.max(c.r, p.r);
      c.t = Math.min(c.t, p.t);
      c.b = Math.max(c.b, p.b);
    } else rows.push({ ...p });
  }
  // tight lines: a row starts below the line under the one above it
  return rows.map(({ l, t, r, b }, i) => {
    const up = rows[i - 1];
    return { l, t: up && up.b <= b && up.b + 3 > t && up.l < r && up.r > l ? Math.min(up.b + 3, b) : t, r, b };
  });
}
