import { describe, expect, it } from 'vitest';
import { ago, arrowJumps, blockAt, busyRows, describeLeftOff, findBlock, freeSpot, leftOffShown, nearTop, SOLID, snippet, withLeftOff, within } from '../src/lib/leftOff';
import type { Item } from '../src/types';

describe('where you left off', () => {
  it('folds whitespace in block words', () => {
    expect(snippet('  The\n\u00a0Calvin\u200b  cycle ')).toBe('The Calvin cycle');
    expect(snippet('x'.repeat(200))).toHaveLength(80);
  });

  it('finds the block under the reading line', () => {
    const boxes = [
      { top: 0, height: 100 },
      { top: 120, height: 50 },
      { top: 180, height: 300 },
    ];
    expect(blockAt(boxes, 50)).toBe(0);
    expect(blockAt(boxes, 110)).toBe(1); // in the gap: the next block
    expect(blockAt(boxes, 400)).toBe(2);
    expect(blockAt(boxes, 9999)).toBe(2);
    expect(blockAt([], 10)).toBe(-1);
    expect(within(boxes[2], 330)).toBeCloseTo(0.5);
    expect(within(boxes[2], 0)).toBe(0);
  });

  it('matches a saved block by its words, nearest the old position', () => {
    const texts = ['Intro', 'Repeat', 'Light reactions happen in the thylakoid', 'Repeat', 'End'];
    expect(findBlock(texts, { block: 2, text: 'Light reactions happen in the thylakoid' })).toBe(2);
    expect(findBlock(texts, { block: 4, text: 'Repeat' })).toBe(3);
    expect(findBlock(texts, { block: 0, text: 'Repeat' })).toBe(1);
    // text added above: still the same block
    expect(findBlock(['New', ...texts], { block: 2, text: 'Light reactions happen in the thylakoid' })).toBe(3);
    // edited ending: matched by its start
    expect(findBlock(['A', 'Light reactions happen in the stroma, wrong'], { block: 0, text: 'Light reactions happen in the thylakoid' })).toBe(1);
    // gone: the old position, clamped
    expect(findBlock(['a', 'b'], { block: 1, text: 'nothing like it' })).toBe(1);
    expect(findBlock(['a', 'b'], { block: 7, text: 'nothing like it' })).toBe(1);
    expect(findBlock([], { block: 0, text: 'x' })).toBe(-1);
  });

  it('the first screen is not worth a mark', () => {
    expect(nearTop(100, 800)).toBe(true);
    expect(nearTop(600, 800)).toBe(false);
  });

  it('describes a spot', () => {
    expect(describeLeftOff({ at: 0, page: 12, f: 0.5, frac: 0.4 })).toBe('page 12 (middle)');
    expect(describeLeftOff({ at: 0, block: 3, text: 'Short words', f: 0.1, frac: 0.4 })).toBe('at “Short words”');
    expect(describeLeftOff(undefined)).toBe('');
    expect(ago(1000, 1000 + 2 * 3600_000)).toBe('2 h ago');
  });

  it('saving leaves updatedAt alone and can clear', () => {
    const items = [{ id: 'a', kind: 'note', title: 'A', updatedAt: 5 } as Item, { id: 'b', kind: 'note', title: 'B', updatedAt: 6 } as Item];
    const lo = { at: 9, block: 1, text: 'x', f: 0.2, frac: 0.3 };
    const set = withLeftOff(items, 'a', lo);
    expect(set[0].leftOff).toEqual(lo);
    expect(set[0].updatedAt).toBe(5);
    expect(set[1]).toBe(items[1]);
    const cleared = withLeftOff(set, 'a', undefined);
    expect('leftOff' in cleared[0]).toBe(false);
  });

  it('shown unless switched off', () => {
    expect(leftOffShown({})).toBe(true);
    expect(leftOffShown({ 'leftoff.show': '0' })).toBe(false);
  });

  it('↓ jumps only when plain, free and the line is further down', () => {
    const key = { key: 'ArrowDown', metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, repeat: false, defaultPrevented: false };
    const at = { busy: false, y: 3000, scrollTop: 0, clientHeight: 900, scrollHeight: 6000 };
    expect(arrowJumps(key, at)).toBe(true);
    for (const k of ['metaKey', 'ctrlKey', 'altKey', 'shiftKey', 'repeat', 'defaultPrevented']) expect(arrowJumps({ ...key, [k]: true }, at)).toBe(false);
    expect(arrowJumps({ ...key, key: 'ArrowUp' }, at)).toBe(false);
    expect(arrowJumps(key, { ...at, busy: true })).toBe(false);
    // already there, or the line is above
    expect(arrowJumps(key, { ...at, scrollTop: 2700 })).toBe(false);
    expect(arrowJumps(key, { ...at, scrollTop: 4000 })).toBe(false);
    // the end of the document: it can't get any closer
    expect(arrowJumps(key, { ...at, y: 5900, scrollTop: 5100 })).toBe(false);
  });

  const rows = (n: number, ...taken: [number, number, number?][]) => {
    const a = new Array(n).fill(0);
    for (const [from, to, w = SOLID] of taken) a.fill(w, from, to);
    return a;
  };
  it('the line goes in the nearest free strip, never on words or pictures', () => {
    // lines of text 18 px high with 8 px between them
    const text = rows(120, [0, 18], [26, 44], [52, 70], [100, 120]);
    expect(freeSpot(text, 36)).toEqual({ y: 48, gap: 8 });
    expect(freeSpot(text, 22)).toEqual({ y: 22, gap: 8 });
    // the wider strip between paragraphs wins over a slightly nearer line gap
    expect(freeSpot(text, 64)!.gap).toBe(30);
    // in a picture: before or after it, whichever is nearer
    const pic = rows(1000, [100, 900]);
    expect(freeSpot(pic, 300)!.y).toBe(86);
    expect(freeSpot(pic, 700)!.y).toBe(914);
    // nothing free
    expect(freeSpot(rows(50, [0, 50]), 20)).toBeNull();
  });

  it('dense handwriting: the emptiest row nearby, never a picture', () => {
    const ink = rows(1000, [0, 1000, 9], [480, 483, 1], [530, 560]);
    expect(freeSpot(ink, 520, { reach: 100 })!.y).toBeCloseTo(482.5);
    expect(freeSpot(rows(1000, [0, 1000, 9], [500, 540]), 520, { reach: 10 })).toBeNull();
  });

  it('finds the free rows of a drawn page', () => {
    const page = (w: number, h: number, ink: (x: number, y: number) => boolean) => {
      const px = new Uint8ClampedArray(w * h * 4).fill(255);
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (ink(x, y)) px.fill(0, (y * w + x) * 4, (y * w + x) * 4 + 3);
      return px;
    };
    const text = page(20, 30, (x, y) => x > 3 && x % 2 === 0 && (y % 10) < 5);
    expect([...busyRows(text, 20, 30)].map((b, y) => b === (y % 10 < 5 ? 1 : 0))).not.toContain(false);
    // the sides of a table are not free
    const table = page(20, 30, (x, y) => y >= 10 && y < 20 && x >= 2 && x <= 17 && (x === 2 || x === 17 || y === 10 || y === 19));
    expect([...busyRows(table, 20, 30)].join('')).toBe('0'.repeat(10) + '1'.repeat(10) + '0'.repeat(10));
    // a coloured band down the side of every row
    const band = page(20, 30, (x, y) => x < 4 || (y >= 10 && y < 20 && (x + y) % 2 === 0));
    const got = busyRows(band, 20, 30);
    expect([got[5], got[15], got[25]]).toEqual([0, 1, 0]);
  });
});
