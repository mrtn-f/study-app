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
