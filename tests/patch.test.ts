/* Only what changed travels and is written (src/lib/patch.ts, parts.ts, inkSize.ts): nothing may get lost or altered on the way. */
import { describe, expect, it } from 'vitest';
import { applyPatch, diff, PatchMismatch, sameJson } from '../src/lib/patch';
import { join, nameOf, partNames, split } from '../src/lib/parts';
import { roundInk, roundStroke } from '../src/lib/inkSize';
import type { InkStroke, Item } from '../src/types';

const wire = <T,>(v: T): T => JSON.parse(JSON.stringify(v));
/** a repeatable random number */
function dice(seed: number) {
  let s = seed;
  return (n: number) => ((s = (Math.imul(s, 1103515245) + 12345) >>> 0), Math.floor((s / 4294967296) * n));
}
const words = ['Zelle', 'Größe', '细胞', '😀', 'x²', '\n', '"', '\\'];

/** a random library and random changes to it */
function library(r: (n: number) => number) {
  const text = (n: number) => Array.from({ length: n }, () => words[r(words.length)]).join(' ');
  const stroke = () => ({ tool: 'pen', color: '#000', width: 0.003, pts: Array.from({ length: 1 + r(5) }, () => [r(1000) / 997, r(1000) / 991, 0.5]) });
  return {
    items: Array.from({ length: r(12) }, (_, i) => ({ id: `i${i}`, title: text(2), content: text(r(120)), tags: ['a'], sheets: Array.from({ length: r(3) }, (_, k) => ({ id: `s${k}`, ink: Array.from({ length: r(8) }, stroke) })) })),
    cards: Array.from({ length: r(30) }, (_, i) => ({ id: `c${i}`, front: text(3), srs: { due: r(9), ease: 2.5 } })),
    reviews: Array.from({ length: r(30) }, (_, i) => ({ cardId: `c${i % 5}`, at: i, rating: r(4) })),
    settings: { ui: { a: '1' } } as Record<string, unknown>,
    make: { text, stroke },
  };
}
function change(d: Record<string, any>, r: (n: number) => number, make: { text: (n: number) => string; stroke: () => unknown }) {
  const n = structuredClone(d);
  for (let k = 1 + r(4); k > 0; k--) {
    const i = n.items[r(n.items.length)];
    const at = r(n.items.length + 1);
    switch (r(12)) {
      case 0: i?.content && (i.content = i.content.slice(0, r(50)) + make.text(3) + i.content.slice(r(60))); break;
      case 1: n.items.splice(at, 0, { id: `n${r(1e6)}`, title: 'new' }); break;
      case 2: n.items.splice(at, 1); break;
      case 3: n.items.reverse(); break;
      case 4: n.cards.forEach((c: any) => r(4) || (c.srs.due += 1)); break;
      case 5: n.reviews.push({ cardId: 'c1', at: 1000 + r(1e6), rating: 3 }); break;
      case 6: i?.sheets?.[0]?.ink.push(make.stroke()); break;
      case 7: i?.sheets?.[0]?.ink.splice(r(4), 1); break;
      case 8: n.settings.ui[`k${r(3)}`] = String(r(9)); break;
      case 9: delete n.settings.ui.a; break;
      case 10: i && (i.starred = i.starred ? undefined : true); break;
      case 11: n.focus = [{ id: 'f' }]; break;
    }
  }
  return n;
}

describe('patches', () => {
  it('3,000 random changes arrive exactly, also after the trip as JSON, and unchanged things stay the same objects', () => {
    for (let seed = 1; seed <= 3000; seed++) {
      const r = dice(seed);
      const { make, ...a } = library(r);
      const b = change(a, r, make);
      const before = JSON.stringify(a);
      const p = diff(a, b);
      if (!p) {
        expect(wire(a)).toEqual(wire(b));
        continue;
      }
      const out = applyPatch(a, wire(p));
      expect(wire(out)).toEqual(wire(b));
      expect(sameJson(out, b)).toBe(true);
      expect(sameJson(a, b)).toBe(false);
      expect(JSON.stringify(a)).toBe(before); // the old version is untouched
      const same = a.cards.findIndex((c, i) => sameJson(c, (b.cards as unknown[])[i]));
      if (same >= 0) expect((out as typeof a).cards[same]).toBe(a.cards[same]);
    }
  });
  it('are small: a stroke, a word, a rating', () => {
    const { make, ...a } = library(dice(5));
    const big = { ...a, items: [{ id: 'n', title: 'N', content: make.text(5000), sheets: [{ id: 's', ink: Array.from({ length: 400 }, make.stroke) }] }] };
    const s = make.stroke();
    const size = (b: object) => JSON.stringify(diff(big, wire(b))).length;
    const it0 = big.items[0];
    expect(size({ ...big, items: [{ ...it0, sheets: [{ id: 's', ink: [...it0.sheets[0].ink, s] }] }] })).toBeLessThan(JSON.stringify(s).length + 120);
    expect(size({ ...big, items: [{ ...it0, content: it0.content.slice(0, 9000) + 'neu' + it0.content.slice(9000) }] })).toBeLessThan(120);
  });
  it('another version is noticed', () => {
    const p = diff({ items: [{ id: 'a', content: 'x'.repeat(300) }] }, { items: [{ id: 'a', content: 'x'.repeat(300) + 'y' }] })!;
    expect(() => applyPatch({ items: [] }, p)).toThrow(PatchMismatch);
    expect(() => applyPatch({ items: [{ id: 'a', content: 'x' }] }, p)).toThrow(PatchMismatch);
    expect(() => applyPatch({}, p)).toThrow(PatchMismatch);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    applyPatch({}, JSON.parse('{"o":{"__proto__":{"o":{"polluted":{"v":1}}}}}'));
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });
});

