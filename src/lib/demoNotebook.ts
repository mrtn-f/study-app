/*
 * The sample notebook of demo mode / the browser preview: handwriting-like ink (generated, not real writing), a
 * highlighted line, a typed text box, a graph on squared paper and an annotated page of the sample lecture PDF —
 * enough to try the notebook tools and the export (PDF / images) without writing anything first.
 */
import type { InkStroke, Item, Sheet } from '../types';
import { uid } from './ids';

const INK = '#1f2340';
const BLUE = '#2f6fdb';
const RED = '#d6453d';

/** a seeded random number generator, so the sample looks the same every time */
function rng(seed: number) {
  let s = seed;
  return () => ((s = (s * 16807) % 2147483647) - 1) / 2147483646;
}

/** a "word" of cursive-looking loops (a trochoid with wobble) from x along the baseline y, in page fractions */
function scribble(x: number, y: number, letters: number, r: () => number, ratio: number, color = INK, size = 1): InkStroke {
  const pts: [number, number, number][] = [];
  const h = (0.011 * size) / ratio; // x-height as a fraction of the page height
  const adv = 0.0125 * size;
  const steps = letters * 14;
  let tall = 0;
  for (let i = 0; i <= steps; i++) {
    const t = (i / 14) * Math.PI * 2;
    if (i % 14 === 0) tall = r() < 0.22 ? 1.9 : r() < 0.12 ? -0.9 : 1;
    const loop = (1 - Math.cos(t)) / 2;
    const px = x + (i / 14) * adv - Math.sin(t) * adv * 0.32;
    const py = y - loop * h * (tall > 0 ? tall : 1) + (tall < 0 && loop > 0.6 ? h * 0.9 : 0) + (r() - 0.5) * h * 0.04;
    pts.push([px, py, 0.35 + 0.3 * loop + r() * 0.08]);
  }
  return { tool: 'pen', color, width: 0.0026 * size, pts };
}
/** a line of words from x0 to at most x1 */
function line(x0: number, x1: number, y: number, r: () => number, ratio: number, color = INK, size = 1): InkStroke[] {
  const out: InkStroke[] = [];
  let x = x0;
  for (;;) {
    const n = 2 + Math.floor(r() * 6);
    const w = n * 0.0125 * size;
    if (x + w > x1) break;
    out.push(scribble(x, y, n, r, ratio, color, size));
    x += w + 0.022 * size;
  }
  return out;
}
const poly = (pts: [number, number][], color = INK, width = 0.0028): InkStroke => ({ tool: 'pen', color, width, pts: pts.map(([x, y], i) => [x, y, 0.5 + 0.15 * Math.sin(i)]) });
const marker = (x0: number, x1: number, y: number, color = '#ffe14d'): InkStroke => ({ tool: 'marker', color, width: 0.022, pts: [[x0, y, 0.5], [(x0 + x1) / 2, y + 0.0008, 0.5], [x1, y, 0.5]] });

