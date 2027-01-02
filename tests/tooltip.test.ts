import { describe, expect, it } from 'vitest';
import { placeTip, tipParts } from '../src/lib/tooltip';

const view = { width: 1000, height: 700 };
const tip = { width: 200, height: 40 };
const at = (left: number, top: number) => ({ left, top, width: 30, height: 30 });

describe('the app tooltip', () => {
  it('sits under its element, centred, and stays inside the window at every edge', () => {
    expect(placeTip(at(500, 300), tip, view)).toEqual({ left: 415, top: 338 });
    expect(placeTip(at(0, 300), tip, view).left).toBe(8);
    expect(placeTip(at(970, 300), tip, view).left).toBe(792);
    expect(placeTip(at(500, 0), tip, view).top).toBe(38);
    // no room below: above
    expect(placeTip(at(500, 670), tip, view).top).toBe(622);
    // an element as tall as the window: over it, not outside
    expect(placeTip({ left: 10, top: 0, width: 30, height: 700 }, tip, view).top).toBe(652);
  });
  it('finds the keys in a text', () => {
    const keys = (t: string) => tipParts(t).filter((p) => p.key).map((p) => p.text);
    expect(keys('Comment on selected words: ⌘⌥M')).toEqual(['⌘⌥M']);
    expect(keys('Up one folder (⌘↑)')).toEqual(['⌘↑']);
    expect(keys('Move to the Bin (⌫)')).toEqual(['⌫']);
    expect(keys('Search  Ctrl+K')).toEqual(['Ctrl+K']);
    expect(keys('Hide comments (all documents)')).toEqual([]);
    expect(tipParts('New (a quick note: ⌘N)').map((p) => p.text).join('')).toBe('New (a quick note: ⌘N)');
  });
});
