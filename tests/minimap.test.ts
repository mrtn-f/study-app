import { describe, expect, it } from 'vitest';
import { currentSection } from '../src/components/PageMinimap';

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

import { barPitch } from '../src/components/PageMinimap';
describe('On this page: bar spacing', () => {
  it('gets closer with more headings, down to a minimum', () => {
    expect(barPitch(3)).toBe(24);
    expect(barPitch(10)).toBeLessThan(barPitch(6));
    expect(barPitch(20)).toBeLessThan(barPitch(10));
    expect(barPitch(80)).toBe(9);
  });
});