export function demoNotebook(folderId: string | null, pdfFileId: string, now: number): Item {
  const R = Math.SQRT2;
  const r = rng(7);
  // page 1: lined lecture notes
  const rule = (k: number) => (110 + 34 * k - 4) / (1000 * R); // a baseline just above the k-th rule
  const p1: InkStroke[] = [
    ...line(0.11, 0.6, rule(1), r, R, INK, 1.6),
    poly([[0.11, rule(1) + 0.008], [0.35, rule(1) + 0.0085], [0.6, rule(1) + 0.007]], BLUE, 0.003),
    ...[3, 4, 5, 7, 8].flatMap((k) => line(0.11, k === 5 ? 0.55 : 0.9, rule(k), r, R)),
    marker(0.105, 0.52, rule(4) - 0.006),
    ...line(0.15, 0.85, rule(10), r, R, BLUE),
    ...line(0.15, 0.7, rule(11), r, R, BLUE),
    poly(Array.from({ length: 40 }, (_, i) => { const a = (i / 39) * Math.PI * 2.1; return [0.5 + Math.cos(a) * 0.4, rule(10.5) - 0.004 + Math.sin(a) * 0.035] as [number, number]; }), RED, 0.0024),
    ...[14, 15, 16].flatMap((k) => [poly([[0.12, rule(k) - 0.006], [0.125, rule(k) - 0.002]]), ...line(0.15, 0.88, rule(k), r, R)]),
  ];
  const s1: Sheet = {
    id: uid('s'),
    template: 'lined',
    ratio: R,
    ink: p1,
    texts: [{ id: uid('t'), x: 0.56, y: rule(18) - 0.012, w: 0.36, text: 'Exam: Feb 12 — eigenvalues + diagonalisation', color: RED, size: 0.9 }],
  };
  // page 2: a graph on squared paper
  const gx = (v: number) => 0.2 + v * 0.06, gy = (v: number) => 0.42 - v * (0.06 / R);
  const p2: InkStroke[] = [
    poly([[gx(-2.5), gy(0)], [gx(6), gy(0)]]),
    poly([[gx(6) - 0.012, gy(0) - 0.006], [gx(6), gy(0)], [gx(6) - 0.012, gy(0) + 0.006]]),
    poly([[gx(0), gy(-1.5)], [gx(0), gy(5)]]),
    poly([[gx(0) - 0.008, gy(5) + 0.008], [gx(0), gy(5)], [gx(0) + 0.008, gy(5) + 0.008]]),
    poly(Array.from({ length: 50 }, (_, i) => { const v = -1.2 + (i / 49) * 5.4; return [gx(v), gy(0.35 * (v - 1.5) ** 2 - 0.6)] as [number, number]; }), BLUE, 0.0032),
    poly(Array.from({ length: 50 }, (_, i) => { const v = -2 + (i / 49) * 7.5; return [gx(v), gy(0.5 * v + 0.4)] as [number, number]; }), RED, 0.0028),
    ...line(0.55, 0.85, 0.62, r, R),
    ...line(0.55, 0.8, 0.65, r, R),
    poly([[0.53, 0.595], [0.88, 0.595], [0.88, 0.665], [0.53, 0.665], [0.53, 0.595]], RED, 0.0026),
    ...[0.74, 0.77, 0.8].flatMap((y) => line(0.1, 0.9, y, r, R)),
  ];
  const s2: Sheet = { id: uid('s'), template: 'grid', ratio: R, ink: p2, texts: [{ id: uid('t'), x: 0.12, y: 0.06, w: 0.6, text: 'f(x) = 0.35 (x − 1.5)² − 0.6', color: BLUE, size: 1.1 }] };
  // page 3: a slide of the sample lecture PDF (landscape), annotated
  const L = 595 / 842;
  const s3: Sheet = {
    id: uid('s'),
    template: 'blank',
    ratio: L,
    bg: { fileId: pdfFileId, kind: 'pdf', page: 2 },
    ink: [
      marker(0.095, 0.62, 0.297, '#7cc8ff'),
      poly(Array.from({ length: 36 }, (_, i) => { const a = (i / 35) * Math.PI * 2.08; return [0.33 + Math.cos(a) * 0.25, 0.365 + Math.sin(a) * 0.05] as [number, number]; }), RED, 0.0026),
      poly([[0.58, 0.39], [0.66, 0.55], [0.7, 0.6]], RED, 0.0026),
      poly([[0.686, 0.592], [0.7, 0.6], [0.699, 0.583]], RED, 0.0026),
      ...line(0.71, 0.95, 0.63, r, L, RED),
      ...line(0.71, 0.9, 0.68, r, L, RED),
    ],
  };
  return { id: uid('i'), kind: 'notebook', title: 'Lecture 4 handwritten', folderId, createdAt: now - 4e6, updatedAt: now - 2.5e6, lastOpenedAt: now - 2.5e6, sheets: [s1, s2, s3], cover: '#8b7cf0' };
}
