import { describe, expect, it } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import type { Sheet } from '../src/types';
import { exportName, inkPaths, notebookPdf, pageFileName, paperMarks, parseColor, wrapText, PAGE_W_PT } from '../src/lib/nbExport';
import { parsePages } from '../src/lib/papers';

const sheet = (p: Partial<Sheet> = {}): Sheet => ({ id: 's1', template: 'lined', ratio: Math.SQRT2, ink: [], ...p });
// 1×1 red PNG
const PNG = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg=='), (c) => c.charCodeAt(0));

describe('notebook export: paper', () => {
  it('lined paper has rules every 34 units and a margin line', () => {
    const m = paperMarks(sheet());
    const rules = m.filter((x) => x.kind === 'rect' && x.w === 1000);
    expect(rules.length).toBe(Math.floor((1000 * Math.SQRT2 - 8) / 34) + 1);
    expect(m.some((x) => x.kind === 'rect' && x.x === 90 && x.h > 1000)).toBe(true);
  });
  it('dotted paper is dots, a PDF page has no paper marks, dark paper uses dark colours', () => {
    expect(paperMarks(sheet({ template: 'dotted' })).every((x) => x.kind === 'dot')).toBe(true);
    expect(paperMarks(sheet({ bg: { fileId: 'b', kind: 'pdf', page: 1 } }))).toEqual([]);
    expect(paperMarks(sheet({ dark: true }))[0].color).toBe('#404044');
    expect(paperMarks(sheet({ template: 'blank' }))).toEqual([]);
  });
});

describe('notebook export: helpers', () => {
  it('wraps text like a textarea', () => {
    const w = (s: string) => s.length * 10;
    expect(wrapText('one two three', 75, w)).toEqual(['one two', 'three']);
    expect(wrapText('a\n\nb', 100, w)).toEqual(['a', '', 'b']);
    expect(wrapText('abcdefghij', 40, w)).toEqual(['abcd', 'efgh', 'ij']);
  });
  it('parses colours', () => {
    expect(parseColor('#fff')).toEqual([1, 1, 1, 1]);
    expect(parseColor('#00000080')[3]).toBeCloseTo(0.5, 2);
    expect(parseColor('rgb(255, 0, 0)')).toEqual([1, 0, 0, 1]);
    expect(parseColor('rgba(0,0,255,0.25)')[3]).toBe(0.25);
  });
  it('names files', () => {
    expect(exportName('Algebra: week 3/4')).toBe('Algebra week 3 4');
    expect(pageFileName('Notes', 3, 120, 'png')).toBe('Notes - 003.png');
    expect(parsePages('1-3, 5, 9', 6)).toEqual([1, 2, 3, 5]);
  });
  it('draws pen and marker like the screen', () => {
    const [pen] = inkPaths({ tool: 'pen', pen: 'fountain', color: '#000', width: 0.0028, pts: [[0.1, 0.1, 0.5], [0.2, 0.2, 0.5]] }, 1.4);
    // the fountain pen is a filled, pressure-shaped outline from lib/inkRender.ts (the same as on screen)
    expect(pen).toMatchObject({ mode: 'fill', opacity: 1, color: '#000' });
    expect(pen.d.endsWith('Z')).toBe(true);
    // the ballpoint has one width all along: a line with round ends
    const [ball] = inkPaths({ tool: 'pen', color: '#000', width: 0.0028, pts: [[0.1, 0.1, 0.5], [0.2, 0.2, 0.5]] }, 1.4);
    expect(ball).toMatchObject({ mode: 'stroke', opacity: 1, color: '#000', cap: 'round' });
    const [mk] = inkPaths({ tool: 'marker', color: '#ff0', width: 0.018, pts: [[0, 0, 0.5]] }, 1);
    expect(mk).toMatchObject({ opacity: 0.38, blend: 'multiply', cap: 'butt', width: 18 });
  });
});

describe('notebook export: PDF', () => {
  it('builds one PDF page per sheet, keeping an imported PDF page size, with pictures, text and ink', async () => {
    const src = await PDFDocument.create();
    src.addPage([400, 300]).drawText('Cover', { x: 50, y: 200 });
    src.addPage([500, 700]).drawText('Lecture 3', { x: 50, y: 600 });
    const srcBytes = await src.save();
    const files: Record<string, Uint8Array> = { doc: srcBytes, img: PNG };
    const sheets: Sheet[] = [
      sheet({
        ink: [{ tool: 'pen', color: '#1f2340', width: 0.0028, pts: [[0.1, 0.1, 0.5], [0.5, 0.3, 0.7]] }, { tool: 'marker', color: '#ffe14d', width: 0.018, pts: [[0.1, 0.5, 0.5], [0.8, 0.5, 0.5]] }],
        images: [{ id: 'm', fileId: 'img', x: 0.2, y: 0.2, w: 0.3, h: 0.2 }],
        texts: [{ id: 't', x: 0.1, y: 0.7, w: 0.5, text: 'Eigenvalues are roots' }],
      }),
      sheet({ template: 'grid', dark: true }),
      sheet({ ratio: 1.4, bg: { fileId: 'doc', kind: 'pdf', page: 2 } }),
      sheet({ bg: { fileId: 'gone', kind: 'image' } }),
    ];
    const seen: number[] = [];
    const { bytes, problems } = await notebookPdf(sheets, { file: async (id) => files[id] ?? null }, { title: 'Test', onPage: (d) => seen.push(d) });
    expect(seen).toEqual([1, 2, 3, 4]);
    const out = await PDFDocument.load(bytes);
    expect(out.getPageCount()).toBe(4);
    expect(out.getTitle()).toBe('Test');
    expect(out.getPage(0).getWidth()).toBeCloseTo(PAGE_W_PT, 1);
    expect(out.getPage(0).getHeight()).toBeCloseTo(PAGE_W_PT * Math.SQRT2, 1);
    expect(out.getPage(2).getWidth()).toBeCloseTo(500, 1);
    expect(out.getPage(2).getHeight()).toBeCloseTo(700, 1);
    expect(problems).toEqual(['the picture on page 4 is missing']);
  });
  it('leaves text Helvetica can’t show out with a note when nothing can draw it', async () => {
    const { problems } = await notebookPdf([sheet({ texts: [{ id: 't', x: 0, y: 0, w: 0.5, text: 'λ → ∞ 😀' }] })], { file: async () => null }, { title: 'x', noPaper: true });
    expect(problems[0]).toMatch(/text box on page 1/);
  });
});
