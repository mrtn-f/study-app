/*
 * A PDF's workspace as something that can be printed (PDF export, lib/pdfExport.ts): what each card says, how high it is,
 * which PDF page a card belongs to, and how the cards of one page are put on paper. Pure, tested in tests/pdfExport.test.ts.
 *
 * A block = a free card, a group of cards, or a drawing on its own; drawing on or beside a card belongs to its block.
 * All sizes are canvas px, y downwards (lib/pdfWorkspace.ts).
 */
import type { Excerpt, InkStroke, Item, LinkEnd } from '../types';
import { boardOf, CARD_W, hostOf, membersOf, WS_H, WS_W } from './pdfWorkspace';

export interface Run {
  s: string;
  bold?: boolean;
}
/** the width of some text at 1 px font size */
export type Measure = (s: string, bold: boolean) => number;

export interface TextPart {
  kind: 'text';
  y: number;
  h: number;
  lines: Run[][];
  size: number;
  lead: number;
  /** a quote has a bar beside it, small text is paler */
  look: 'quote' | 'text' | 'small';
}
export interface PicPart {
  kind: 'pic';
  y: number;
  h: number;
  fileId: string;
}
export interface PrintCard {
  e: Excerpt;
  /** inside its block */
  x: number;
  y: number;
  w: number;
  h: number;
  parts: (TextPart | PicPart)[];
}
export interface Block {
  id: string;
  /** a group's name; undefined = no group */
  title?: string;
  /** the block's own box (cards), and the space it takes with the drawing on it */
  x: number;
  y: number;
  w: number;
  h: number;
  cards: PrintCard[];
  ink: InkStroke[];
}

export const PAD_X = 12;
export const PAD_Y = 10;
const GROUP_HEAD = 30;
const GROUP_PAD = 8;

