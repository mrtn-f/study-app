import { describe, expect, it } from 'vitest';
import { LOGOS, iosIconName, logoById } from '../src/lib/logos';

describe('app logos', () => {
  it('offers the approved μ logos and the classic one', () => {
    expect(LOGOS.map((l) => l.id)).toEqual(['classic', 'mu-calm', 'mu-night', 'mu-ink', 'mu-cat', 'mu-marker', 'mu-cards', 'mu-page', 'mu-ribbon', 'mu-tick', 'mu-book', 'mu-pencil', 'mu-cap']);
  });
  it('falls back to Calm μ, also for the removed theme logo', () => {
    expect(logoById('nope').id).toBe('mu-calm');
    expect(logoById(undefined).id).toBe('mu-calm');
    expect(logoById('mu-theme').id).toBe('mu-calm');
    expect(logoById('mu-dusk').id).toBe('mu-calm');
    expect(logoById('classic').id).toBe('classic');
  });
  it('names the iOS icon: the default is the main icon, the others are alternates', () => {
    expect(iosIconName('mu-calm')).toBeNull();
    expect(iosIconName('mu-theme')).toBeNull();
    expect(iosIconName('classic')).toBe('AppIcon-classic');
    expect(iosIconName('mu-cat')).toBe('AppIcon-mu-cat');
  });
});

describe('logos at the top left, in theme colours', async () => {
  const { tinted } = await import('../src/lib/tintedLogos');
  it('redraws every μ picture without colours of its own', () => {
    for (const l of LOGOS.filter((x) => x.src)) {
      const svg = tinted(l.id, 'x');
      expect(svg, l.id).toBeTruthy();
      expect(svg!, l.id).toContain('currentColor');
      // only the masks' own black / white may stay; no logo colour is left
      const left = (svg!.match(/#[0-9a-f]{3,6}\b/gi) ?? []).filter((c) => !['#fff', '#000'].includes(c.toLowerCase()));
      expect(left, l.id).toEqual([]);
      if (!svg!.includes('<mask')) expect(svg!, l.id).not.toMatch(/#(fff|000)\b/);
    }
  });
  it('leaves classic and Theme μ alone (they already follow the theme)', () => {
    expect(tinted('classic')).toBeNull();
    expect(tinted('mu-theme')).toBeNull();
  });
  it('keeps mask ids apart per instance', () => {
    expect(tinted('mu-night', ':r1:')).toContain('id="tl-r1"');
    expect(tinted('mu-night', ':r2:')).toContain('id="tl-r2"');
  });
});
