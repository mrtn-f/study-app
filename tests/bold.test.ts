import { describe, expect, it } from 'vitest';
import { autoCollapse, kindWord, shortName } from '../src/lib/bold';
import { notesPrefs, recentRows, recentView } from '../src/lib/homePrefs';

describe('design B · Bold', () => {
  it('shortens folder names for the slim bar', () => {
    expect(shortName('Linear Algebra')).toBe('LIN');
    expect(shortName('a b')).toBe('AB');
    expect(shortName('Übung 3')).toBe('ÜBU');
    expect(shortName('…')).toBe('…');
  });
  it('names a file by its kind and collapses unless switched off', () => {
    expect([kindWord('pdf'), kindWord('note'), kindWord('notebook')]).toEqual(['PDF', 'FILE', 'NOTEBOOK']);
    expect([kindWord('note', true), kindWord('pdf', true)]).toEqual(['NOTE', 'PDF']);
    expect(autoCollapse({})).toBe(true);
    expect(autoCollapse({ 'bold.collapse': '0' })).toBe(false);
  });
});

describe('start page preferences', () => {
  it('fall back to cards in two rows and notes with their text', () => {
    expect([recentView({}), recentRows({})]).toEqual(['cards', 'two']);
    expect(recentView({ 'lib.recentView': 'nonsense' })).toBe('cards');
    expect(notesPrefs({})).toMatchObject({ heads: false, temp: true, pinRows: 1, latestRows: 2 });
  });
});
