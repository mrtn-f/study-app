import { describe, expect, it } from 'vitest';
import { addComment, anchorAt, CONFIRM_KEY, confirmDefault, findQuote, historyOf, indexParts, layoutBlocks, openComments, patchComment, removeComment, resolveComment, restoreComment, together } from '../src/lib/comments';
import { bandRows } from '../src/lib/comments';
import type { Item } from '../src/types';

describe('comment anchors', () => {
  it('indexes text without whitespace and remembers where each character came from', () => {
    const ix = indexParts(['Hello ', '\n', 'big  world']);
    expect(ix.text).toBe('Hellobigworld');
    expect(ix.at[5]).toEqual([2, 0]);
    expect(ix.at[8]).toEqual([2, 5]);
  });

  it('finds a quote whatever whitespace the view puts between blocks', () => {
    const read = indexParts(['Intro', '\n', 'The mitochondria is the powerhouse', '\n', 'of the cell.']).text;
    const edit = indexParts(['Intro', 'The mitochondria is the powerhouse', 'of the cell.']).text;
    const c = { quote: 'powerhouse of the cell', prefix: '' };
    expect(findQuote(read, c)).toEqual(findQuote(edit, c));
    expect(findQuote(read, c)).not.toBeNull();
  });

  it('picks the occurrence whose preceding text matches the prefix', () => {
    const ix = indexParts(['First: the answer. Second: the answer.']);
    const second = ix.text.lastIndexOf('theanswer');
    const { prefix } = anchorAt(ix, second);
    expect(findQuote(ix.text, { quote: 'the answer', prefix })).toEqual([second, second + 'theanswer'.length]);
    expect(findQuote(ix.text, { quote: 'the answer' })?.[0]).toBe(ix.text.indexOf('theanswer'));
  });

  it('survives edits before the words, and reports words that are gone', () => {
    const ix = indexParts(['Alpha beta gamma delta']);
    const at = ix.text.indexOf('gamma');
    const c = { quote: 'gamma', prefix: anchorAt(ix, at).prefix };
    expect(findQuote(indexParts(['New line. Alpha beta gamma delta']).text, c)).not.toBeNull();
    expect(findQuote(indexParts(['Alpha beta delta']).text, c)).toBeNull();
  });
});

describe('comment layout', () => {
  it('keeps blocks beside their text and pushes overlapping ones down', () => {
    const t = layoutBlocks(
      [
        { id: 'a', want: 100, h: 60 },
        { id: 'b', want: 120, h: 40 },
        { id: 'c', want: 400, h: 50 },
      ],
      null,
    );
    // a and b share the space around their words, c has room
    expect(t).toEqual({ a: 75, b: 145, c: 400 });
  });

  it('puts the active block exactly beside its text and moves the ones above up', () => {
    const t = layoutBlocks(
      [
        { id: 'a', want: 100, h: 60 },
        { id: 'b', want: 120, h: 40 },
      ],
      'b',
    );
    expect(t.b).toBe(120);
    expect(t.a).toBe(50);
  });

  it('a crowd does not drift down: the last one is no further off than the first', () => {
    const list = Array.from({ length: 9 }, (_, i) => ({ id: `c${i}`, want: 1000 + i * 30, h: 90 }));
    const t = layoutBlocks(list, null);
    expect(Math.abs(t.c0 - 1000)).toBeCloseTo(Math.abs(t.c8 - 1240));
    for (let i = 1; i < 9; i++) expect(t[`c${i}`] - t[`c${i - 1}`]).toBeGreaterThanOrEqual(100);
  });

  it('never moves a block above the top of the page, and the active one stays level with its words', () => {
    const t = layoutBlocks(
      [
        { id: 'a', want: 0, h: 60 },
        { id: 'b', want: 10, h: 40 },
      ],
      'b',
    );
    expect(t.b).toBe(10);
    expect(t.a).toBe(60);
    expect(layoutBlocks([{ id: 'a', want: 0, h: 60 }, { id: 'b', want: 10, h: 40 }], null)).toEqual({ a: 0, b: 70 });
  });
});

