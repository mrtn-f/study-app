import { describe, expect, it } from 'vitest';
import { LOGOS, logoById, themeLogoSvg } from '../src/lib/logos';

describe('app logos', () => {
  it('offers the classic logo and the approved μ ones', () => {
    expect(LOGOS.map((l) => l.id)).toEqual(['classic', 'mu-calm', 'mu-night', 'mu-ink', 'mu-cat', 'mu-marker', 'mu-cards', 'mu-page', 'mu-ribbon', 'mu-tick', 'mu-book', 'mu-theme']);
  });
  it('falls back to classic, and maps the old dusk draft to the theme one', () => {
    expect(logoById('nope').id).toBe('classic');
    expect(logoById(undefined).id).toBe('classic');
    expect(logoById('mu-dusk').id).toBe('mu-theme');
    expect(logoById('mu-theme').themed).toBe(true);
  });
  it('draws the theme logo in the colours it is given', () => {
    const svg = themeLogoSvg('#123456', '#abcdef');
    expect(svg).toContain('fill="#123456"');
    expect(svg).toContain('stroke="#abcdef"');
  });
});
