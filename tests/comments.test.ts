import { describe, expect, it } from 'vitest';
import { addComment, anchorAt, CONFIRM_KEY, confirmDefault, findQuote, historyOf, indexParts, layoutBlocks, openComments, patchComment, removeComment, resolveComment } from '../src/lib/comments';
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
    expect(t).toEqual({ a: 100, b: 170, c: 400 });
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

  it('never moves a block above the top of the page', () => {
    const t = layoutBlocks(
      [
        { id: 'a', want: 0, h: 60 },
        { id: 'b', want: 10, h: 40 },
      ],
      'b',
    );
    expect(t.a).toBe(0);
    expect(t.b).toBe(70);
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
