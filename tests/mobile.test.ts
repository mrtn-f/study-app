// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { parsePages, newSheet } from '../src/lib/notebook';
import { fileIdsOf } from '../src/lib/files';
import { strokesNear } from '../src/components/InkSurface';
import { decodeCode } from '../src/native/sync';
import { merge3 } from '../src/lib/merge';
import type { InkStroke } from '../src/types';

describe('notebooks', () => {
  it('reads page ranges', () => {
    expect(parsePages('1-3, 5', 10)).toEqual([1, 2, 3, 5]);
    expect(parsePages('4-2 9 12', 10)).toEqual([2, 3, 4, 9]);
    expect(parsePages('x, 0', 10)).toEqual([]);
  });
  it('counts the files notebook pages use, so they are synced and never cleaned up', () => {
    const sheet = { ...newSheet('blank'), bg: { fileId: 'bPdf', kind: 'pdf' as const, page: 2 }, images: [{ id: 'm', fileId: 'bImg', x: 0, y: 0, w: 1, h: 1 }] };
    const ids = fileIdsOf({ items: [{ fileId: 'bA' }, { sheets: [sheet] }], bin: [{ items: [{ fileId: 'bBin' }] }] });
    expect([...ids].sort()).toEqual(['bA', 'bBin', 'bImg', 'bPdf']);
  });
  it('merges two devices that each added a page to different notebooks', () => {
    const nb = (id: string, pages: number, t: number) => ({ id, kind: 'notebook', updatedAt: t, sheets: Array.from({ length: pages }, (_, i) => ({ id: `${id}${i}` })) });
    const base = { items: [nb('a', 1, 1), nb('b', 1, 1)] };
    const ipad = { items: [nb('a', 2, 5), nb('b', 1, 1)] };
    const mac = { items: [nb('a', 1, 1), nb('b', 3, 6)] };
    const m = merge3(base, ipad, mac) as typeof base;
    expect(m.items.map((i) => i.sheets.length)).toEqual([2, 3]);
  });
});

describe('ink', () => {
  const s = (pts: [number, number][]): InkStroke => ({ tool: 'pen', color: '#000', width: 0.003, pts: pts.map(([x, y]) => [x, y, 0.5]) });
  it('erases the strokes the eraser touches', () => {
    const strokes = [s([[0.1, 0.1], [0.5, 0.1]]), s([[0.1, 0.5], [0.5, 0.5]])];
    expect(strokesNear(strokes, 0.3, 0.105, 1.414)).toEqual([0]);
    expect(strokesNear(strokes, 0.3, 0.3, 1.414)).toEqual([]);
  });
});

describe('connection code', () => {
  it('decodes the code the Mac copies', () => {
    const code = 'mystudy1:' + btoa(JSON.stringify({ url: 'https://x.azurewebsites.net', token: 't'.repeat(64) }));
    expect(decodeCode(`  ${code}\n`)).toEqual({ url: 'https://x.azurewebsites.net', token: 't'.repeat(64) });
    expect(decodeCode('hello')).toBeNull();
  });
});

describe('iPhone Notes screen', () => {
  it('groups notes by date like Apple Notes', async () => {
    const { byDate, dateGroup } = await import('../src/lib/notes');
    const now = new Date(2026, 11, 19, 10).getTime();
    const d = (days: number) => now - days * 86_400_000;
    expect(dateGroup(d(0), now)).toBe('Today');
    expect(dateGroup(d(1), now)).toBe('Yesterday');
    expect(dateGroup(d(3), now)).toBe('Previous 7 days');
    expect(dateGroup(d(20), now)).toBe('Previous 30 days');
    expect(dateGroup(new Date(2026, 1, 3).getTime(), now)).toBe('February');
    expect(dateGroup(new Date(2025, 4, 3).getTime(), now)).toBe('May 2025');
    const groups = byDate([{ updatedAt: d(0) }, { updatedAt: d(0) }, { updatedAt: d(1) }, { updatedAt: d(40) }], now);
    expect(groups.map((g) => [g.label, g.notes.length])).toEqual([['Today', 2], ['Yesterday', 1], ['November', 1]]);
  });
});
