// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { emptyDataset } from '../src/types';
import { dropEmptyDrafts, isEmptyNote, moveToLibrary, newNote, noteFileIds, notesIn, snippet, splitTitleLine, titleFrom, uncreate, UNTITLED } from '../src/lib/notes';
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
