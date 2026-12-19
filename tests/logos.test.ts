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
