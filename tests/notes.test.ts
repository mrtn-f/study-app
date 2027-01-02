// @vitest-environment jsdom
import type { Item } from '../src/types';
import { describe, expect, it } from 'vitest';
import { emptyDataset } from '../src/types';
import { dropEmptyDrafts, freshTitle, isEmptyNote, moveToLibrary, newNote, placePinned, renameNote, sortPinned, noteFileIds, notesIn, snippet, splitTitleLine, titleFrom, uncreate, UNTITLED } from '../src/lib/notes';
import { renderMarkdown } from '../src/lib/markdown';
import { htmlToMarkdown } from '../src/lib/htmlToMarkdown';

describe('notes', () => {
  it('an untouched note is empty, writing or drawing makes it a note', () => {
    expect(isEmptyNote(newNote())).toBe(true);
    expect(isEmptyNote(newNote({ content: 'Hi' }))).toBe(false);
    expect(isEmptyNote(newNote({ title: 'Plan' }))).toBe(false);
    expect(isEmptyNote(newNote({ sketch: [{ tool: 'pen', color: '#000', width: 2, pts: [[1, 1, 0.5]] }] }))).toBe(false);
    expect(isEmptyNote(newNote({ title: 'Plan', content: '# Plan\n\n' }))).toBe(false);
  });

  it('empty lines alone (&nbsp; in the Markdown) still count as an empty note', () => {
    expect(isEmptyNote(newNote({ content: '&nbsp;\n\n&nbsp;\n' }))).toBe(true);
    expect(isEmptyNote(newNote({ title: '&nbsp;', autoTitle: true, content: '&nbsp;' }))).toBe(true);
    expect(isEmptyNote(newNote({ content: '&nbsp;\n\nHi' }))).toBe(false);
  });
  it('uncreates without the Bin and drops empty drafts', () => {
    const a = newNote({ draft: true });
    const b = newNote({ draft: true, content: 'kept' });
    const d = { ...emptyDataset(), items: [a, b] };
    expect(uncreate(d, a.id).items).toEqual([b]);
    expect(uncreate(d, a.id).bin).toEqual([]);
    expect(dropEmptyDrafts(d).items.map((i) => i.id)).toEqual([b.id]);
  });
  it('titles, snippets and the hidden title line', () => {
    expect(titleFrom('\n## Shopping\n- milk')).toBe('Shopping');
    expect(titleFrom('')).toBe(UNTITLED);
    expect(splitTitleLine('# Plan\n\nText', 'Plan').body).toBe('Text');
    expect(splitTitleLine('# Other\n\nText', 'Plan').body).toBe('# Other\n\nText');
    expect(snippet('# Plan\n\n**Bold** ==mark== ![x](file:abcd1)', 'Plan')).toBe('Bold mark');
  });
  it('collections include nested collections, moving to the Library leaves Notes', () => {
    const d0 = emptyDataset();
    const c = { id: 'c1', name: 'Uni', parentId: null, color: '#fff', createdAt: 0, space: 'pages' as const };
    const c2 = { id: 'c2', name: 'Maths', parentId: 'c1', color: '#fff', createdAt: 0, space: 'pages' as const };
    const n = newNote({ folderId: 'c2', content: 'x', pinned: true });
    const d = { ...d0, folders: [c, c2], items: [n] };
    expect(notesIn(d, 'c1').map((i) => i.id)).toEqual([n.id]);
    const m = moveToLibrary(d, n.id, null).items[0];
    expect(m.space).toBeUndefined();
    expect(m.pinned).toBeUndefined();
  });
  it('lists the pictures a note uses', () => {
    const n = newNote({ content: '![|300](file:b_abc123)', floats: [{ id: 'f', src: 'file:b_xyz789', x: 0, y: 0, w: 10 }] });
    expect(noteFileIds(n).sort()).toEqual(['b_abc123', 'b_xyz789']);
  });
  it('pictures keep their source and width through the editor', () => {
    const md = '![Leaf|320](file:b_leaf01)\n';
    const div = document.createElement('div');
    div.innerHTML = renderMarkdown(md, { editable: true });
    expect(div.querySelector('img')?.getAttribute('width')).toBe('320');
    expect(htmlToMarkdown(div)).toBe(md);
  });
});

import { splitPastedTitle } from '../src/lib/notes';
describe('titles from the text', () => {
  it('skips empty lines kept as &nbsp;', () => {
    expect(titleFrom('&nbsp;\n\nHello there\n')).toBe('Hello there');
    expect(titleFrom('&nbsp;\n')).toBe(UNTITLED);
  });
  it('a to-do first line becomes "todo: …"', () => {
    expect(titleFrom('- [ ] buy milk\n- [ ] eggs')).toBe('todo: buy milk');
    expect(titleFrom('- [x] done thing')).toBe('todo: done thing');
  });
  it('keeps escaped signs and numbers at the start', () => {
    expect(titleFrom('cost \\$5 \\*each\\*')).toBe('cost $5 *each*');
    expect(titleFrom('2024 plans')).toBe('2024 plans');
    expect(titleFrom('1. first point')).toBe('first point');
    expect(snippet('a \\$5 b', '')).toBe('a $5 b');
  });
  it('pasting several lines into a title: first line = title, the rest = text', () => {
    expect(splitPastedTitle('one line')).toBeNull();
    expect(splitPastedTitle('\nTitle\nfirst\nsecond\n')).toEqual({ first: 'Title', rest: 'first\nsecond' });
    expect(splitPastedTitle('# Heading\n\nbody')).toEqual({ first: 'Heading', rest: 'body' });
  });
});

