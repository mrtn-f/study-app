import { describe, expect, it } from 'vitest';
import { fitBesideBars } from '../src/components/Comments';

describe('comments beside the "On this page" bars', () => {
  it('moves only the comments when there is free space beside the text', () => {
    expect(fitBesideBars({ width: 1400, room: 300, bars: 16, textMax: 760, canShrink: true })).toEqual({ shift: 16, pad: 0, room: 300 });
  });
  it('then moves the text aside', () => {
    expect(fitBesideBars({ width: 1000, room: 300, bars: 16, textMax: 760, canShrink: true })).toEqual({ shift: 16, pad: 16, room: 300 });
  });
  it('then makes the comments narrower', () => {
    expect(fitBesideBars({ width: 800, room: 240, bars: 16, textMax: 760, canShrink: true })).toEqual({ shift: 16, pad: 0, room: 224 });
  });
  it('changes nothing without bars', () => {
    expect(fitBesideBars({ width: 800, room: 240, bars: 0, textMax: 760, canShrink: true })).toEqual({ shift: 0, pad: 0, room: 240 });
  });
});
