/*
 * The pure part of the PDF workspace (views/PdfView.tsx, components/pdf/*): text rectangles, folding the document,
 * grouping cards, links, and the workspace as Markdown. Tested in tests/pdfWorkspace.test.ts.
 *
 * Folding ("squeeze"): a place in the document is one number g = (page − 1) + how far down the page (0..1). A fold is
 * a range [from, to] that is hidden; what is left is shown as slices of pages with a crease between them.
 */
import type { Excerpt, InkStroke, Item, LinkEnd, PageRect, PdfMark, WsGroup, WsLink } from '../types';

/** the workspace canvas (px at 100 %) and the default card width */
export const WS_W = 4000;
export const WS_H = 6000;
export const CARD_W = 240;
export const MIN_W = 150;
export const MAX_W = 720;
export const MARK_COLORS = ['#ffe14d', '#7ef0a8', '#7cc8ff', '#ff9ccf'];
export const CARD_COLORS = ['#ffe9a8', '#c9f2d6', '#cfe6ff', '#ffd6e8', '#e4dcff', '#ffffff'];
export const LINK_COLORS = ['#7c5cf0', '#d6453d', '#2f6fdb', '#2b9a66', '#e08a1e'];
/** the pale card colour that goes with a highlighter colour */
export const cardColorOf = (mark: string) => CARD_COLORS[Math.max(0, MARK_COLORS.indexOf(mark))] ?? CARD_COLORS[0];

const r4 = (n: number) => Math.round(n * 1e4) / 1e4;
const clamp = (n: number, a: number, b: number) => Math.max(a, Math.min(b, n));

/* ---------------------------------------------------------------- rectangles */
/** a selection's many small boxes (one per text run, often doubled) → one box per line */
export function lineRects(rects: PageRect[]): PageRect[] {
  const out: PageRect[] = [];
  for (const r of rects.filter((x) => x[2] > 0.0005 && x[3] > 0.0005).sort((a, b) => a[1] + a[3] / 2 - (b[1] + b[3] / 2) || a[0] - b[0])) {
    const hit = out.find((o) => {
      const overlap = Math.min(o[1] + o[3], r[1] + r[3]) - Math.max(o[1], r[1]);
      // the same line, and not across a wide gap (two columns stay two boxes)
      return overlap > 0.5 * Math.min(o[3], r[3]) && r[0] <= o[0] + o[2] + 0.05 && r[0] + r[2] >= o[0] - 0.05;
    });
    if (!hit) out.push([...r]);
    else {
      const x2 = Math.max(hit[0] + hit[2], r[0] + r[2]), y2 = Math.max(hit[1] + hit[3], r[1] + r[3]);
      hit[0] = Math.min(hit[0], r[0]);
      hit[1] = Math.min(hit[1], r[1]);
      hit[2] = x2 - hit[0];
      hit[3] = y2 - hit[1];
    }
  }
  return out.map((r) => r.map(r4) as PageRect);
}

export const inRects = (rects: PageRect[] | undefined, x: number, y: number, pad = 0.004) =>
  !!rects?.some((r) => x >= r[0] - pad && x <= r[0] + r[2] + pad && y >= r[1] - pad && y <= r[1] + r[3] + pad);

/** a line drawn around something (page fractions) → the rectangle reaching exactly as far as the line does up, down, left
 *  and right. `from` / `to` = the line and its place on that rectangle, for the morph */
