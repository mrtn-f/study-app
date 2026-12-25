import { describe, expect, it } from 'vitest';
import { fitBesideBars } from '../src/components/Comments';

// text box: 40 px padding each side + the right padding 40 + room + pad; column: right 16 + shift, width room - 36
const place = (width: number, f: { shift: number; pad: number; room: number }, textMax = 760) => {
  const P = 40 + f.room + f.pad;
  const box = width - 40 - P;
  const tw = Math.min(textMax, box);
  const textLeft = 40 + (box - tw) / 2;
  const colRight = width - 16 - f.shift;
  return { textLeft, textRight: textLeft + tw, colLeft: colRight - (f.room - 36), colRight };
};

describe('comments beside the text and the "On this page" bars', () => {
  it('keeps the text at its usual spot and puts the comments close beside it when there is room', () => {
    const f = fitBesideBars({ width: 1600, room: 300, bars: 16, textMax: 760, canShrink: true });
    const p = place(1600, f);
    expect(p.textLeft).toBe((1600 - 760) / 2);
    expect(p.colLeft - p.textRight).toBe(28);
    expect(p.colRight).toBeLessThanOrEqual(1600 - 16 - 16);
  });
  it('moves the text left only as far as needed, comments stay clear of the bars', () => {
    const f = fitBesideBars({ width: 1150, room: 300, bars: 16, textMax: 760, canShrink: true });
    const p = place(1150, f);
    expect(p.textLeft).toBeLessThan((1150 - 760) / 2);
    expect(p.textLeft).toBeGreaterThanOrEqual(40);
    expect(p.colRight).toBe(1150 - 16 - 16);
    expect(p.colLeft - p.textRight).toBe(28);
  });
  it('then narrows the text, then the comments', () => {
    const a = fitBesideBars({ width: 1000, room: 300, bars: 16, textMax: 760, canShrink: true });
    const pa = place(1000, a);
    expect(pa.textRight - pa.textLeft).toBeGreaterThanOrEqual(480);
    expect(a.room).toBe(300);
    const b = fitBesideBars({ width: 760, room: 240, bars: 16, textMax: 760, canShrink: true });
    expect(b.room).toBeLessThan(240);
    expect(place(760, b).textRight - place(760, b).textLeft).toBe(480);
  });
  it('keeps the collapsed icons at the edge, clear of the bars', () => {
    expect(fitBesideBars({ width: 1400, room: 52, bars: 16, textMax: 760, canShrink: false }).shift).toBe(16);
    expect(fitBesideBars({ width: 1400, room: 52, bars: 0, textMax: 760, canShrink: false })).toEqual({ shift: 0, pad: 0, room: 52 });
  });
  it('leaves the text where it is when the comments are hidden; only a text narrowed for them grows, to the right', () => {
    for (const width of [820, 1000, 1150, 1400, 1900])
      for (const bars of [0, 16]) {
        const room = width >= 980 ? 300 : 240;
        const on = place(width, fitBesideBars({ width, room, bars, textMax: 760, canShrink: true }));
        const off = place(width, fitBesideBars({ width, room: 52, bars, textMax: 760, canShrink: false, like: room }));
        expect(off.textLeft).toBeCloseTo(on.textLeft, 0);
        expect(off.textRight).toBeGreaterThanOrEqual(on.textRight - 1);
        expect(off.textRight).toBeLessThanOrEqual(width - 40 - 52 - bars + 40);
      }
  });
});
