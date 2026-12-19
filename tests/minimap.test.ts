import { describe, expect, it } from 'vitest';
import { barStep, currentSection } from '../src/components/PageMinimap';

describe('On this page: section in view', () => {
  it('is the last heading above the line', () => {
    expect(currentSection([-400, -50, 80, 600], 120)).toBe(2);
    expect(currentSection([-400, -50, 300, 600], 120)).toBe(1);
  });
  it('lights the first heading above the first section', () => {
    expect(currentSection([200, 600], 120)).toBe(0);
  });
  it('skips headings hidden in folded sections', () => {
    expect(currentSection([null, -20, null, 500], 120)).toBe(1);
    expect(currentSection([null, 300], 120)).toBe(1);
  });
});

describe('barStep', () => {
  it('spaces few headings widely and many closely, never under 6px', () => {
    expect(barStep(5)).toBe(22);
    expect(barStep(20)).toBe(13);
    expect(barStep(21)).toBeLessThan(barStep(12));
    expect(barStep(200)).toBe(6);
  });
});