export function cutShape(line: [number, number][]): { rect: PageRect; from: [number, number][]; to: [number, number][] } | null {
  if (line.length < 3) return null;
  const xs = line.map((p) => p[0]), ys = line.map((p) => p[1]);
  const x0 = Math.min(...xs), y0 = Math.min(...ys), w = Math.max(...xs) - x0, h = Math.max(...ys) - y0;
  if (w < 0.015 || h < 0.008) return null;
  // evenly spaced points of the closed line, the box around it being −1 … 1
  const pts = [...line, line[0]].map(([x, y]) => [((x - x0) / w) * 2 - 1, ((y - y0) / h) * 2 - 1]);
  const seg = pts.slice(1).map((p, i) => Math.hypot(p[0] - pts[i][0], p[1] - pts[i][1]));
  const total = seg.reduce((a, b) => a + b, 0);
  const N = 72;
  const even: [number, number][] = [];
  for (let i = 0, k = 0, done = 0; i < N; i++) {
    const at = (total * i) / N;
    while (k < seg.length - 1 && done + seg[k] < at) done += seg[k++];
    const t = seg[k] ? (at - done) / seg[k] : 0;
    even.push([pts[k][0] + (pts[k + 1][0] - pts[k][0]) * t, pts[k][1] + (pts[k + 1][1] - pts[k][1]) * t]);
  }
  const out = ([x, y]: [number, number]): [number, number] => [x0 + ((x + 1) / 2) * w, y0 + ((y + 1) / 2) * h];
  const onto = ([x, y]: [number, number]): [number, number] => {
    const d = Math.max(Math.abs(x), Math.abs(y)) || 1e-6;
    return [x / d, y / d];
  };
  return { rect: [x0, y0, w, h].map(r4) as PageRect, from: even.map(out), to: even.map((p) => out(onto(p))) };
}

/* ---------------------------------------------------------------- folding */
export type Fold = [number, number];
export type Row = { kind: 'slice'; key: string; page: number; y0: number; y1: number; sq?: boolean } | { kind: 'fold'; key: string; from: number; to: number };

/** sorted, merged, inside the document, tiny ones dropped */
export function cleanFolds(folds: Fold[], pages: number): Fold[] {
  const out: Fold[] = [];
  for (const [a0, b0] of folds.map(([a, b]) => (a < b ? [a, b] : [b, a])).sort((x, y) => x[0] - y[0])) {
    const a = clamp(a0, 0, pages), b = clamp(b0, 0, pages);
    if (b - a < 0.02) continue;
    const l = out[out.length - 1];
    if (l && a <= l[1] + 0.005) l[1] = Math.max(l[1], b);
    else out.push([a, b]);
  }
  return out;
}

/** hide everything but these places (each with `pad` pages around it, so there is context) */
export function foldsAround(keep: Fold[], pages: number, pad = 0.035): Fold[] {
  const near = keep
    .map(([a, b]) => {
      // the context never runs over onto the next page
      const pa = Math.floor(a), pb = Math.min(pages - 1, Math.max(pa, Math.ceil(b) - 1));
      return [Math.max(pa, a - pad), Math.min(pb + 1, b + pad)] as Fold;
    })
    .sort((x, y) => x[0] - y[0]);
  const out: Fold[] = [];
  let at = 0;
  for (const [a, b] of near) {
    if (a > at) out.push([at, a]);
    at = Math.max(at, b);
  }
  if (at < pages) out.push([at, pages]);
  // a gap smaller than a few lines isn't worth a crease
  return cleanFolds(out.filter(([a, b]) => b - a > 0.05), pages);
}

/** what the document shows: page slices and creases. `sq` = a range being squeezed right now (still shown) */
export function rowsOf(pages: number, folds: Fold[], sq?: Fold | null): Row[] {
  const list = cleanFolds(folds, pages);
  const rows: Row[] = [];
  const cuts = (a: number, b: number, squeezed: boolean) => {
    for (let p = Math.floor(a); p < b; p++) {
      const y0 = Math.max(0, a - p), y1 = Math.min(1, b - p);
      if (y1 - y0 < 0.002) continue;
      const nth = rows.filter((r) => r.kind === 'slice' && r.page === p + 1).length;
      rows.push({ kind: 'slice', key: `p${p + 1}-${nth}`, page: p + 1, y0, y1, ...(squeezed ? { sq: true } : {}) });
    }
  };
  const span = (a: number, b: number) => {
    if (!sq || sq[1] <= a || sq[0] >= b) return cuts(a, b, false);
    cuts(a, Math.max(a, sq[0]), false);
    cuts(Math.max(a, sq[0]), Math.min(b, sq[1]), true);
    cuts(Math.min(b, sq[1]), b, false);
  };
  let at = 0;
  for (const [a, b] of list) {
    if (a > at) span(at, a);
    rows.push({ kind: 'fold', key: `f${r4(a)}`, from: a, to: b });
    at = b;
  }
  if (at < pages) span(at, pages);
  return rows;
}

