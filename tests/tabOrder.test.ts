import { describe, expect, it } from 'vitest';
import { dropIndex, placeAt, swapTab } from '../src/lib/tabOrder';

const tabs = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
const ids = (t: { id: string }[]) => t.map((x) => x.id).join('');

describe('tab order', () => {
  it('moves a tab both ways and keeps it when dropped where it is', () => {
    expect(ids(placeAt(tabs, tabs[0], 3))).toBe('bca');
    expect(ids(placeAt(tabs, tabs[2], 0))).toBe('cab');
    expect(ids(placeAt(tabs, tabs[1], 1))).toBe('abc');
    expect(ids(placeAt(tabs, tabs[1], 2))).toBe('abc');
  });
  it('takes a tab from another window in', () => {
    expect(ids(placeAt(tabs, { id: 'x' }, 1))).toBe('axbc');
  });
  it('finds the drop place from the pointer', () => {
    const boxes = [{ left: 0, width: 100 }, { left: 100, width: 100 }];
    expect([dropIndex(boxes, 10), dropIndex(boxes, 60), dropIndex(boxes, 190)]).toEqual([0, 1, 2]);
  });
  it('puts the start page where the closed file was (back arrow)', () => {
    expect(ids(swapTab(tabs, 'b', { id: 'h' }))).toBe('ahc');
  });
});
