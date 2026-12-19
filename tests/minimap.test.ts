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
