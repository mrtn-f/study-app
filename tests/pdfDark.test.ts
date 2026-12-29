import { describe, expect, it } from 'vitest';
import { imageBoxes, inkOnDark, toggleDarkPages } from '../src/lib/pdfDark';
import type { Dataset } from '../src/types';

const names = ['save', 'restore', 'transform', 'clip', 'eoClip', 'constructPath', 'paintFormXObjectBegin', 'paintFormXObjectEnd', 'beginGroup', 'endGroup', 'beginAnnotation', 'endAnnotation', 'paintImageXObject', 'paintInlineImageXObject', 'paintInlineImageXObjectGroup', 'paintImageXObjectRepeat', 'paintImageMaskXObject'];
const OPS = Object.fromEntries(names.map((n, i) => [n, i + 1]));
// a 100 × 200 page, y upwards in the PDF and downwards on screen
const VIEW = [1, 0, 0, -1, 0, 200];
type Op = [string, ...unknown[]];
const boxes = (...ops: Op[]) => imageBoxes({ fnArray: ops.map((o) => OPS[o[0]]), argsArray: ops.map((o) => o.slice(1)) }, OPS, VIEW, 100, 200).map((p) => p.box.map((v) => +v.toFixed(4)));
/** cm + Do: an image `w` × `h` with its lower left corner at x,y */
const img = (x: number, y: number, w: number, h: number): Op[] => [['save'], ['transform', w, 0, 0, h, x, y], ['paintImageXObject', 'img', 10, 10], ['restore']];

describe('where the pictures of a page are', () => {
  it('places an image in page fractions, y from the top', () => {
    expect(boxes(...img(10, 100, 50, 40))).toEqual([[0.1, 0.3, 0.5, 0.2]]);
  });
  it('nests transforms and undoes them on restore', () => {
    expect(boxes(['save'], ['transform', 2, 0, 0, 2, 10, 20], ...img(5, 5, 20, 20), ['restore'], ...img(0, 0, 50, 50))).toEqual([
      [0.2, 0.65, 0.4, 0.2],
      [0, 0.75, 0.5, 0.25],
    ]);
  });
  it('applies a form’s matrix, clips to its box and leaves it again', () => {
    expect(boxes(['paintFormXObjectBegin', [1, 0, 0, 1, 20, 40], [0, 0, 30, 30]], ...img(0, 0, 60, 60), ['paintFormXObjectEnd'], ...img(0, 0, 50, 50))).toEqual([
      [0.2, 0.65, 0.3, 0.15],
      [0, 0.75, 0.5, 0.25],
    ]);
  });
  it('keeps to a clip path (a cropped picture)', () => {
    expect(boxes(['save'], ['clip'], ['constructPath', 0, [], [10, 100, 30, 140]], ['transform', 80, 0, 0, 80, 0, 80], ['paintImageXObject'], ['restore'])).toEqual([[0.1, 0.3, 0.2, 0.2]]);
  });
  it('treats an image over nearly the whole page as paper, also in strips', () => {
    expect(boxes(...img(0, 0, 100, 200))).toEqual([]);
    expect(boxes(...img(2, 5, 96, 190))).toEqual([]);
    expect(boxes(...img(0, 0, 100, 50), ...img(0, 50, 100, 50), ...img(0, 100, 100, 50), ...img(0, 150, 100, 50))).toEqual([]);
    // two big photos on a slide stay photos
    expect(boxes(...img(0, 0, 100, 90), ...img(0, 100, 100, 90))).toHaveLength(2);
  });
  it('ignores tiny images, image masks and what lies off the page', () => {
    expect(boxes(...img(10, 10, 5, 5), ['paintImageMaskXObject', {}], ...img(200, 10, 50, 50))).toEqual([]);
  });
  it('finds inline, grouped, repeated and annotation images', () => {
    expect(boxes(['transform', 50, 0, 0, 50, 0, 0], ['paintInlineImageXObject', {}])).toHaveLength(1);
    expect(boxes(['paintInlineImageXObjectGroup', {}, [{ transform: [20, 0, 0, 20, 0, 0] }, { transform: [20, 0, 0, 20, 50, 0] }]])).toHaveLength(2);
    expect(boxes(['paintImageXObjectRepeat', 'i', 20, 20, [0, 0, 50, 0]])).toHaveLength(2);
    expect(boxes(['transform', 9, 0, 0, 9, 0, 0], ['beginAnnotation', 'a', [10, 100, 60, 140], [1, 0, 0, 1, 10, 100], [50, 0, 0, 40, 0, 0]], ['paintImageXObject'], ['endAnnotation'])).toEqual([[0.1, 0.3, 0.5, 0.2]]);
  });
});

describe('the switch and the ink', () => {
  it('sets and removes only the flag', () => {
    let d = { items: [{ id: 'a', updatedAt: 1, lastOpenedAt: 2 }] } as unknown as Dataset;
    const update = (fn: (x: Dataset) => Dataset) => void (d = fn(d));
    toggleDarkPages(update, 'a');
    expect(d.items[0]).toEqual({ id: 'a', updatedAt: 1, lastOpenedAt: 2, darkPages: true });
    toggleDarkPages(update, 'a');
    expect(d.items[0]).toEqual({ id: 'a', updatedAt: 1, lastOpenedAt: 2 });
  });
  it('lightens only ink too dark for dark paper', () => {
    expect(inkOnDark('#000000')).toBe('hsl(0 0% 88%)');
    expect(inkOnDark('#1f2340')).toMatch(/^hsl\(233 35% 81%\)$/);
    expect(inkOnDark('#d6453d')).toBe('#d6453d');
    expect(inkOnDark('#f4f4f8')).toBe('#f4f4f8');
  });
});
