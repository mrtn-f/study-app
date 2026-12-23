import { describe, expect, it } from 'vitest';
import type { Excerpt, InkStroke, Item } from '../src/types';
import { addLink, annotatedRanges, asUrl, cleanFolds, cutShape, dropCard, foldsAround, foldLabel, groupCards, lineRects, membersOf, moveStrokes, removeCards, rowsOf, strokesIn, tidyBoard, ungroup, workspaceMarkdown, WS_H, WS_W, youtubeId, type Board } from '../src/lib/pdfWorkspace';
import { fileIdsOf } from '../src/lib/files';

const card = (id: string, x = 0, y = 0, extra: Partial<Excerpt> = {}): Excerpt => ({ id, kind: 'note', text: id, x, y, color: '#fff', createdAt: 0, ...extra });
const board = (...excerpts: Excerpt[]): Board => ({ excerpts, groups: [], links: [] });

describe('text rectangles', () => {
  it('joins the runs of a line and drops doubles', () => {
    expect(lineRects([[0.1, 0.1, 0.2, 0.02], [0.3, 0.101, 0.2, 0.02], [0.1, 0.1, 0.2, 0.02], [0.1, 0.13, 0.5, 0.02]])).toEqual([
      [0.1, 0.1, 0.4, 0.021],
      [0.1, 0.13, 0.5, 0.02],
    ]);
  });
  it('keeps two columns apart', () => expect(lineRects([[0.1, 0.1, 0.3, 0.02], [0.6, 0.1, 0.3, 0.02]])).toHaveLength(2));
});

describe('a line drawn around something', () => {
  const wobble = (i: number) => 0.004 * Math.sin(i * 1.7);
  it('a loop becomes a rectangle that reaches as far as the line', () => {
    const line = Array.from({ length: 60 }, (_, i): [number, number] => [0.5 + 0.2 * Math.cos(i / 9.7) + wobble(i), 0.4 + 0.1 * Math.sin(i / 9.7) + wobble(i + 3)]);
    const s = cutShape(line)!;
    // every point of the line has its place on the edge of the box
    for (const [x, y] of s.to) expect(Math.min(Math.abs(x - s.rect[0]), Math.abs(x - s.rect[0] - s.rect[2]), Math.abs(y - s.rect[1]), Math.abs(y - s.rect[1] - s.rect[3]))).toBeLessThan(1e-3);
    const xs = line.map((p) => p[0]), ys = line.map((p) => p[1]);
    [Math.min(...xs), Math.min(...ys), Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)].forEach((v, k) => expect(s.rect[k]).toBeCloseTo(v, 3));
  });
  it('a box with soft corners, not quite closed, becomes a rectangle', () => {
    const line: [number, number][] = [[0.13, 0.1], [0.3, 0.105], [0.48, 0.1], [0.5, 0.12], [0.505, 0.2], [0.5, 0.29], [0.48, 0.3], [0.3, 0.295], [0.12, 0.3], [0.1, 0.28], [0.103, 0.2], [0.1, 0.13]];
    expect(cutShape(line)).toMatchObject({ rect: [0.1, 0.1, 0.405, 0.2] });
  });
  it('a dot is nothing', () => expect(cutShape([[0.5, 0.5], [0.501, 0.5], [0.5, 0.501]])).toBeNull());
});

describe('folding', () => {
  it('one slice per page without folds', () => expect(rowsOf(3, []).map((r) => r.key)).toEqual(['p1-0', 'p2-0', 'p3-0']));
  it('cuts pages at a fold and leaves a crease', () => {
    const rows = rowsOf(4, [[0.5, 2.25]]);
    expect(rows.map((r) => r.key)).toEqual(['p1-0', 'f0.5', 'p3-0', 'p4-0']);
    expect(rows[2]).toMatchObject({ page: 3, y0: 0.25, y1: 1 });
  });
  it('a fold inside a page leaves two slices of it', () => expect(rowsOf(1, [[0.3, 0.6]]).map((r) => r.key)).toEqual(['p1-0', 'f0.3', 'p1-1']));
  it('shows the range being squeezed as its own slices', () => {
    const rows = rowsOf(3, [], [0.5, 1.5]);
    expect(rows.filter((r) => r.kind === 'slice' && r.sq)).toHaveLength(2);
    // nothing is lost or shown twice
    expect(rows.reduce((n, r) => n + (r.kind === 'slice' ? r.y1 - r.y0 : 0), 0)).toBeCloseTo(3);
  });
  it('merges overlapping folds', () => expect(cleanFolds([[2, 3], [0, 1], [0.5, 1.5], [1.7, 1.705]], 3)).toEqual([[0, 1.5], [2, 3]]));
  it('keeps only the marked places, with context', () => {
    const f = foldsAround([[1.4, 1.45], [1.47, 1.5]], 4, 0.05);
    expect(f).toHaveLength(2);
    expect(f[0][1]).toBeCloseTo(1.35);
    expect(f[1][0]).toBeCloseTo(1.55);
  });
  it('context stays on its page', () => expect(foldsAround([[1.0, 1.02]], 3, 0.1)[0]).toEqual([0, 1]));
  it('names a crease', () => expect([foldLabel([0, 0.5]), foldLabel([0, 1]), foldLabel([0, 3.1])]).toEqual(['half a page', '1 page', '3 pages']));
  it('collects marks, open comments, more passages and ink', () => {
    const stroke: InkStroke = { tool: 'pen', color: '#000', width: 0.002, pts: [[0.1, 0.2, 0.5], [0.2, 0.3, 0.5]] };
    const r = annotatedRanges(
      {
        marks: [{ id: 'm', page: 1, rects: [[0, 0.1, 1, 0.02]], text: '', color: '', createdAt: 0 }],
        comments: [
          { id: 'a', quote: '', text: '', createdAt: 0, page: 2, rects: [[0, 0.5, 1, 0.1]], spots: [{ page: 3, rects: [[0, 0, 1, 0.1]], quote: '' }] },
          { id: 'b', quote: '', text: '', createdAt: 0, page: 2, rects: [[0, 0.9, 1, 0.1]], resolved: true },
        ],
        ink: { 4: [stroke] },
      },
      [{ page: 5, y: 0.5 }],
    );
    expect(r.map((x) => Math.floor(x[0]) + 1).sort()).toEqual([1, 2, 3, 4, 5]);
  });
});

