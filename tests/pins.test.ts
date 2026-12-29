import { describe, expect, it } from 'vitest';
import { emptyDataset, type Dataset, type Item, type NoteComment, type Sheet } from '../src/types';
import { findQuote, onWhat, removeComment, restoreComment } from '../src/lib/comments';
import { newPin, pinLabel, pinNumbers } from '../src/lib/pins';
import { merge3 } from '../src/lib/merge';
import { commentsChange } from '../mcp/tools';

const sheet = (id: string): Sheet => ({ id, ratio: 1.414, template: 'blank', ink: [] });
const book: Item = { id: 'nb', kind: 'notebook', title: 'Sketches', folderId: null, createdAt: 0, updatedAt: 0, sheets: [sheet('a'), sheet('b'), sheet('c')] };
const pic: Item = { id: 'im', kind: 'image', title: 'Photo', folderId: null, createdAt: 0, updatedAt: 0, fileId: 'f1' };
const data = (): Dataset => ({ ...emptyDataset(), items: [book, pic] });
const get = (d: Dataset, id = 'nb') => d.items.find((i) => i.id === id)!;

describe('pins', () => {
  it('names a pin by where its page is now', () => {
    const c = newPin(book, 'c1', { x: 0.2, y: 0.4 }, 'b', 'here');
    expect(c.quote).toBe('Page 2');
    expect(pinLabel({ ...book, sheets: [sheet('b'), sheet('a')] }, c)).toBe('Page 1');
    expect(pinLabel({ ...book, sheets: [sheet('x'), sheet('a'), sheet('b')] }, c)).toBe('Page 3');
    expect(pinLabel({ ...book, sheets: [sheet('a')] }, c)).toBe('Deleted page');
    expect(onWhat(c, { ...book, sheets: [sheet('b')] })).toBe('[pin on page 1, 20% across, 40% down]');
    expect(pinLabel(pic, newPin(pic, 'c2', { x: 2, y: -1 }))).toBe('Picture');
    expect(newPin(pic, 'c2', { x: 2, y: -1 }).pin).toEqual({ x: 1, y: 0 });
  });

  it('is never looked for in text, and is numbered in the order made', () => {
    const c = newPin(book, 'c1', { x: 0, y: 0 }, 'a', 't', 5);
    expect(findQuote('Page1', c)).toBeNull();
    expect(pinNumbers([c, newPin(book, 'c0', { x: 0, y: 0 }, 'c', 't', 1)])).toEqual({ c0: 1, c1: 2 });
  });

  it('keeps both pins when two devices add one, and a move on one side', () => {
    const base = data();
    base.items[0] = { ...book, comments: [newPin(book, 'c0', { x: 0.1, y: 0.1 }, 'a', 'old', 1)] };
    const add = (d: Dataset, c: NoteComment, move?: boolean): Dataset => ({
      ...d,
      items: d.items.map((i) => (i.id === 'nb' ? { ...i, comments: [...i.comments!.map((x) => (move ? { ...x, pin: { x: 0.7, y: 0.8 }, sheet: 'c', updatedAt: 9 } : x)), c] } : i)),
    });
    const mine = add(base, newPin(book, 'c1', { x: 0.5, y: 0.5 }, 'b', 'mine', 2), true);
    const theirs = add(base, newPin(book, 'c2', { x: 0.6, y: 0.6 }, 'a', 'theirs', 3));
    const m = merge3(base, mine, theirs);
    const list = get(m).comments!;
    expect(list.map((c) => c.id).sort()).toEqual(['c0', 'c1', 'c2']);
    expect(list.find((c) => c.id === 'c0')).toMatchObject({ pin: { x: 0.7, y: 0.8 }, sheet: 'c' });
  });

  it('deletes and restores with its spot', () => {
    let d = data();
    d.items[0] = { ...book, comments: [newPin(book, 'c1', { x: 0.3, y: 0.3 }, 'b', 'note')] };
    d = restoreComment(removeComment(d, 'nb', 'c1'), 'nb', 'c1');
    expect(get(d).comments![0]).toMatchObject({ sheet: 'b', pin: { x: 0.3, y: 0.3 } });
  });
});

describe('connector: comments on a spot', () => {
  it('adds on a notebook page (with and without a spot) and lists where it is now', () => {
    let d = commentsChange(data(), { document: 'Sketches', action: 'add', page: 3, x: 25, y: 75, text: 'check this' }).d;
    expect(get(d).comments![0]).toMatchObject({ sheet: 'c', pin: { x: 0.25, y: 0.75 } });
    d = commentsChange(d, { document: 'nb', action: 'add', text: 'top' }).d;
    expect(get(d).comments![1]).toMatchObject({ sheet: 'a', pin: { x: 0.94, y: 0.05 } });
    d.items[0] = { ...get(d), sheets: [sheet('c'), sheet('b')] };
    const list = commentsChange(d, { document: 'Sketches', action: 'list' }).msg;
    expect(list).toContain('[pin on page 1, 25% across, 75% down]: check this');
    expect(list).toContain('[pin on deleted page, 94% across, 5% down]: top');
  });

  it('refuses a page that is not there, and puts a picture pin in the middle', () => {
    const d = data();
    const miss = commentsChange(d, { document: 'Sketches', action: 'add', page: 9, text: 'x' });
    expect(miss.d).toBe(d);
    expect(miss.msg).toContain('has 3 page(s)');
    const r = commentsChange(d, { document: 'Photo', action: 'add', text: 'nice' });
    expect(get(r.d, 'im').comments![0]).toMatchObject({ pin: { x: 0.5, y: 0.5 }, quote: 'Picture' });
    expect(get(r.d, 'im').comments![0].sheet).toBeUndefined();
  });
});
