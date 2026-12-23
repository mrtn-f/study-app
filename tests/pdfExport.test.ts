import { describe, expect, it } from 'vitest';
import { degrees, PDFArray, PDFDict, PDFDocument, PDFName, PDFNumber, PDFRef, StandardFonts, type PDFPage } from 'pdf-lib';
import type { Excerpt, InkStroke, Item, WsLink } from '../src/types';
import { blocksOf, closeGaps, fitBlocks, footprint, pagesOfBlocks, plainMath, richLines, wrapRuns } from '../src/lib/pdfBoard';
import { frameOf, pointIn, rectIn, widen } from '../src/lib/pdfFrame';
import { pdfWithWorkspace, type PdfExportOptions } from '../src/lib/pdfExport';
import { clipText, copyCards, pasteCards, WS_H, WS_W } from '../src/lib/pdfWorkspace';

const names = { title: () => undefined, measure: (s: string) => s.length * 0.5 };
const card = (id: string, x = 0, y = 0, extra: Partial<Excerpt> = {}): Excerpt => ({ id, kind: 'note', text: id, x, y, color: '#ffffff', createdAt: 0, ...extra });
const item = (id: string, extra: Partial<Item> = {}): Item => ({ id, kind: 'pdf', title: `${id}.pdf`, folderId: null, createdAt: 0, updatedAt: 0, fileId: `file-${id}`, ...extra });
const link = (id: string, a: WsLink['a'], b: WsLink['b']): WsLink => ({ id, a, b, color: '#d6453d' });
const stroke = (x: number, y: number): InkStroke => ({ tool: 'pen', color: '#000', width: 0.001, pts: [[x / WS_W, y / WS_H, 0.5], [(x + 40) / WS_W, y / WS_H, 0.5]] });

const pdf = async (pages: number, size: [number, number] = [595, 842], turn = 0) => {
  const d = await PDFDocument.create();
  const f = await d.embedFont(StandardFonts.Helvetica);
  for (let i = 0; i < pages; i++) {
    const p = d.addPage(size);
    p.drawText(`page ${i + 1}`, { x: 50, y: 700, font: f });
    p.setRotation(degrees(turn));
  }
  return d.save();
};
/** where the link annotations of a page lead: page numbers and addresses */
const leads = (d: PDFDocument, p: PDFPage): (number | string)[] => {
  const a = p.node.lookupMaybe(PDFName.of('Annots'), PDFArray);
  return (a?.asArray() ?? []).flatMap((r): (number | string)[] => {
    const n = d.context.lookup(r as PDFRef, PDFDict);
    if (n.lookup(PDFName.of('Subtype')) !== PDFName.of('Link')) return [];
    const act = n.lookup(PDFName.of('A'), PDFDict);
    if (act.lookup(PDFName.of('S')) === PDFName.of('URI')) return ['web'];
    return [d.getPages().findIndex((q) => q.ref === act.lookup(PDFName.of('D'), PDFArray).get(0)) + 1];
  });
};
const run = async (home: Item, opts: Partial<PdfExportOptions>, others: Item[] = [], files: Record<string, Uint8Array> = {}) => {
  const all: Record<string, Uint8Array> = { 'file-a': await pdf(3), 'file-b': await pdf(2, [960, 540]), ...files };
  const r = await pdfWithWorkspace({ home, others, title: (id) => [home, ...others].find((i) => i.id === id)?.title }, { file: async (id) => all[id] ?? null }, { layout: 'beside', lines: true, annotations: true, ...opts });
  return { ...r, doc: await PDFDocument.load(r.bytes) };
};
const home = item('a', {
  marks: [{ id: 'm', page: 2, rects: [[0.1, 0.5, 0.4, 0.02]], text: 'words', color: '#ffe14d', createdAt: 0 }],
  excerpts: [
    card('ex', 20, 20, { kind: 'excerpt', text: 'words', page: 2, rects: [[0.1, 0.5, 0.4, 0.02]], markId: 'm' }),
    card('note', 300, 20),
    card('far', 3000, 5000, { text: 'alone' }),
    card('web', 20, 160, { kind: 'link', url: 'https://example.com/', text: 'Web' }),
    card('b2', 20, 900, { kind: 'excerpt', text: 'slide', page: 2, doc: 'b', rects: [[0.1, 0.1, 0.2, 0.05]] }),
  ],
  wsLinks: [link('l1', { card: 'note' }, { page: 1, x: 0.2, y: 0.2, rects: [[0.2, 0.2, 0.2, 0.02]] }), link('l2', { card: 'ex' }, { card: 'far' })],
  wsInk: [stroke(30, 60), stroke(2000, 3000)],
});

