import { describe, expect, it } from 'vitest';
import { examName, ringsFor, roadFor, roadStart, spread, TILE_GAP, tilesFor, wave } from '../src/lib/examFigures';
import { addWidget, DESIGNS, newWidget, profilesOf, PROFILES, setLayout, sizeOf } from '../src/lib/homeGrid';

const NOW = new Date(2027, 0, 2, 4);
const SIZES = [[130, 66], [150, 180], [320, 180], [320, 66], [560, 180], [1100, 150], [1100, 66], [300, 500]];
describe('the Exams widget as pictures', () => {
  it('whatever the box, something is shown and nothing sticks out', () => {
    for (const [w, h] of SIZES)
      for (let all = 1; all <= 9; all++) {
        const r = ringsFor(all, w, h);
        const rows = Math.ceil(r.n / r.cols);
        expect(r.n).toBeGreaterThan(0);
        expect(r.d * r.cols).toBeLessThanOrEqual(w);
        expect((r.d + (r.beside ? 0 : 30)) * rows).toBeLessThanOrEqual(h);
        const t = tilesFor(all, w, h);
        const tr = Math.ceil(t.n / t.cols);
        expect(t.n).toBeGreaterThan(0);
        expect(t.w * t.cols + TILE_GAP * (t.cols - 1)).toBeLessThanOrEqual(w + 0.01);
        expect(t.h * tr + TILE_GAP * (tr - 1)).toBeLessThanOrEqual(h + 0.01);
        const road = roadFor(Array.from({ length: all }, (_, i) => 5 + i), [5], NOW, w, h);
        expect(road.stops.length).toBeGreaterThan(0);
        for (const s of road.stops) expect(s.x - road.pin / 2 >= -0.01 && s.x + road.pin / 2 <= w + 0.01).toBe(true);
      }
  });
  it('a large box shows all of them', () => {
    expect(ringsFor(4, 560, 180)).toMatchObject({ n: 4, cols: 4, beside: false });
    expect(tilesFor(3, 560, 180)).toMatchObject({ n: 3, cols: 3 });
  });
  it('the road keeps the distances, near ones are moved apart', () => {
    const r = roadFor([16, 24, 48], [16, 24, 48], NOW, 1000, 150);
    expect(r.today / r.stops[2].at).toBeCloseTo(14 / 62);
    expect((r.stops[1].at - r.today) / (r.stops[2].at - r.today)).toBeCloseTo(0.5);
    expect(r.months.map((m) => m.label)).toEqual(['Feb']);
    expect(r.stops.map((s) => s.x)).toEqual(r.stops.map((s) => s.at));
    const near = roadFor([20, 21, 40], [20, 21, 40], NOW, 1000, 150);
    expect(near.stops[1].x - near.stops[0].x).toBeGreaterThanOrEqual(88);
    expect(spread([95, 98, 100], 20, 10, 100)).toEqual([60, 80, 100]);
  });
  it('the road starts a month before the first exam, or a few days before today', () => {
    expect(roadStart([10, 20])).toBe(-20);
    expect(roadStart([45, 52])).toBe(-4);
    expect(roadStart([0])).toBe(-30);
    // last term's exams don't count
    expect(roadStart([-160, -5])).toBe(-4);
    expect(roadStart([-160, 6])).toBe(-24);
  });
  it('in a long phase the month goes as the first exam comes near', () => {
    expect([45, 30, 14, 3, 0, -10].map((n) => roadStart([n, n + 20, n + 42]))).toEqual([-4, -4, -16, -15, -14, -11]);
    // a short phase: half
    expect(roadStart([-2, 2, 9])).toBe(-9);
    // near the end a week stays
    expect(roadStart([-40, -20, 2])).toBe(-7);
  });
  it('the glass is as full as what is known', () => {
    expect(wave(100, 200, 25)).toContain('M0 150');
    expect(wave(100, 200, 100)).toMatch(/^M0 0Q.* 0V200H0Z$/);
  });
  it('the name without the word exam', () => {
    expect(['Linear Algebra exam', 'Klausur Bio', 'Statistik Klausur', 'Exam'].map(examName)).toEqual(['Linear Algebra', 'Klausur Bio', 'Statistik', 'Exam']);
  });
});
describe('a widget in several designs', () => {
  it('each design starts in its own size, on every width, and is kept', () => {
    for (const d of DESIGNS.exams!) {
      const w = newWidget('exams', 12, { opt: d.id });
      expect([w.w, w.h]).toEqual(d.size);
      const p = setLayout({ id: 'p', name: 'x', layouts: { 2: [] } }, 12, addWidget([], w, 12));
      expect(p.layouts[2]![0]).toMatchObject({ opt: d.id, ...sizeOf('exams', 2, d.id) });
      expect(profilesOf({ [PROFILES]: JSON.stringify([p]) })[0].layouts[12]![0].opt).toBe(d.id);
    }
  });
});
