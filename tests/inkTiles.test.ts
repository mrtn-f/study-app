import { afterEach, describe, expect, it, vi } from 'vitest';
import { InkTiles, inkBox, inkDiff, joinBoxes, type Box } from '../src/lib/inkTiles';
import { eraseSegments } from '../src/lib/inkGeom';
import type { InkStroke } from '../src/types';

const line = (x: number, y: number, more: Partial<InkStroke> = {}): InkStroke => ({ tool: 'pen', pen: 'ballpoint', color: '#000', width: 0.003, t: 1, pts: Array.from({ length: 20 }, (_, i) => [x + i * 0.005, y, 0.5]), ...more });
const inside = (a: Box, b: Box) => a[0] >= b[0] && a[1] >= b[1] && a[2] <= b[2] && a[3] <= b[3];

describe('what is painted again', () => {
  const [a, b, c] = [line(0.1, 0.1), line(0.1, 0.5), line(0.6, 0.1)];
  it('a new stroke only comes on top', () => {
    expect(inkDiff([a, b], [a, b, c], 1.4)).toEqual({ add: [c], dirty: [] });
    expect(inkDiff([a, b], [a, b], 1.4)).toEqual({ add: [], dirty: [] });
  });
  it('an erased stroke repaints its own box and nothing else', () => {
    const { add, dirty } = inkDiff([a, b, c], [a, c], 1.4);
    expect(add).toEqual([]);
    expect(dirty).toEqual([inkBox(b, 1.4)]);
  });
  it('the pieces the eraser leaves lie in the box of the stroke they come from', () => {
    const next = eraseSegments([a, b, c], [0.14, 0.45], [0.14, 0.55], 1.4, 0.008)!;
    expect(next.length).toBe(4);
    const { dirty } = inkDiff([a, b, c], next, 1.4);
    expect(dirty.length).toBe(1);
    expect(dirty.some((d) => inside(inkBox(b, 1.4), d))).toBe(true);
  });
  it('undo of an erased stroke in the middle paints it back in its place', () => {
    expect(inkDiff([a, c], [a, b, c], 1.4).dirty).toEqual([inkBox(b, 1.4)]);
  });
  it('a changed stroke repaints where it was and where it is', () => {
    const moved = { ...b, pts: b.pts.map(([x, y, p]) => [x + 0.4, y + 0.2, p] as [number, number, number]) };
    const { dirty } = inkDiff([a, b, c], [a, moved, c], 1.4);
    for (const s of [b, moved]) expect(dirty.some((d) => inside(inkBox(s, 1.4), d))).toBe(true);
  });
});

describe('boxes', () => {
  it('cover the ink with its width; arrows their head', () => {
    const [x0, y0, x1, y1] = inkBox(line(0.1, 0.1, { tool: 'marker', width: 0.02 }), 1.4);
    expect(x0).toBeLessThan(90);
    expect(y0).toBeLessThan(130);
    expect(x1).toBeGreaterThan(205);
    expect(y1).toBeGreaterThan(150);
    const arrow = inkBox(line(0.1, 0.1, { shape: 'arrow' }), 1.4);
    expect(arrow[2]).toBeGreaterThan(195 + 14);
  });
  it('that touch are painted once', () => {
    expect(joinBoxes([[0, 0, 10, 10], [20, 0, 30, 10], [8, 5, 22, 6]])).toEqual([[0, 0, 30, 10]]);
    expect(joinBoxes([[0, 0, 10, 10], [20, 0, 30, 10]]).length).toBe(2);
  });
});

/** as much of a page as the tiles need: canvases that note what was drawn on them */
function fakePage(w: number, h: number) {
  const el = (tag = 'div'): any => {
    const e: any = { tag, style: {}, kids: [] as any[], width: 0, height: 0, offsetWidth: w, offsetHeight: h, drawn: 0 };
    e.append = (...k: any[]) => k.forEach((x) => ((x.up = e), e.kids.push(x)));
    e.prepend = e.append;
    e.remove = () => e.up && (e.up.kids = e.up.kids.filter((x: any) => x !== e));
    e.closest = () => null;
    e.getBoundingClientRect = () => ({ left: 0, top: 0, right: w, bottom: h, width: w, height: h });
    e.getContext = (_: string, o?: any) => ((e.soft = !!o?.willReadFrequently), (e.ctx ??= new Proxy({ canvas: e } as any, { get: (t, k) => (k in t ? t[k] : k === 'drawImage' ? () => void e.drawn++ : () => {}), set: (t, k, v) => ((t[k] = v), true) })));
    return e;
  };
  vi.stubGlobal('document', { createElement: el });
  vi.stubGlobal('window', { devicePixelRatio: 2, addEventListener() {}, removeEventListener() {}, clearTimeout() {}, setTimeout: () => 0 });
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  vi.stubGlobal('Path2D', class { moveTo() {} lineTo() {} closePath() {} });
  vi.stubGlobal('DOMRect', class { left = 0; top = 0; right = w; bottom = h; });
  vi.stubGlobal('innerWidth', w);
  vi.stubGlobal('innerHeight', h);
  // the shared painter never gets a turn, as while someone writes
  vi.stubGlobal('requestAnimationFrame', () => 1);
  const canvases = (e: any): any[] => (e.style.visibility === 'hidden' ? [] : [...(e.tag === 'canvas' ? [e] : []), ...e.kids.flatMap(canvases)]);
  return { root: el(), canvases };
}

describe('a new stroke is on the page at once, however busy the pen is', () => {
  afterEach(() => vi.unstubAllGlobals());
  it('on an empty page, whose tiles were never painted', () => {
    const { root, canvases } = fakePage(800, 1120);
    const t = new InkTiles(root, 1.4);
    t.show([], 1.4);
    t.show([line(0.1, 0.1)], 1.4);
    const seen = canvases(root);
    expect(seen.length).toBeGreaterThan(0);
    expect(seen.every((c) => c.drawn === 1 && !c.soft)).toBe(true);
    // the second one comes on top, no tile is made twice
    t.show([line(0.1, 0.1), line(0.1, 0.12)], 1.4);
    expect(canvases(root).length).toBe(seen.length);
  });
});