describe('words of a card', () => {
  it('formulas in plain signs', () => {
    expect(plainMath('\\frac{a}{b} + x^2 \\leq \\alpha_1')).toBe('a/b + x² ≤ α₁');
    expect(richLines('# Head\n- **bold** and $x^{2}$')).toEqual([[{ s: 'Head', bold: true }], [{ s: '• ' }, { s: 'bold', bold: true }, { s: ' and x²' }]]);
  });
  it('wraps, and splits words that are too long', () => {
    expect(wrapRuns([[{ s: 'aaa bbb ccc' }]], 40, names.measure, 10).map((l) => l.map((r) => r.s).join(''))).toEqual(['aaa bbb', 'ccc']);
    for (const l of wrapRuns([[{ s: 'x'.repeat(30) }]], 40, names.measure, 10)) expect(l[0].s.length).toBeLessThanOrEqual(8);
  });
});

describe('cards on paper', () => {
  const blocks = blocksOf(home, names);
  it('drawing on a card belongs to it, drawing elsewhere is its own block', () => {
    expect(blocks.find((b) => b.id === 'ex')!.ink).toHaveLength(1);
    expect(blocks.filter((b) => !b.cards.length)).toHaveLength(1);
  });
  it('each card goes to its page: by passage, by link, by what lies beside it', () => {
    const p = pagesOfBlocks(blocks, home, () => true);
    expect(Object.fromEntries(p)).toMatchObject({ ex: 'a#2', note: 'a#1', far: 'a#2', web: 'a#2', b2: 'b#2' });
  });
  it('cards on top of each other are pulled apart', () => {
    const [a, b] = blocksOf({ excerpts: [card('p', 0, 0), card('q', 10, 10)] }, names);
    expect(b.y).toBeGreaterThanOrEqual(a.y + a.h);
  });
  it('empty stripes close up', () => {
    const g = closeGaps([{ x: 0, y: 0, w: 10, h: 10 }, { x: 1000, y: 5, w: 10, h: 10 }], 20);
    expect(g.w).toBe(40);
    expect(g.dy(1)).toBeCloseTo(0);
  });
  it('a big workspace stays inside its pages, and nothing gets lost', () => {
    const many = Array.from({ length: 90 }, (_, i) => card(`c${i}`, (i % 9) * 260, Math.floor(i / 9) * 150, { text: 'word '.repeat(1 + ((i * 7) % 60)) }));
    const sheets = fitBlocks(blocksOf({ excerpts: many }, names), 547, 780);
    expect(sheets.flat()).toHaveLength(90);
    for (const s of sheets)
      for (const [i, p] of s.entries()) {
        const f = footprint(p.b);
        const box = (q: typeof p) => ({ x: q.x, y: q.y, r: q.x + q.b.w * q.scale, b: q.y + q.b.h * q.scale });
        const me = box(p);
        expect(me.x).toBeGreaterThan(-0.5);
        expect(me.y).toBeGreaterThan(-0.5);
        expect(p.x + f.w * p.scale).toBeLessThan(547.5);
        expect(p.y + f.h * p.scale).toBeLessThan(781);
        for (const q of s.slice(i + 1)) {
          const o = box(q);
          expect(me.x < o.r - 0.5 && o.x < me.r - 0.5 && me.y < o.b - 0.5 && o.y < me.b - 0.5).toBe(false);
        }
      }
  });
  it('a long group goes on on the next page', () => {
    const cards = Array.from({ length: 30 }, (_, i) => card(`g${i}`, 0, i, { group: 'g' }));
    const b = blocksOf({ excerpts: cards, wsGroups: [{ id: 'g', title: 'Long', x: 0, y: 0 }] }, names, 600);
    expect(b.length).toBeGreaterThan(1);
    expect(b.flatMap((x) => x.cards)).toHaveLength(30);
    expect(b[1].title).toBe('Long (continued)');
  });
});

describe('pages that are turned or cropped', () => {
  it('top left on screen is found, and the paper grows to the right', async () => {
    for (const turn of [0, 90, 180, 270]) {
      const d = await PDFDocument.load(await pdf(1, [600, 800], turn));
      const p = d.getPage(0);
      p.setCropBox(10, 20, 500, 700);
      const f = frameOf(p);
      expect([f.W, f.H]).toEqual(turn % 180 ? [700, 500] : [500, 700]);
      expect(pointIn(f, 0, 0)).toEqual({ 0: [10, 720], 90: [10, 20], 180: [510, 20], 270: [510, 720] }[turn]);
      const spot = rectIn(f, 30, 40, 50, 60);
      const wide = widen(p, 100);
      expect(wide.W).toBe(f.W + 100);
      // what was there keeps its place
      expect(rectIn(wide, 30, 40, 50, 60)).toEqual(spot);
    }
  });
});

