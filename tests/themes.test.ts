import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { RETIRED, THEMES, defaultTheme, settingsFrom, themeOf, withDesign } from '../src/lib/themes';
import { emptyDataset, type Settings } from '../src/types';

const css = readFileSync(new URL('../src/styles/themes.css', import.meta.url), 'utf8');
const designs = readFileSync(new URL('../src/styles/designs.css', import.meta.url), 'utf8');
const ribbed = readFileSync(new URL('../src/styles/ribbed.css', import.meta.url), 'utf8');
const bold = readFileSync(new URL('../src/styles/bold.css', import.meta.url), 'utf8');
const base = emptyDataset().settings;

describe('colour themes', () => {
  it('every theme has its CSS block', () => {
    for (const t of THEMES) {
      const ids = t.id === 'minimal' ? ['minimal-light', 'minimal-dark'] : [t.id];
      for (const id of ids) expect(css, id).toContain(`:root[data-theme='${id}']`);
    }
  });

  it('ids are unique', () => {
    expect(new Set(THEMES.map((t) => t.id)).size).toBe(THEMES.length);
  });

  it('a theme that was taken out gives a device its replacement', () => {
    for (const [id, to] of Object.entries(RETIRED)) {
      expect(THEMES.some((t) => t.id === id), id).toBe(false);
      expect(settingsFrom(base, { theme: id }).theme).toBe(to);
      expect(THEMES.some((t) => t.id === to), to).toBe(true);
    }
  });

  it('designs.css, bold.css and ribbed.css hold no colour variables (designs are layout only)', () => {
    for (const v of ['--text:', '--accent:', '--panel:', '--stage-bg:', '--bg:', '--liq-1:'])
      for (const file of [designs, ribbed, bold]) expect(file, v).not.toContain(v);
  });

  it('each design keeps its own look when no theme is picked', () => {
    expect(defaultTheme('dusk')).toBe('dusk');
    expect(defaultTheme('bold')).toBe('espresso');
    expect(defaultTheme('ribbed')).toBe('ribbed');
    expect(themeOf({ design: 'bold' }).id).toBe('espresso');
    expect(themeOf({ design: 'dusk', theme: 'prism' }).id).toBe('prism');
    expect(themeOf({ design: 'dusk', theme: 'gone' }).id).toBe('dusk');
  });
});

describe('design C · Ribbed Glass', () => {
  it('is kept when settings are read', () => {
    expect(settingsFrom(base, { design: 'ribbed' }).design).toBe('ribbed');
  });

  it('brings its black theme and gives the earlier one back', () => {
    const before = { ...base, design: 'dusk' as const, theme: 'sage' };
    const c = withDesign(before, 'ribbed');
    expect(themeOf(c).id).toBe('ribbed');
    expect(withDesign(c, 'bold')).toMatchObject({ design: 'bold', theme: 'sage' });
    // no theme picked before: back to the design's own
    expect(themeOf(withDesign(withDesign(base, 'ribbed'), 'dusk')).id).toBe('dusk');
  });

  it('keeps a theme picked while it is on', () => {
    const c = { ...withDesign({ ...base, theme: 'sage' }, 'ribbed'), theme: 'lilac' };
    expect(withDesign(c, 'dusk').theme).toBe('lilac');
  });

  it('picking the design that is already on changes nothing', () => {
    const c = { ...withDesign(base, 'ribbed'), theme: 'lilac' };
    expect(withDesign(c, 'ribbed')).toBe(c);
  });

  it('the moving light’s colours are plain hex (the shader reads them)', () => {
    for (const n of [1, 2, 3, 4]) expect(css).toMatch(new RegExp(`--liq-${n}: #[0-9a-f]{6};`));
  });
});

describe('settings migration', () => {
  it('turns the old design B into design A + the Glass theme', () => {
    const s = settingsFrom(base, { design: 'glass' } as unknown as Partial<Settings>);
    expect(s.design).toBe('dusk');
    expect('startStyle' in s).toBe(false);
    expect(s.theme).toBe('glass');
  });

  it('keeps a theme already picked and reads the old launcher as B · Bold', () => {
    expect(settingsFrom(base, { design: 'glass', theme: 'lilac' } as unknown as Partial<Settings>).theme).toBe('lilac');
    const c = settingsFrom(base, { design: 'launcher' } as unknown as Partial<Settings>);
    expect(c.design).toBe('bold');
    expect(c.theme).toBeUndefined();
    expect(settingsFrom(base, { design: 'weird' } as unknown as Partial<Settings>).design).toBe('dusk');
  });
});
