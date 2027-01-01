import { describe, expect, it } from 'vitest';
import { LINKS_KEY, linksSplit, previewSpot } from '../src/lib/docLinks';

describe('links between documents', () => {
  it('open in a split window unless set otherwise', () => {
    expect(linksSplit({})).toBe(true);
    expect(linksSplit({ [LINKS_KEY]: 'here' })).toBe(false);
    expect(linksSplit({ [LINKS_KEY]: 'split' })).toBe(true);
  });
  it('the preview stands below the link, above it near the bottom, always inside the window', () => {
    const low = previewSpot({ left: 1190, top: 700, bottom: 720 }, 1280, 800);
    expect(low.up).toBe(true);
    expect(low.style.bottom).toBe(106);
    expect(low.style.left + low.style.width).toBeLessThanOrEqual(1268);
    const high = previewSpot({ left: 2, top: 90, bottom: 110 }, 1280, 800);
    expect(high).toEqual({ up: false, style: { left: 12, width: 380, maxHeight: 330, top: 116 } });
    const small = previewSpot({ left: 20, top: 150, bottom: 170 }, 360, 360);
    expect(small.style.maxHeight).toBe(172);
    expect(small.style.width).toBe(336);
  });
});