describe('a PDF with its workspace', () => {
  it('beside: every page is twice as wide, cards and passages lead to each other', async () => {
    const { doc, pages } = await run(home, {});
    // the fourth: a card of a PDF that isn't there
    expect(pages).toBe(4);
    expect(doc.getPage(0).getSize()).toEqual({ width: 1190, height: 842 });
    expect(leads(doc, doc.getPage(1))).toEqual(expect.arrayContaining([2, 'web']));
    // its text is still text of the page
    expect(leads(doc, doc.getPage(0)).length).toBeGreaterThanOrEqual(2);
  });
  it('between: a page with the cards after the page they belong to', async () => {
    const { doc } = await run(home, { layout: 'between' });
    // 1, its cards, 2, its cards, 3, then what belongs to a PDF that isn't there
    expect(doc.getPageCount()).toBe(6);
    expect(leads(doc, doc.getPage(0))).toContain(2);
    expect(leads(doc, doc.getPage(3))).toContain(3);
    expect(leads(doc, doc.getPage(2))).toContain(4);
  });
  it('end: all of it after the document, the other PDFs in between', async () => {
    const { doc, firstWithCards } = await run(home, { layout: 'end', lines: false }, [item('b')]);
    expect(firstWithCards).toBe(6);
    const to = doc.getPages().slice(5).flatMap((p) => leads(doc, p));
    expect(to).toEqual(expect.arrayContaining([1, 2, 5, 'web']));
    expect(leads(doc, doc.getPage(4)).some((n) => Number(n) >= 6)).toBe(true);
  });
  it('none: just the document', async () => expect((await run(home, { layout: 'none' }, [item('b')])).pages).toBe(3));
  it('more cards than fit beside a page: the page comes again', async () => {
    const many = Array.from({ length: 60 }, (_, i) => card(`c${i}`, (i % 2) * 260, i * 80, { kind: 'excerpt', text: 'word '.repeat(50), page: 1, rects: [[0.1, 0.01 * i, 0.3, 0.01]] }));
    const { doc } = await run(item('a', { excerpts: many }), {});
    expect(doc.getPageCount()).toBeGreaterThan(3);
    const [first, second] = doc.getPages();
    expect(second.getSize()).toEqual(first.getSize());
    expect(second.node.lookup(PDFName.of('Contents'))).not.toBe(first.node.lookup(PDFName.of('Contents')));
  });
  it('turned pages get wider the right way round', async () => {
    const { doc } = await run(home, {}, [], { 'file-a': await pdf(3, [595, 842], 90) });
    expect(doc.getPage(1).getSize()).toEqual({ width: 595, height: 1684 });
    const box = doc.context.lookup(doc.getPage(1).node.lookup(PDFName.of('Annots'), PDFArray).asArray().at(-1) as PDFRef, PDFDict).lookup(PDFName.of('Rect'), PDFArray);
    for (let i = 0; i < 4; i++) expect(box.lookup(i, PDFNumber).asNumber()).toBeGreaterThanOrEqual(0);
  });
});

describe('copy and paste of cards', () => {
  const board = {
    excerpts: [card('a', 0, 0, { group: 'g' }), card('b', 0, 1, { group: 'g' }), card('c', 400, 50, { kind: 'excerpt', page: 2, text: 'words' }), card('d', 400, 300)],
    groups: [{ id: 'g', title: 'G', x: 100, y: 100 }],
    links: [link('1', { card: 'a' }, { card: 'c' }), link('2', { card: 'c' }, { card: 'd' }), link('3', { card: 'c' }, { page: 1, x: 0, y: 0 })],
  };
  let n = 0;
  const id = (k: string) => `${k}${n++}`;
  it('groups, and the links inside the selection, come along', () => {
    const c = copyCards(board, 'pdf1', ['a', 'b', 'c'], [stroke(110, 110)]);
    expect(c.board.links.map((l) => l.id)).toEqual(['1', '3']);
    const p = pasteCards(c, 'pdf1', id, { x: 1000, y: 1000 });
    expect(p.board.groups[0]).toMatchObject({ x: 1000, y: 1050, title: 'G' });
    expect(p.board.excerpts.filter((e) => e.group === p.board.groups[0].id)).toHaveLength(2);
    const third = p.board.excerpts[2];
    expect(third).toMatchObject({ x: 1300, y: 1000, page: 2 });
    expect(third.doc).toBeUndefined();
    expect(p.board.links[0].b).toEqual({ card: third.id });
    expect(p.ink[0].pts[0][0] * WS_W).toBeCloseTo(1010, 3);
  });
  it('one card out of a group is free; on another PDF it knows where it is from', () => {
    expect(copyCards(board, 'pdf1', ['a']).board.excerpts[0]).toMatchObject({ x: 100, y: 100 });
    expect(copyCards(board, 'pdf1', ['a']).board.excerpts[0].group).toBeUndefined();
    const p = pasteCards(copyCards(board, 'pdf1', ['c']), 'pdf2', id);
    expect(p.board.excerpts[0]).toMatchObject({ doc: 'pdf1', x: 426, y: 76 });
    // and back home again
    expect(pasteCards(copyCards(p.board, 'pdf2', [p.board.excerpts[0].id]), 'pdf1', id).board.excerpts[0].doc).toBeUndefined();
  });
  it('as text for other apps', () => expect(clipText(copyCards(board, 'x', ['c', 'd']))).toBe('words\n\nd'));
});