describe('comment changes', () => {
  const item = { id: 'n1', kind: 'note', title: 'N', folderId: null, createdAt: 0, updatedAt: 0, content: 'x' } as Item;
  it('adds, edits, resolves and removes', () => {
    let d = { items: [item] };
    d = addComment(d, 'n1', { id: 'c1', quote: 'x', text: '', createdAt: 1 });
    d = patchComment(d, 'n1', 'c1', { text: 'Check this' });
    expect(d.items[0].comments?.[0].text).toBe('Check this');
    d = patchComment(d, 'n1', 'c1', { resolved: true });
    expect(openComments(d.items[0])).toHaveLength(0);
    d = removeComment(d, 'n1', 'c1');
    expect(d.items[0].comments).toBeUndefined();
  });
});

describe('comment history + settings', () => {
  const item = { id: 'n1', kind: 'note', title: 'N', folderId: null, createdAt: 0, updatedAt: 0, content: 'x' } as Item;
  it('keeps done comments with their times, newest activity first', () => {
    let d = { items: [item] };
    d = addComment(d, 'n1', { id: 'a', quote: 'x', text: 'one', createdAt: 1000 });
    d = addComment(d, 'n1', { id: 'b', quote: 'x', text: 'two', createdAt: 2000 });
    d = resolveComment(d, 'n1', 'a', true, 5000);
    const h = historyOf(d.items[0]);
    expect(h.map((r) => r.c.id)).toEqual(['a', 'b']);
    expect(h[0].events.map((e) => e.what)).toEqual(['Added', 'Marked done']);
    d = resolveComment(d, 'n1', 'a', false, 6000);
    expect(d.items[0].comments![0].resolved).toBeUndefined();
    expect(historyOf(d.items[0])[0].events.map((e) => e.what)).toEqual(['Added', 'Marked done', 'Reopened']);
  });

  it('asks before marking done only in libraries that existed before the setting', () => {
    expect(confirmDefault({}, false)[CONFIRM_KEY]).toBe('0');
    expect(confirmDefault({}, true)[CONFIRM_KEY]).toBe('1');
    expect(confirmDefault({ [CONFIRM_KEY]: '0' }, true)[CONFIRM_KEY]).toBe('0');
  });
});

describe('exporting comments', () => {
  it('adds a Comments section to Markdown and text exports, done ones included', async () => {
    const { commentsMarkdown, commentsText } = await import('../src/lib/comments');
    const it = { comments: [
      { id: 'a', quote: 'light', text: 'Check this', createdAt: Date.UTC(2026, 11, 18, 10) },
      { id: 'b', quote: 'stroma', text: 'Old one', createdAt: Date.UTC(2026, 11, 17, 10), resolved: true, resolvedAt: Date.UTC(2026, 11, 18, 9) },
    ] };
    const md = commentsMarkdown(it);
    expect(md).toContain('## Comments');
    expect(md).toContain('“light”: Check this');
    expect(md).toContain('~~“stroma”: Old one~~ ✓');
    expect(md).toContain('done 2026-12-18 09:00');
    expect(commentsText(it)).toContain('[done]');
    expect(commentsMarkdown({})).toBe('');
  });

  it('writes PDF comments as highlight + note annotations', async () => {
    const { PDFDocument, PDFArray, PDFName } = await import('pdf-lib');
    const { pdfWithComments } = await import('../src/lib/pdfComments');
    const src = await PDFDocument.create();
    src.addPage([600, 800]);
    const out = await pdfWithComments(await src.save(), [{ id: 'a', quote: 'Eigenvalues', text: 'Learn this', page: 1, rects: [[0.1, 0.2, 0.3, 0.03]], createdAt: 0 }]);
    const doc = await PDFDocument.load(out);
    const annots = doc.getPages()[0].node.lookup(PDFName.of('Annots'), PDFArray);
    expect(annots.size()).toBe(2);
    // highlights, ink and a comment's further passages come along
    const all = await pdfWithComments(await src.save(), [{ id: 'a', quote: 'E', text: 'x', page: 1, rects: [[0.1, 0.2, 0.3, 0.03]], spots: [{ page: 1, rects: [[0.1, 0.5, 0.3, 0.03]], quote: 'F' }], createdAt: 0 }], {
      marks: [{ id: 'm', page: 1, rects: [[0.1, 0.6, 0.3, 0.03]], text: 'G', color: '#ffe14d', createdAt: 0 }],
      ink: { 1: [{ tool: 'pen', color: '#1f2340', width: 0.003, pts: [[0.1, 0.1, 0.5], [0.2, 0.15, 0.5], [0.3, 0.1, 0.5]] }] },
    });
    const page = (await PDFDocument.load(all)).getPages()[0];
    expect(page.node.lookup(PDFName.of('Annots'), PDFArray).size()).toBe(5);
    expect(page.node.Contents()).toBeTruthy();
  });
});