/* ---------------------------------------------------------------- words */
const TEX: Record<string, string> = { alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', epsilon: 'ε', varepsilon: 'ε', zeta: 'ζ', eta: 'η', theta: 'θ', lambda: 'λ', mu: 'μ', nu: 'ν', xi: 'ξ', pi: 'π', rho: 'ρ', sigma: 'σ', tau: 'τ', phi: 'φ', varphi: 'φ', chi: 'χ', psi: 'ψ', omega: 'ω', Gamma: 'Γ', Delta: 'Δ', Theta: 'Θ', Lambda: 'Λ', Pi: 'Π', Sigma: 'Σ', Phi: 'Φ', Psi: 'Ψ', Omega: 'Ω', cdot: '·', times: '×', to: '→', rightarrow: '→', leftarrow: '←', Rightarrow: '⇒', Leftrightarrow: '⇔', leq: '≤', le: '≤', geq: '≥', ge: '≥', neq: '≠', ne: '≠', approx: '≈', infty: '∞', sum: '∑', prod: '∏', int: '∫', partial: '∂', nabla: '∇', in: '∈', notin: '∉', subset: '⊂', cup: '∪', cap: '∩', forall: '∀', exists: '∃', pm: '±', ldots: '…', dots: '…', quad: ' ' };
const SUP: Record<string, string> = { '0': '⁰', '1': '¹', '2': '²', '3': '³', '4': '⁴', '5': '⁵', '6': '⁶', '7': '⁷', '8': '⁸', '9': '⁹', '+': '⁺', '-': '⁻', n: 'ⁿ', i: 'ⁱ' };
const SUB: Record<string, string> = { '0': '₀', '1': '₁', '2': '₂', '3': '₃', '4': '₄', '5': '₅', '6': '₆', '7': '₇', '8': '₈', '9': '₉', '+': '₊', '-': '₋' };
const script = (map: Record<string, string>, mark: string) => (_m: string, a: string | undefined, b: string | undefined) => {
  const t = a ?? b ?? '';
  return [...t].every((c) => map[c]) ? [...t].map((c) => map[c]).join('') : t.length > 1 ? `${mark}(${t})` : `${mark}${t}`;
};
/** a formula in plain signs: \frac{a}{b} → a/b, x^2 → x², \alpha → α */
export function plainMath(tex: string): string {
  const part = (s: string) => (s.length > 1 ? `(${s})` : s);
  let t = tex;
  for (let i = 0; i < 4; i++) t = t.replace(/\\[dt]?frac\{([^{}]*)\}\{([^{}]*)\}/g, (_m, a: string, b: string) => `${part(a)}/${part(b)}`).replace(/\\sqrt\{([^{}]*)\}/g, (_m, a: string) => `√${part(a)}`).replace(/\\(?:text|mathrm|mathbf|mathbb|mathcal|operatorname|vec|hat|bar)\{([^{}]*)\}/g, '$1');
  return t
    .replace(/\\(left|right|displaystyle|,|;|!|:)/g, '')
    .replace(/\\([A-Za-z]+)/g, (_m, n: string) => TEX[n] ?? n)
    .replace(/\^(?:\{([^{}]*)\}|(\S))/g, script(SUP, '^'))
    .replace(/_(?:\{([^{}]*)\}|(\S))/g, script(SUB, '_'))
    .replace(/\\\\/g, '\n')
    .replace(/[{}]/g, '');
}

/** Markdown as lines of plain and bold words (headings bold, lists with dots, formulas in plain signs) */
export function richLines(md: string): Run[][] {
  const text = md
    .replace(/\r\n?/g, '\n')
    .replace(/\$\$([\s\S]+?)\$\$/g, (_m, t: string) => plainMath(t.trim()))
    .replace(/(^|[^\\$])\$([^$\n]+)\$/g, (_m, a: string, t: string) => a + plainMath(t));
  return text.split('\n').map((raw) => {
    const head = /^\s*#{1,6}\s+/.test(raw);
    const line = raw
      .replace(/^\s*#{1,6}\s+/, '')
      .replace(/^(\s*)[-*+]\s+\[( |x)\]\s+/i, (_m, a: string, x: string) => `${a}${x === ' ' ? '☐' : '☑'} `)
      .replace(/^(\s*)[-*+]\s+/, '$1• ')
      .replace(/^\s*>\s?/, '')
      .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/\[\[([^\]]+)\]\]/g, '$1')
      .replace(/==|~~|`/g, '')
      .replace(/(^|[^*\w])[*_]([^*_\n]+)[*_](?![*\w])/g, '$1$2')
      .replace(/\\([\\`*_{}[\]()#+\-.!$|~=>])/g, '$1');
    return line
      .split(/\*\*|__/)
      .map((s, i) => ({ s, ...(head || i % 2 ? { bold: true } : {}) }))
      .filter((r) => r.s);
  });
}

/** break lines of runs to a width; long words are split */
export function wrapRuns(lines: Run[][], max: number, measure: Measure, size: number): Run[][] {
  const out: Run[][] = [];
  const width = (s: string, bold?: boolean) => measure(s, !!bold) * size;
  for (const line of lines) {
    let cur: Run[] = [];
    let used = 0;
    const flush = () => {
      const last = cur[cur.length - 1];
      if (last) last.s = last.s.trimEnd();
      out.push(cur);
      cur = [];
      used = 0;
    };
    const put = (s: string, bold?: boolean) => {
      const last = cur[cur.length - 1];
      if (last && !!last.bold === !!bold) last.s += s;
      else cur.push({ s, ...(bold ? { bold: true } : {}) });
      used += width(s, bold);
    };
    for (const r of line)
      for (const word of r.s.split(/(\s+)/).filter(Boolean)) {
        if (used && !/^\s/.test(word) && used + width(word, r.bold) > max) flush();
        if (!used && /^\s/.test(word) && out.length && line !== lines[0]) continue;
        let rest = word;
        while (width(rest, r.bold) > max && rest.length > 1) {
          let n = rest.length - 1;
          while (n > 1 && width(rest.slice(0, n), r.bold) > max) n--;
          put(rest.slice(0, n), r.bold);
          flush();
          rest = rest.slice(n);
        }
        put(rest, r.bold);
      }
    flush();
  }
  while (out.length > 1 && !out[out.length - 1].length) out.pop();
  return out;
}

/* ---------------------------------------------------------------- cards */
export interface BoardNames {
  /** the title of a document of the Library */
  title: (itemId: string) => string | undefined;
  measure: Measure;
}
/** where an excerpt is from, as on its card */
export const sourceLabel = (e: Pick<Excerpt, 'doc' | 'page'>, title: BoardNames['title']) => `${e.doc ? `${(title(e.doc) ?? 'Another PDF').replace(/\.pdf$/i, '')} · ` : ''}p. ${e.page}`;

export function printCard(e: Excerpt, w: number, n: BoardNames): PrintCard {
  const parts: PrintCard['parts'] = [];
  let y = PAD_Y;
  const text = (lines: Run[][], look: TextPart['look'], size = 13, inset = 0) => {
    const wrapped = wrapRuns(lines, w - 2 * PAD_X - inset, n.measure, size);
    const lead = size * 1.45;
    parts.push({ kind: 'text', y, h: wrapped.length * lead, lines: wrapped, size, lead, look });
    y += wrapped.length * lead + 6;
  };
  const pic = (fileId: string, ratio = 0.7) => {
    parts.push({ kind: 'pic', y: y - 4, h: (w - 12) * ratio, fileId });
    y += (w - 12) * ratio + 3;
  };
  if (e.kind === 'excerpt') {
    if (e.fileId) pic(e.fileId, e.ratio);
    if (e.text) text([[{ s: e.text }]], 'quote', 13, 11);
  } else if (e.kind === 'image') e.fileId && pic(e.fileId, e.ratio);
  else if (e.kind === 'media') {
    text([[{ s: e.text || (e.mime?.startsWith('video/') ? 'Video' : 'Recording'), bold: true }]], 'text');
    text([[{ s: e.mime?.startsWith('video/') ? 'Video' : 'Recording' }]], 'small', 11);
  } else if (e.kind === 'link') {
    text([[{ s: e.itemId ? (n.title(e.itemId) ?? e.text) : e.text || hostOf(e.url ?? ''), bold: true }]], 'text');
    text([[{ s: e.itemId ? 'Document in MyStudy' : hostOf(e.url ?? '') }]], 'small', 11);
  }
  const own = e.kind === 'note' ? e.text : (e.note ?? '');
  if (own.trim()) text(richLines(own.trim()), 'text');
  if (e.page) text([[{ s: `‹ ${sourceLabel(e, n.title)}` }]], 'small', 11);
  return { e, x: 0, y: 0, w, h: Math.max(30, y - 6 + 8), parts };
}

type Box = { x: number; y: number; w: number; h: number };
const union = (bs: Box[]): Box => {
  const x = Math.min(...bs.map((b) => b.x)), y = Math.min(...bs.map((b) => b.y));
  return { x, y, w: Math.max(...bs.map((b) => b.x + b.w)) - x, h: Math.max(...bs.map((b) => b.y + b.h)) - y };
};
const gap = (a: Box, b: Box) => Math.hypot(Math.max(0, a.x - b.x - b.w, b.x - a.x - a.w), Math.max(0, a.y - b.y - b.h, b.y - a.y - a.h));
const strokeBox = (s: InkStroke): Box => {
  const xs = s.pts.map((p) => p[0] * WS_W), ys = s.pts.map((p) => p[1] * WS_H);
  const x = Math.min(...xs), y = Math.min(...ys);
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
};
/** the space a block takes: its cards and the drawing on it */
export const footprint = (b: Block): Box => {
  const own = b.cards.length ? [{ x: b.x, y: b.y, w: b.w, h: b.h }] : [];
  return union([...own, ...b.ink.map(strokeBox)]);
};

/** everything on the workspace as blocks, in reading order. Groups higher than `maxH` go on as "(continued)" */
export function blocksOf(item: Pick<Item, 'excerpts' | 'wsGroups' | 'wsLinks' | 'wsInk'>, n: BoardNames, maxH = 1500): Block[] {
  const { excerpts, groups } = boardOf(item);
  const out: Block[] = [];
  for (const g of groups) {
    const list = membersOf(excerpts, g.id);
    if (!list.length) continue;
    const w = Math.max(CARD_W, ...list.map((e) => e.w ?? CARD_W));
    let at = 0;
    for (let part = 0; at < list.length; part++) {
      const cards: PrintCard[] = [];
      let y = GROUP_HEAD;
      while (at < list.length) {
        const c = printCard(list[at], w, n);
        if (cards.length && y + c.h > maxH) break;
        cards.push({ ...c, x: GROUP_PAD, y });
        y += c.h + 3;
        at++;
      }
      out.push({ id: part ? `${g.id}~${part}` : g.id, title: `${g.title ?? ''}${part ? ' (continued)' : ''}`.trim(), x: g.x + (part ? part * (w + 40) : 0), y: g.y, w: w + 2 * GROUP_PAD, h: y - 3 + GROUP_PAD, cards, ink: [] });
    }
  }
  for (const e of excerpts) if (!e.group) {
    const c = printCard(e, e.w ?? CARD_W, n);
    out.push({ id: e.id, x: e.x, y: e.y, w: c.w, h: c.h, cards: [c], ink: [] });
  }
  // printed cards can be a little higher than on screen, and folded groups are open: nothing may cover anything
  out.sort((a, b) => a.y - b.y || a.x - b.x);
  const placed: Block[] = [];
  const loose: { s: InkStroke; b: Box }[] = [];
  const was = out.map((b) => ({ b, box: { x: b.x, y: b.y, w: b.w, h: b.h } }));
  for (const s of item.wsInk ?? []) {
    if (!s.pts.length) continue;
    const box = strokeBox(s);
    const near = was.map((k) => ({ b: k.b, d: gap(k.box, box) })).sort((a, b) => a.d - b.d)[0];
    if (near && near.d < 50) near.b.ink.push(s);
    else loose.push({ s, b: box });
  }
  for (const b of out) {
    const y0 = b.y;
    for (let moved = true; moved; ) {
      moved = false;
      for (const p of placed)
        if (b.x < p.x + p.w && p.x < b.x + b.w && b.y < p.y + p.h && p.y < b.y + b.h) {
          b.y = p.y + p.h + 10;
          moved = true;
        }
    }
    if (b.y !== y0) b.ink = b.ink.map((s) => ({ ...s, pts: s.pts.map((p) => [p[0], p[1] + (b.y - y0) / WS_H, p[2]] as [number, number, number]) }));
    placed.push(b);
  }
  // drawing that belongs to no card: strokes close to each other are one drawing
  const bunches: { s: InkStroke; b: Box }[][] = [];
  for (const l of loose) {
    const hit = bunches.filter((k) => k.some((o) => gap(o.b, l.b) < 40));
    const all = [...hit.flat(), l];
    for (const h of hit) bunches.splice(bunches.indexOf(h), 1);
    bunches.push(all);
  }
  bunches.forEach((k, i) => placed.push({ id: `ink${i}`, ...union(k.map((o) => o.b)), cards: [], ink: k.map((o) => o.s) }));
  return placed.sort((a, b) => a.y - b.y || a.x - b.x);
}

/* ---------------------------------------------------------------- which page a block belongs to */
export const pageKey = (doc: string, page: number) => `${doc}#${page}`;

/** block id → page (`pageKey`): the page its excerpts are from, else what it is linked to, else what lies beside it.
 *  Blocks that belong to no page are left out */
export function pagesOfBlocks(blocks: Block[], item: Pick<Item, 'id' | 'wsLinks'>, known: (key: string) => boolean): Map<string, string> {
  const out = new Map<string, string>();
  const blockOf = new Map(blocks.flatMap((b) => b.cards.map((c) => [c.e.id, b.id] as const)));
  const set = (id: string | undefined, key: string | undefined) => {
    if (!id || !key || out.has(id) || !known(key)) return false;
    out.set(id, key);
    return true;
  };
  for (const b of blocks) for (const c of b.cards) if (c.e.page) set(b.id, pageKey(c.e.doc ?? item.id, c.e.page));
  const ends = (item.wsLinks ?? []).flatMap((l) => [[l.a, l.b], [l.b, l.a]] as [LinkEnd, LinkEnd][]);
  for (const [a, b] of ends) if ('card' in a && !('card' in b)) set(blockOf.get(a.card), pageKey(b.doc ?? item.id, b.page));
  for (let more = true; more; ) {
    more = false;
    for (const [a, b] of ends) if ('card' in a && 'card' in b) more = set(blockOf.get(a.card), out.get(blockOf.get(b.card) ?? '')) || more;
  }
  for (let more = true; more; ) {
    more = false;
    for (const b of blocks) {
      if (out.has(b.id)) continue;
      const near = blocks.filter((o) => out.has(o.id)).map((o) => ({ o, d: gap(footprint(o), footprint(b)) })).sort((p, q) => p.d - q.d)[0];
      if (near && near.d < 130) more = set(b.id, out.get(near.o.id)) || more;
    }
  }
  return out;
}

/* ---------------------------------------------------------------- blocks on paper */
export interface Placed {
  b: Block;
  /** the block's x / y on the canvas goes here (in points from the top left of the area) */
  x: number;
  y: number;
  scale: number;
}
/** empty stripes across the canvas shrink to `keep` px, so things far apart come together but keep their places */
export function closeGaps(boxes: Box[], keep = 26): { dx: (i: number) => number; dy: (i: number) => number; w: number; h: number } {
  const along = (from: (b: Box) => number, len: (b: Box) => number) => {
    const order = boxes.map((b, i) => ({ i, a: from(b), z: from(b) + len(b) })).sort((p, q) => p.a - q.a);
    const shift: number[] = [];
    let end = order[0]?.a ?? 0, cut = order[0]?.a ?? 0;
    for (const o of order) {
      if (o.a - end > keep) cut += o.a - end - keep;
      shift[o.i] = -cut;
      end = Math.max(end, o.z);
    }
    return { shift, size: end - cut };
  };
  const x = along((b) => b.x, (b) => b.w), y = along((b) => b.y, (b) => b.h);
  return { dx: (i) => x.shift[i], dy: (i) => y.shift[i], w: x.size, h: y.size };
}

/** put blocks on areas of W × H points, as many as it takes. They keep their places to each other; a workspace too wide
 *  to stay readable is put in rows. `top` = as near as possible to this height (beside the passages) */
export function fitBlocks(blocks: Block[], W: number, H: number, top?: number): Placed[][] {
  if (!blocks.length) return [];
  const feet = blocks.map(footprint);
  const big = 0.82 * Math.max(0.8, Math.min(2.2, W / 547));
  const small = big * 0.5;
  let pos: Box[];
  const g = closeGaps(feet);
  if (W / g.w >= small) pos = feet.map((f, i) => ({ x: f.x + g.dx(i), y: f.y + g.dy(i), w: f.w, h: f.h }));
  else {
    const row = W / (big * 0.72);
    let x = 0, y = 0, high = 0;
    pos = feet.map((f) => {
      if (x && x + f.w > row) (x = 0), (y += high + 22), (high = 0);
      const at = { x, y, w: f.w, h: f.h };
      x += f.w + 22;
      high = Math.max(high, f.h);
      return at;
    });
  }
  const wide = Math.max(...pos.map((p) => p.x + p.w)), high = Math.max(...pos.map((p) => p.y + p.h));
  let s = Math.min(big, W / wide);
  // a little smaller when everything then fits on one page
  if (high * s > H && H / high >= small * 1.1) s = Math.min(s, H / high);
  const order = pos.map((_, i) => i).sort((a, b) => pos[a].y - pos[b].y || pos[a].x - pos[b].x);
  const sheets: Placed[][] = [];
  let y0 = 0;
  for (const i of order) {
    const p = pos[i], f = feet[i], b = blocks[i];
    if (!sheets.length || (p.y + p.h - y0) * s > H + 0.5) {
      // one that starts higher on this row but is taller begins the next page for all after it
      sheets.push([]);
      y0 = p.y;
    }
    const k = Math.min(s, H / p.h);
    sheets[sheets.length - 1].push({ b, scale: k, x: p.x * s + (b.x - f.x) * k, y: (p.y - y0) * s + (b.y - f.y) * k });
  }
  if (top !== undefined && sheets.length === 1) {
    const end = Math.max(...sheets[0].map((p) => p.y + (footprint(p.b).y + footprint(p.b).h - p.b.y) * p.scale));
    const down = Math.max(0, Math.min(H - end, top));
    for (const p of sheets[0]) p.y += down;
  }
  return sheets;
}

/* ---------------------------------------------------------------- lines */
export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}
/** a link's line between two boxes on the same sheet (y downwards), like on screen (components/pdf/LinkLayer.tsx) */
export function linkLine(a: Rect & { words?: boolean }, b: Rect & { words?: boolean }): { from: [number, number]; to: [number, number]; c1: [number, number]; c2: [number, number]; mid: [number, number] } {
  const end = (r: Rect & { words?: boolean }, o: Rect, both: boolean) => {
    const cx = r.x + r.w / 2, tx = o.x + o.w / 2, ty = o.y + o.h / 2;
    if (r.words && both) return { x: r.x + r.w, y: r.y + r.h + 1, nx: 1, ny: 0 };
    if (r.w < 2 || tx > r.x + r.w + 6 || tx < r.x - 6) {
      const nx = tx >= cx ? 1 : -1;
      const m = Math.min(8, r.h / 2);
      return { x: nx > 0 ? r.x + r.w : r.x, y: r.words && r.h < 40 ? r.y + r.h + 1 : Math.max(r.y + m, Math.min(r.y + r.h - m, ty)), nx, ny: 0 };
    }
    const ny = ty >= r.y + r.h / 2 ? 1 : -1;
    return { x: Math.max(r.x + 8, Math.min(r.x + r.w - 8, tx)), y: ny > 0 ? r.y + r.h : r.y, nx: 0, ny };
  };
  const both = !!a.words && !!b.words;
  const p = end(a, b, both), q = end(b, a, both);
  const k = Math.max(10, Math.min(90, Math.hypot(p.x - q.x, p.y - q.y) * 0.42));
  const c1: [number, number] = [p.x + p.nx * k, p.y + p.ny * k], c2: [number, number] = [q.x + q.nx * k, q.y + q.ny * k];
  return { from: [p.x, p.y], to: [q.x, q.y], c1, c2, mid: [(p.x + 3 * c1[0] + 3 * c2[0] + q.x) / 8, (p.y + 3 * c1[1] + 3 * c2[1] + q.y) / 8] };
}