/** "3 pages" / "half a page" on a crease */
export function foldLabel([a, b]: Fold): string {
  const n = b - a;
  if (n < 0.3) return 'a few lines';
  if (n < 0.75) return 'half a page';
  if (n < 1.25) return '1 page';
  return `${Math.round(n)} pages`;
}

/** everything marked in a PDF, as ranges for foldsAround */
export function annotatedRanges(doc: Pick<Item, 'marks' | 'ink' | 'comments'>, spots: { page: number; rects?: PageRect[]; y?: number }[]): Fold[] {
  const out: Fold[] = [];
  const add = (page: number, rects?: PageRect[], y?: number) => {
    if (rects?.length) out.push([page - 1 + Math.max(0, Math.min(...rects.map((r) => r[1]))), page - 1 + Math.min(1, Math.max(...rects.map((r) => r[1] + r[3])))]);
    else if (y !== undefined) out.push([page - 1 + y, page - 1 + Math.min(1, y + 0.01)]);
  };
  for (const m of doc.marks ?? []) add(m.page, m.rects);
  for (const c of doc.comments ?? []) {
    if (c.resolved) continue;
    if (c.page) add(c.page, c.rects);
    for (const s of c.spots ?? []) add(s.page, s.rects);
  }
  for (const s of spots) add(s.page, s.rects, s.y);
  for (const [p, strokes] of Object.entries(doc.ink ?? {}))
    for (const s of strokes) {
      const ys = s.pts.map((q) => clamp(q[1], 0, 1));
      if (ys.length) out.push([Number(p) - 1 + Math.min(...ys), Number(p) - 1 + Math.max(...ys)]);
    }
  return out;
}

/* ---------------------------------------------------------------- cards and groups */
export interface Board {
  excerpts: Excerpt[];
  groups: WsGroup[];
  links: WsLink[];
}
export const boardOf = (i: Pick<Item, 'excerpts' | 'wsGroups' | 'wsLinks'>): Board => ({ excerpts: i.excerpts ?? [], groups: i.wsGroups ?? [], links: i.wsLinks ?? [] });
export const boardPatch = (b: Board) => ({ excerpts: b.excerpts, wsGroups: b.groups, wsLinks: b.links });

export const membersOf = (excerpts: Excerpt[], group: string) => excerpts.filter((e) => e.group === group).sort((a, b) => a.y - b.y || a.createdAt - b.createdAt);

const free = (e: Excerpt, x: number, y: number): Excerpt => {
  const { group: _g, ...rest } = e;
  return { ...rest, x, y };
};

/** groups of one dissolve, links to things that are gone go, places in a group count 0, 1, 2 … */
export function tidyBoard(b: Board): Board {
  let excerpts = b.excerpts;
  const groups = b.groups.filter((g) => {
    const m = membersOf(excerpts, g.id);
    if (m.length > 1) {
      const at = new Map(m.map((e, i) => [e.id, i]));
      excerpts = excerpts.map((e) => (at.has(e.id) && e.y !== at.get(e.id) ? { ...e, y: at.get(e.id)! } : e));
      return true;
    }
    if (m.length) excerpts = excerpts.map((e) => (e.id === m[0].id ? free(e, g.x, g.y) : e));
    return false;
  });
  const known = new Set(groups.map((g) => g.id));
  // a group that is missing (e.g. after a merge): its cards become free ones below each other
  excerpts = excerpts.map((e, i) => (e.group && !known.has(e.group) ? free(e, 24, 24 + i * 130) : e));
  const ids = new Set(excerpts.map((e) => e.id));
  const links = b.links.filter((l) => [l.a, l.b].every((n) => !('card' in n) || ids.has(n.card)));
  return { excerpts, groups, links };
}

