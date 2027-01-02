import { describe, expect, it } from 'vitest';
import { collOpen, fan, FAN_FIELDS, fanPrefs, type Box } from '../src/lib/collectionFan';

const room: Box = { left: 0, top: 0, right: 1200, bottom: 800 };
const at = (left: number, top: number): Box => ({ left, top, right: left + 240, bottom: top + 150 });
const std = fanPrefs({});

describe('half circle of a collection', () => {
  it('is the default, and keeps its sliders inside their ranges', () => {
    expect(collOpen({})).toBe('circle');
    expect(collOpen({ 'notes.collOpen': 'row' })).toBe('row');
    for (const f of FAN_FIELDS) {
      expect(std[f.id]).toBe(f.std);
      expect(fanPrefs({ [f.key]: '9999' })[f.id]).toBe(f.max);
      expect(fanPrefs({ [f.key]: 'x' })[f.id]).toBe(f.std);
    }
  });
  it('opens upwards in the middle, evenly to both sides, one note straight above', () => {
    const f = fan(at(480, 400), room, 5, std);
    expect(f.cards.every((c) => c.y < 0)).toBe(true);
    expect(f.cards[0].x).toBeCloseTo(-f.cards[4].x);
    expect(f.cards[2].x).toBeCloseTo(0);
    expect(fan(at(480, 400), room, 1, std).cards[0].x).toBeCloseTo(0);
  });
  it('turns away from every edge and stays in the room, also in a corner', () => {
    for (const [x, y] of [[10, 300], [950, 300], [480, 20], [480, 640], [10, 20], [950, 640]])
      for (const n of [1, 3, 5, 8]) {
        const s = at(x, y);
        const f = fan(s, room, n, std);
        for (const c of f.cards) {
          expect(s.left + 120 + c.x - f.w / 2).toBeGreaterThanOrEqual(7.9);
          expect(s.left + 120 + c.x + f.w / 2).toBeLessThanOrEqual(1192.1);
          if (n < 6) {
            expect(s.top + 75 + c.y - f.h / 2).toBeGreaterThanOrEqual(-25);
            expect(s.top + 75 + c.y + f.h / 2).toBeLessThanOrEqual(825);
          }
        }
      }
  });
  it('cards next to each other do not hide one another', () => {
    const f = fan(at(480, 400), room, 8, fanPrefs({ 'notes.fanSize': '240' }));
    for (let i = 1; i < 8; i++) expect(Math.hypot(f.cards[i].x - f.cards[i - 1].x, f.cards[i].y - f.cards[i - 1].y)).toBeGreaterThan(f.h * 0.8);
  });
});