describe('cards and groups', () => {
  it('a card dropped under another makes a group, a third joins in between', () => {
    let b = dropCard(board(card('a', 10, 20), card('b', 300, 300), card('c')), 'b', 0, 0, { card: 'a', place: 'after' }, () => 'g');
    expect(b.groups).toEqual([{ id: 'g', x: 10, y: 20 }]);
    b = dropCard(b, 'c', 0, 0, { card: 'b', place: 'before' });
    expect(membersOf(b.excerpts, 'g').map((e) => e.id)).toEqual(['a', 'c', 'b']);
  });
  it('pulling a card out frees it, and a group of one dissolves in place', () => {
    const g = dropCard(board(card('a', 10, 20), card('b')), 'b', 0, 0, { card: 'a', place: 'after' }, () => 'g');
    const b = dropCard(g, 'b', 500, 600);
    expect(b.groups).toEqual([]);
    expect(b.excerpts).toEqual([card('a', 10, 20), card('b', 500, 600)]);
  });
  it('groups picked cards and takes them apart again', () => {
    const b = groupCards(board(card('a'), card('b'), card('c')), ['c', 'a'], 'g', { x: 5, y: 6 });
    expect(membersOf(b.excerpts, 'g').map((e) => e.id)).toEqual(['c', 'a']);
    const u = ungroup(b, 'g', { c: 100, a: 50 });
    expect(u.excerpts.find((e) => e.id === 'a')).toEqual(card('a', 5, 122));
  });
  it('removing a card removes its links; cards of a lost group come back', () => {
    const b = addLink(board(card('a'), card('b')), { id: 'l', a: { card: 'a' }, b: { card: 'b' }, color: '' });
    expect(removeCards(b, ['a']).links).toEqual([]);
    expect(tidyBoard(board(card('a', 0, 0, { group: 'gone' }))).excerpts[0].group).toBeUndefined();
  });
  it('no double links and none to itself', () => {
    const l = { id: 'l', a: { card: 'a' }, b: { page: 1, x: 0.5, y: 0.5 }, color: '' };
    const b = addLink(board(card('a')), l);
    expect(addLink(b, { ...l, a: l.b, b: l.a }).links).toHaveLength(1);
    expect(addLink(b, { ...l, b: l.a }).links).toHaveLength(1);
  });
  it('ink on a card moves with it', () => {
    const s: InkStroke = { tool: 'pen', color: '', width: 1, pts: [[100 / WS_W, 100 / WS_H, 1]] };
    expect(strokesIn([s], { x: 50, y: 50, w: 100, h: 100 })).toEqual([0]);
    expect(strokesIn([s], { x: 150, y: 50, w: 100, h: 100 })).toEqual([]);
    expect(moveStrokes([s], [0], 40, 0)[0].pts[0][0]).toBeCloseTo(140 / WS_W);
  });
});

describe('addresses', () => {
  it('knows web addresses from text', () => expect([asUrl('example.org/a'), asUrl('https://x.de'), asUrl('hello'), asUrl('two words.de')]).toEqual(['https://example.org/a', 'https://x.de/', '', '']));
  it('finds YouTube ids', () => {
    expect(youtubeId('https://www.youtube.com/watch?t=3&v=sQK3Yr4Sc_k')).toBe('sQK3Yr4Sc_k');
    expect(youtubeId('https://youtu.be/sQK3Yr4Sc_k?t=1')).toBe('sQK3Yr4Sc_k');
    expect(youtubeId('https://example.org/watch?v=sQK3Yr4Sc_k')).toBeNull();
  });
});

describe('the workspace as data', () => {
  const item = {
    id: 'i', kind: 'pdf', title: 'Reading.pdf', folderId: null, createdAt: 0, updatedAt: 0,
    excerpts: [card('q', 0, 0, { kind: 'excerpt', text: 'Water is split', page: 2, note: 'Exam!', group: 'g' }), card('n', 0, 1, { text: 'my idea', group: 'g' }), card('z', 0, 500, { kind: 'excerpt', text: '', page: 3, doc: 'other', fileId: 'filecut1' })],
    wsGroups: [{ id: 'g', title: 'Light', x: 0, y: 0 }],
    wsLinks: [{ id: 'l', a: { card: 'n' }, b: { page: 4, x: 0, y: 0, text: 'ATP' }, color: '', label: 'causes' }],
  } as Item;
  it('reads as Markdown', () => {
    const md = workspaceMarkdown(item, (id) => (id === 'other' ? 'Slides.pdf' : undefined));
    expect(md).toContain('## Light\n\n> Water is split (p. 2)\n\nExam!\n\nmy idea');
    expect(md).toContain('![Slides.pdf, p. 3](file:filecut1)');
    expect(md).toContain('- “my idea” → p. 4 “ATP”: causes');
  });
  it('its files are kept by the clean-up', () => expect([...fileIdsOf({ items: [item] })]).toEqual(['filecut1']));
});