/** put cards down: free at (x, y), or stuck above / below another card (which makes or joins a group) */
export function dropCard(b: Board, id: string, x: number, y: number, to?: { card: string; place: 'before' | 'after' } | null, newId: () => string = () => `g${id}`): Board {
  const card = b.excerpts.find((e) => e.id === id);
  if (!card) return b;
  if (!to || to.card === id) return tidyBoard({ ...b, excerpts: b.excerpts.map((e) => (e.id === id ? free(e, x, y) : e)) });
  const target = b.excerpts.find((e) => e.id === to.card);
  if (!target) return b;
  let { groups, excerpts } = b;
  let gid = target.group;
  if (!gid) {
    gid = newId();
    groups = [...groups, { id: gid, x: target.x, y: target.y }];
    excerpts = excerpts.map((e) => (e.id === target.id ? { ...e, group: gid, y: 0 } : e));
  }
  const at = excerpts.find((e) => e.id === target.id)!.y + (to.place === 'after' ? 0.5 : -0.5);
  excerpts = excerpts.map((e) => (e.id === id ? { ...e, group: gid, y: at } : e));
  return tidyBoard({ ...b, groups, excerpts });
}

/** several free or grouped cards → one group where the topmost was */
export function groupCards(b: Board, ids: string[], newId: string, at: { x: number; y: number }): Board {
  if (ids.length < 2) return b;
  const n = new Map(ids.map((id, i) => [id, i]));
  return tidyBoard({
    ...b,
    groups: [...b.groups, { id: newId, ...at }],
    excerpts: b.excerpts.map((e) => (n.has(e.id) ? { ...e, group: newId, y: n.get(e.id)! } : e)),
  });
}

/** take a group apart: its cards stay where they are on screen (`heights` = measured card heights) */
export function ungroup(b: Board, gid: string, heights: Record<string, number>): Board {
  const g = b.groups.find((x) => x.id === gid);
  if (!g) return b;
  let y = g.y;
  const pos = new Map<string, number>();
  for (const e of membersOf(b.excerpts, gid)) {
    pos.set(e.id, y);
    y += (heights[e.id] ?? 110) + 16;
  }
  return tidyBoard({ ...b, groups: b.groups.filter((x) => x.id !== gid), excerpts: b.excerpts.map((e) => (pos.has(e.id) ? free(e, g.x, pos.get(e.id)!) : e)) });
}

export const removeCards = (b: Board, ids: string[]): Board => tidyBoard({ ...b, excerpts: b.excerpts.filter((e) => !ids.includes(e.id)) });

/* ---------------------------------------------------------------- copy and paste */
/** cards on the clipboard with their groups, the links between them (and to passages) and drawing */
export interface Clip {
  /** the PDF the workspace belongs to: passages without a `doc` are on it */
  home: string;
  board: Board;
  ink: InkStroke[];
}
export function copyCards(b: Board, home: string, ids: string[], ink: InkStroke[] = []): Clip {
  const has = new Set(ids);
  const left = b.excerpts.filter((e) => has.has(e.id));
  // what is left of a group when only a part of it is copied: two cards still are one
  const groups = b.groups.filter((g) => left.filter((e) => e.group === g.id).length > 1);
  const links = b.links.filter((l) => [l.a, l.b].every((n) => !('card' in n) || has.has(n.card)) && [l.a, l.b].some((n) => 'card' in n));
  // a card without its group: where the group was
  const excerpts = left.map((e) => (e.group && !groups.some((g) => g.id === e.group) ? free(e, b.groups.find((g) => g.id === e.group)?.x ?? 0, b.groups.find((g) => g.id === e.group)?.y ?? 0) : e));
  return { home, board: { excerpts, groups, links }, ink };
}
/** the copied things as new ones: at a point (their top left corner), else a little beside the originals */
export function pasteCards(c: Clip, home: string, newId: (kind: 'x' | 'g' | 'l') => string, at?: { x: number; y: number }, now = Date.now()): { board: Board; ink: InkStroke[] } {
  const { excerpts, groups, links } = c.board;
  const spots = [...groups, ...excerpts.filter((e) => !e.group)];
  const inkX = c.ink.flatMap((s) => s.pts.map((p) => p[0] * WS_W)), inkY = c.ink.flatMap((s) => s.pts.map((p) => p[1] * WS_H));
  const x0 = Math.min(...spots.map((s) => s.x), ...inkX), y0 = Math.min(...spots.map((s) => s.y), ...inkY);
  const dx = at ? Math.max(0, at.x) - x0 : 26, dy = at ? Math.max(0, at.y) - y0 : 26;
  const ids = new Map([...excerpts.map((e) => [e.id, newId('x')] as const), ...groups.map((g) => [g.id, newId('g')] as const)]);
  const docOf = (doc?: string) => ((doc ?? c.home) === home ? undefined : (doc ?? c.home));
  const place = (p: { x: number; y: number }) => ({ x: Math.round(clamp(p.x + dx, 0, WS_W - 60)), y: Math.round(clamp(p.y + dy, 0, WS_H - 60)) });
  const end = (n: LinkEnd): LinkEnd => ('card' in n ? { card: ids.get(n.card)! } : { ...n, doc: docOf(n.doc) });
  return {
    board: {
      excerpts: excerpts.map((e, i) => ({ ...e, id: ids.get(e.id)!, ...(e.group ? { group: ids.get(e.group)! } : place(e)), ...(e.page ? { doc: docOf(e.doc) } : {}), createdAt: now + i })),
      groups: groups.map((g) => ({ ...g, id: ids.get(g.id)!, ...place(g) })),
      links: links.map((l) => ({ ...l, id: newId('l'), a: end(l.a), b: end(l.b) })),
    },
    ink: moveStrokes(c.ink, c.ink.map((_, i) => i), dx, dy),
  };
}
/** copied cards as plain text, for other apps */
export const clipText = (c: Clip, title: (itemId: string) => string | undefined = () => undefined): string => {
  const inOrder = [...c.board.groups.flatMap((g) => membersOf(c.board.excerpts, g.id)), ...c.board.excerpts.filter((e) => !e.group).sort((a, b) => a.y - b.y || a.x - b.x)];
  return inOrder.map((e) => [e.kind === 'link' && e.url ? e.url : e.text || cardTitle(e, title), e.note].filter(Boolean).join('\n')).join('\n\n');
};