const page = (n: number, seed = 1): InkStroke[] => {
  const r = dice(seed);
  return Array.from({ length: n }, () => ({ tool: 'pen', color: '#111', width: 0.002, pts: Array.from({ length: 40 }, () => [r(1e9) / 1e9, r(1e9) / 1e9, r(1e9) / 1e9] as [number, number, number]) }));
};
const item = (over: Partial<Item>) => ({ id: 'x', kind: 'notebook', title: 'T', folderId: null, createdAt: 1, updatedAt: 1, ...over }) as Item;

describe('big drawings in files of their own', () => {
  const doc = {
    rev: 3,
    items: [
      item({ id: 'nb', sheets: [{ id: 's1', template: 'lined', ratio: 1.4, ink: page(30) }, { id: 's2', template: 'lined', ratio: 1.4, ink: page(2) }] }),
      item({ id: 'pdf', kind: 'pdf', ink: { '3': page(20, 2) }, wsInk: page(25, 3) }),
      item({ id: 'note', kind: 'note', content: 'the text "$part": "abc" is only text', sketch: page(40, 4) }),
    ],
    bin: [{ id: 'b', items: [item({ id: 'old', sheets: [{ id: 's', template: 'grid', ratio: 1, ink: page(30, 5) }] })] }],
  };
  it('come back exactly as they were; small ones stay where they are', () => {
    const { main, parts } = split(doc);
    const text = JSON.stringify(main);
    expect(parts.size).toBe(5);
    expect(text.length).toBeLessThan(12_000);
    expect(partNames(text).sort()).toEqual([...parts.keys()].sort());
    const files = new Map([...parts].map(([n, t]) => [n, t()]));
    expect(join(JSON.parse(text), (n) => JSON.parse(files.get(n)!))).toEqual(doc);
  });
  it('get another name for the smallest difference, and the same name everywhere', () => {
    const a = JSON.stringify(page(30));
    expect(nameOf(a)).toBe(nameOf(a));
    const seen = new Set([nameOf(a)]);
    for (let i = 0; i < 3000; i++) seen.add(nameOf(a.slice(0, i) + '~' + a.slice(i + 1)));
    expect(seen.size).toBe(3001);
  });
});

describe('pen points', () => {
  it('lose only digits nobody can see, once, and the same way everywhere', () => {
    const i = item({ sheets: [{ id: 's', template: 'blank', ratio: 1.4, ink: page(20) }], ink: { '1': page(3, 9) }, sketch: [{ tool: 'pen', color: '#000', width: 2, pts: [[812.123456, 90.98765, 0.51234]] }] });
    const out = roundInk(i);
    const off = (a: InkStroke[], b: InkStroke[]) => Math.max(...a.flatMap((s, k) => s.pts.flatMap((p, j) => [Math.abs(p[0] - b[k].pts[j][0]), Math.abs(p[1] - b[k].pts[j][1])])));
    expect(off(i.sheets![0].ink, out.sheets![0].ink)).toBeLessThan(0.00000501);
    expect(off(i.sketch!, out.sketch!)).toBeLessThan(0.0051);
    expect(JSON.stringify(out).length).toBeLessThan(JSON.stringify(i).length * 0.7);
    expect(roundInk(out)).toBe(out);
    expect(roundInk(JSON.parse(JSON.stringify(out)))).toEqual(out);
    expect(roundStroke(out.sheets![0].ink[0])).toBe(out.sheets![0].ink[0]);
  });
});
