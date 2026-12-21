import { describe, expect, it } from 'vitest';
import { findQuote, onWhat, picKey, picLabel, together } from '../src/lib/comments';
import type { NoteComment } from '../src/types';

const cm = (o: Partial<NoteComment>): NoteComment => ({ id: 'c', quote: 'Picture', text: 'x', createdAt: 1, ...o });

describe('comments on pictures', () => {
  it('keeps short sources and hashes long data: URLs', () => {
    expect(picKey('file:abc123')).toBe('file:abc123');
    const long = 'data:image/png;base64,' + 'A'.repeat(1000);
    expect(picKey(long)).toMatch(/^h:[0-9a-z]+:1022$/);
    expect(picKey(long)).toBe(picKey(long));
    expect(picKey(long)).not.toBe(picKey(long + 'B'));
  });
  it('labels pictures by their header or as "Picture"', () => {
    expect(picLabel('  Tree   fern ')).toBe('Tree fern');
    expect(picLabel('')).toBe('Picture');
    expect(onWhat(cm({ pic: 'file:a' }))).toBe('[picture]');
    expect(onWhat(cm({ pic: 'file:a', quote: 'Tree fern' }))).toBe('[picture “Tree fern”]');
    expect(onWhat(cm({ quote: 'some  words' }))).toBe('“some words”');
  });
  it('never matches a picture comment against the words of the text', () => {
    expect(findQuote('APictureofaleaf', cm({ pic: 'file:a' }))).toBeNull();
    expect(findQuote('APictureofaleaf', cm({}))).toEqual([1, 8]);
  });
  it('groups comments on the same picture', () => {
    const list = [cm({ id: 'a', pic: 'file:a' }), cm({ id: 'b', pic: 'file:a' }), cm({ id: 'c', pic: 'file:a', picN: 1 }), cm({ id: 'd' })];
    expect(together(list, 'a')).toEqual(['a', 'b']);
    expect(together(list, 'd')).toEqual(['d']);
  });
});

import { migratePictureAsks } from '../src/lib/comments';
import type { Item } from '../src/types';

describe('old picture answers become picture comments', () => {
  const base = (content: string, quote: string): Item =>
    ({ id: 'i', kind: 'note', title: 'L2', folderId: null, createdAt: 1, updatedAt: 1, content, asks: [{ id: 'ak1', q: 'What is this?', a: 'A tree.', at: 5, quote }, { id: 'ak2', q: 'Doc?', a: 'Yes', at: 6 }] }) as Item;
  it('finds the picture by its header', () => {
    const it2 = migratePictureAsks(base('# L2\n\n![|360](file:aaa)\n\n::: gallery m\n![Tree](file:bbb "crop:50,50,1") Cap\n![Leaf](file:ccc)\n:::\n', 'Picture “Tree”'));
    expect(it2.asks?.map((a) => a.id)).toEqual(['ak2']);
    expect(it2.comments).toEqual([{ id: 'cm-ak1', quote: 'Tree', pic: 'file:bbb', text: 'A tree.', ai: { q: 'What is this?' }, createdAt: 5 }]);
    expect(migratePictureAsks(it2)).toBe(it2);
  });
  it('takes the only picture for "A picture", and leaves unclear ones alone', () => {
    expect(migratePictureAsks(base('text ![](file:aaa) more', 'A picture')).comments?.[0].pic).toBe('file:aaa');
    const two = base('![](file:aaa)\n![](file:bbb)', 'A picture');
    expect(migratePictureAsks(two)).toBe(two);
  });
});
