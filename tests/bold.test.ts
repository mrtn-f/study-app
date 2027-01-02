import { describe, expect, it } from 'vitest';
import { autoCollapse, BAR_FILES, BAR_OPEN, BAR_PLACE, BAR_SLIM, barClasses, kindWord, shortName, softName } from '../src/lib/bold';
import { notesPrefs, recentRows, recentView } from '../src/lib/homePrefs';

describe('design B · Bold', () => {
  it('shortens folder names for the slim bar', () => {
    expect(shortName('Linear Algebra')).toBe('LIN');
    expect(shortName('a b')).toBe('AB');
    expect(shortName('Übung 3')).toBe('ÜBU');
    expect(shortName('…')).toBe('…');
  });
  it('writes files and notes there in small letters', () => {
    expect(softName('Welcome to Notes')).toBe('wel');
    expect(softName('01 – Übung')).toBe('01ü');
    expect(softName('…')).toBe('…');
  });
  it('shows everything in its place unless switched off, each switch for itself', () => {
    expect(barClasses({})).toBe('soft');
    expect(barClasses({ [BAR_FILES]: '0' })).toBe('');
    expect(barClasses({ [BAR_PLACE]: '0' })).toBe('soft pack');
    expect(barClasses({ [BAR_SLIM]: '0' })).toBe('no-slim soft');
    expect(barClasses({ [BAR_OPEN]: '0' })).toBe('no-open soft');
    expect(barClasses({ [BAR_SLIM]: '1', [BAR_OPEN]: '1', [BAR_FILES]: '1', [BAR_PLACE]: '1' })).toBe('soft');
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