describe('pinned order', () => {
  const mk = () => {
    const d = emptyDataset();
    const a = newNote({ id: 'a', title: 'A', pinned: true, updatedAt: 3, folderId: 'c1' });
    const b = newNote({ id: 'b', title: 'B', pinned: true, updatedAt: 2 });
    const c = newNote({ id: 'c', title: 'C', pinned: true, updatedAt: 1, folderId: 'c2' });
    const x = newNote({ id: 'x', title: 'X', updatedAt: 9, folderId: 'c1' });
    return { ...d, items: [a, b, c, x] };
  };
  it('sorts by hand-set order, then newest first', () => {
    expect(sortPinned(mk().items).map((n) => n.id)).toEqual(['a', 'b', 'c']);
  });
  it('moves a pinned note before another and keeps its collection', () => {
    const d = placePinned(mk(), 'c', 'a');
    expect(sortPinned(d.items).map((n) => n.id)).toEqual(['c', 'a', 'b']);
    expect(d.items.find((i) => i.id === 'c')!.folderId).toBe('c2');
    const e = placePinned(d, 'c', null);
    expect(sortPinned(e.items).map((n) => n.id)).toEqual(['a', 'b', 'c']);
  });
  it('pins a note dropped among the pinned ones', () => {
    const d = placePinned(mk(), 'x', 'b');
    expect(sortPinned(d.items).map((n) => n.id)).toEqual(['a', 'x', 'b', 'c']);
    expect(d.items.find((i) => i.id === 'x')!.folderId).toBe('c1');
  });
  it('drops the order when a note moves to the Library', () => {
    expect(moveToLibrary(placePinned(mk(), 'c', 'a'), 'c', null).items.find((i) => i.id === 'c')!.pinOrder).toBeUndefined();
  });
});

import { setFoldLocks, startFolds } from '../src/lib/foldLocks';
describe('locked folds', () => {
  it('a page opens with only its locked sections folded, a remount keeps what was open', () => {
    expect([...startFolds(undefined, ['H2:A:0'])]).toEqual(['H2:A:0']);
    expect([...startFolds(new Set(['H2:B:0']), ['H2:A:0'])].sort()).toEqual(['H2:A:0', 'H2:B:0']);
    expect(startFolds(undefined, undefined).size).toBe(0);
  });
  it('locks and unlocks on the item without touching updatedAt, dropping locks of vanished headings', () => {
    const n = newNote({ content: '## A\n\nx\n\n## B\n\ny' });
    const d = { ...emptyDataset(), items: [n] };
    const a = setFoldLocks(d, n.id, ['H2:A:0'], true);
    expect(a.items[0].foldLocks).toEqual(['H2:A:0']);
    expect(a.items[0].updatedAt).toBe(n.updatedAt);
    expect(setFoldLocks(a, n.id, ['H2:A:0'], true)).toBe(a);
    const b = setFoldLocks(a, n.id, ['H2:B:0'], true, ['H2:B:0']);
    expect(b.items[0].foldLocks).toEqual(['H2:B:0']);
    expect(setFoldLocks(b, n.id, ['H2:B:0'], false).items[0].foldLocks).toBeUndefined();
    expect(setFoldLocks(d, 'nope', ['x'], true)).toBe(d);
  });
});

describe('renaming a note from a list', () => {
  it('keeps the name at the next edit: it counts as typed', () => {
    expect(renameNote({ title: 'First line', autoTitle: true, content: 'First line\nmore' }, 'Mine')).toEqual({ title: 'Mine', autoTitle: false, content: 'First line\nmore' });
  });
  it('takes the old name\'s heading out of the text', () => {
    expect(renameNote({ title: 'Old', content: '# Old\n\ntext' }, 'New').content).toBe('text');
  });
});

describe('a note that starts with a gallery', () => {
  const pics = '![Cell wall](file:b_1) A caption\n![](file:b_2)';
  it('is named after the first header, else after the number of pictures, never after the code', () => {
    expect(titleFrom(`::: gallery m\n${pics}\n:::\n\nText below`)).toBe('Cell wall');
    expect(titleFrom('::: gallery l scroll\n![](file:b_1)\n![](file:b_2)\n:::')).toBe('Gallery, 2 pictures');
    expect(titleFrom('::: gallery s\n![](file:b_1)\n:::')).toBe('Gallery, 1 picture');
  });
  it('an empty gallery gives no name: the text below does, else the note is Untitled', () => {
    expect(titleFrom('::: gallery m\n:::')).toBe(UNTITLED);
    expect(titleFrom('::: gallery m\n:::\n\nShopping')).toBe('Shopping');
  });
  it('text above it names the note as before', () => expect(titleFrom(`Lab day\n\n::: gallery m\n${pics}\n:::`)).toBe('Lab day'));
  it('old titles with the code are taken again, own ones stay', () => {
    const i = { kind: 'note', title: '::: gallery m', content: `::: gallery m\n${pics}\n:::`, autoTitle: true } as Item;
    expect(freshTitle(i).title).toBe('Cell wall');
    const own = { ...i, autoTitle: false };
    expect(freshTitle(own)).toBe(own);
  });
  it('previews show its words and no code', () => expect(snippet(`Hi\n\n::: gallery m\n${pics}\n:::`, 'x')).toBe('Hi Cell wall A caption'));
});