describe('deleted comments, groups', () => {
  const base = () => ({ items: [{ id: 'n', kind: 'note', title: 'N', createdAt: 0, updatedAt: 0, content: '', comments: [
    { id: 'a', quote: 'water', text: 'one', createdAt: 1 },
    { id: 'b', quote: 'water', text: 'two', createdAt: 2 },
    { id: 'e', quote: 'air', text: '', createdAt: 3 },
  ] }] as any[] });
  it('keeps a deleted comment for the history and restores it', () => {
    let d = removeComment(base(), 'n', 'a', 100);
    expect(d.items[0].comments.map((c: any) => c.id)).toEqual(['b', 'e']);
    expect(d.items[0].deletedComments[0]).toMatchObject({ id: 'a', deletedAt: 100 });
    expect(historyOf(d.items[0]).some((r) => r.deleted)).toBe(false);
    const h = historyOf(d.items[0], true).find((r) => r.c.id === 'a')!;
    expect(h.deleted).toBe(true);
    expect(h.events.at(-1)!.what).toBe('Deleted');
    d = restoreComment(d, 'n', 'a', 200);
    expect(d.items[0].deletedComments).toBeUndefined();
    expect(d.items[0].comments.find((c: any) => c.id === 'a')).toMatchObject({ restoredAt: 200 });
    expect(d.items[0].comments.find((c: any) => c.id === 'a').deletedAt).toBeUndefined();
  });
  it('drops an empty comment for good', () => {
    const d = removeComment(base(), 'n', 'e');
    expect(d.items[0].deletedComments).toBeUndefined();
  });
  it('groups comments on the same or overlapping words, active one first', () => {
    const l = base().items[0].comments;
    expect(together(l, 'b')).toEqual(['b', 'a']);
    const spans: Record<string, [number, number]> = { a: [0, 5], b: [3, 9], e: [20, 23] };
    expect(together(l, 'a', (c) => spans[c.id])).toEqual(['a', 'b']);
    const pdf = [
      { id: 'p', quote: 'x', text: 'x', createdAt: 0, page: 1, rects: [[0.1, 0.1, 0.3, 0.02]] },
      { id: 'q', quote: 'y', text: 'y', createdAt: 0, page: 1, rects: [[0.2, 0.105, 0.3, 0.02]] },
      { id: 'r', quote: 'z', text: 'z', createdAt: 0, page: 2, rects: [[0.2, 0.105, 0.3, 0.02]] },
    ] as any[];
    expect(together(pdf, 'p')).toEqual(['p', 'q']);
  });
  it('lays a group out together', () => {
    const t = layoutBlocks([{ id: 'x', want: 100, h: 40 }, { id: 'a', want: 100, h: 40 }, { id: 'b', want: 100, h: 40 }], ['b', 'a']);
    expect(t.b).toBe(100);
    expect(t.a).toBe(150);
    expect(t.x).toBeLessThan(100);
  });
});

describe('the band behind commented words', () => {
  const li = {};
  it('is one even box per row, formulas with exponents included', () => {
    const rows = bandRows([
      { l: 10, t: 100, r: 60, b: 120, line: li },
      { l: 64, t: 97, r: 80, b: 119, line: li },
      { l: 84, t: 100, r: 200, b: 120, line: li },
      { l: 10, t: 125, r: 90, b: 145, line: li },
    ]);
    expect(rows).toEqual([{ l: 10, t: 97, r: 200, b: 120 }, { l: 10, t: 125, r: 90, b: 145 }]);
  });
  it('tight rows leave room for the line between them, other blocks beside it stay apart', () => {
    expect(bandRows([{ l: 0, t: 0, r: 50, b: 20, line: li }, { l: 0, t: 19, r: 50, b: 39, line: li }])[1].t).toBe(23);
    expect(bandRows([{ l: 0, t: 0, r: 50, b: 20, line: {} }, { l: 90, t: 0, r: 140, b: 20, line: {} }])).toHaveLength(2);
  });
});