/** which drawn strokes lie on a box of the canvas (they move along with it) */
export function strokesIn(ink: InkStroke[], box: { x: number; y: number; w: number; h: number }): number[] {
  return ink
    .map((s, i) => {
      const xs = s.pts.map((p) => p[0] * WS_W), ys = s.pts.map((p) => p[1] * WS_H);
      const cx = (Math.min(...xs) + Math.max(...xs)) / 2, cy = (Math.min(...ys) + Math.max(...ys)) / 2;
      return cx >= box.x && cx <= box.x + box.w && cy >= box.y && cy <= box.y + box.h ? i : -1;
    })
    .filter((i) => i >= 0);
}
export const moveStrokes = (ink: InkStroke[], idx: number[], dx: number, dy: number): InkStroke[] =>
  !idx.length || (!dx && !dy) ? ink : ink.map((s, i) => (idx.includes(i) ? { ...s, pts: s.pts.map((p) => [p[0] + dx / WS_W, p[1] + dy / WS_H, p[2]] as [number, number, number]) } : s));

/* ---------------------------------------------------------------- links */
export const sameEnd = (a: LinkEnd, b: LinkEnd) =>
  'card' in a ? 'card' in b && a.card === b.card : !('card' in b) && a.doc === b.doc && a.page === b.page && Math.hypot(a.x - b.x, a.y - b.y) < 0.01;

export function addLink(b: Board, l: WsLink): Board {
  if (sameEnd(l.a, l.b)) return b;
  const dup = b.links.some((x) => (sameEnd(x.a, l.a) && sameEnd(x.b, l.b)) || (sameEnd(x.a, l.b) && sameEnd(x.b, l.a)));
  return dup ? b : { ...b, links: [...b.links, l] };
}

/** a web address typed or pasted; '' when it isn't one */
export function asUrl(s: string): string {
  const t = s.trim();
  if (/\s/.test(t) || !t) return '';
  const u = /^https?:\/\//i.test(t) ? t : /^[\w-]+(\.[\w-]+)+([/?#].*)?$/.test(t) ? `https://${t}` : '';
  try {
    return u && new URL(u).hostname.includes('.') ? new URL(u).href : '';
  } catch {
    return '';
  }
}
/** the id of a YouTube video in an address */
export const youtubeId = (url: string): string | null => /(?:youtube(?:-nocookie)?\.com\/(?:watch\?(?:[^#]*&)?v=|embed\/|shorts\/|live\/)|youtu\.be\/)([\w-]{11})(?![\w-])/.exec(url)?.[1] ?? null;
export const hostOf = (url: string) => {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
};

/* ---------------------------------------------------------------- as text */
const line = (s: string, max = 90) => {
  const t = s.replace(/\*\*|==|^#+ |`/gm, '').replace(/\s+/g, ' ').trim();
  return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t;
};

/** what a card says in one line (link labels, lists, the connector) */
export function cardTitle(e: Excerpt, title: (itemId: string) => string | undefined = () => undefined): string {
  if (e.kind === 'link') return e.itemId ? (title(e.itemId) ?? (e.text || 'a deleted document')) : e.text || hostOf(e.url ?? '');
  if (e.text) return line(e.text);
  if (e.note) return line(e.note);
  return e.kind === 'excerpt' ? `Cut-out${e.page ? ` from page ${e.page}` : ''}` : e.kind === 'image' ? 'Picture' : e.kind === 'media' ? 'Recording' : 'Empty note';
}

export function endLabel(n: LinkEnd, excerpts: Excerpt[], title: (itemId: string) => string | undefined = () => undefined): string {
  if ('card' in n) {
    const e = excerpts.find((x) => x.id === n.card);
    return e ? `“${cardTitle(e, title)}”` : 'a removed card';
  }
  return `${n.doc ? `${title(n.doc) ?? 'another PDF'}, ` : ''}p. ${n.page}${n.text ? ` “${line(n.text, 60)}”` : ''}`;
}

/** the workspace as a Markdown document: groups as sections, passages as quotes with their page, links at the end */
export function workspaceMarkdown(item: Pick<Item, 'title' | 'excerpts' | 'wsGroups' | 'wsLinks'>, title: (itemId: string) => string | undefined = () => undefined): string {
  const { excerpts, groups, links } = boardOf(item);
  const one = (e: Excerpt): string => {
    const from = e.page ? `${e.doc ? `${title(e.doc) ?? 'another PDF'}, ` : ''}p. ${e.page}` : '';
    const parts: string[] = [];
    if (e.kind === 'excerpt') {
      if (e.fileId) parts.push(`![${from || 'Cut-out'}](file:${e.fileId})`);
      if (e.text) parts.push(e.text.split('\n').map((l) => `> ${l}`).join('\n') + (from ? ` (${from})` : ''));
      else if (from) parts.push(`(${from})`);
    } else if (e.kind === 'image') parts.push(`![${e.text || 'Picture'}](file:${e.fileId})`);
    else if (e.kind === 'media') parts.push(`Recording: ${e.text || 'untitled'}`);
    else if (e.kind === 'link') parts.push(e.itemId ? `[[${title(e.itemId) ?? e.text}]]` : `[${e.text || hostOf(e.url ?? '')}](${e.url})`);
    else if (e.text.trim()) parts.push(e.text);
    if (e.note?.trim()) parts.push(e.note);
    return parts.join('\n\n');
  };
  const out = [`# ${item.title.replace(/\.pdf$/i, '')} — workspace`];
  // reading order: top to bottom, then left to right (cards less than a third of a card apart count as one row)
  const blocks = [
    ...groups.map((g) => ({ x: g.x, y: g.y, md: [`## ${g.title || 'Group'}`, ...membersOf(excerpts, g.id).map(one)].filter(Boolean).join('\n\n') })),
    ...excerpts.filter((e) => !e.group).map((e) => ({ x: e.x, y: e.y, md: one(e) })),
  ].sort((a, b) => (Math.abs(a.y - b.y) < 40 ? a.x - b.x : a.y - b.y));
  out.push(...blocks.map((b) => b.md).filter(Boolean));
  if (links.length) out.push(`## Links\n\n${links.map((l) => `- ${endLabel(l.a, excerpts, title)} → ${endLabel(l.b, excerpts, title)}${l.label ? `: ${l.label}` : ''}`).join('\n')}`);
  return out.join('\n\n') + '\n';
}

/** highlights in reading order */
export const marksInOrder = (marks: PdfMark[] = []) => [...marks].sort((a, b) => a.page - b.page || (a.rects[0]?.[1] ?? 0) - (b.rects[0]?.[1] ?? 0));
