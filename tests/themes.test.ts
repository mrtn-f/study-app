import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { THEMES, defaultTheme, settingsFrom, themeOf } from '../src/lib/themes';
import { emptyDataset, type Settings } from '../src/types';

const css = readFileSync(new URL('../src/styles/themes.css', import.meta.url), 'utf8');
const designs = readFileSync(new URL('../src/styles/designs.css', import.meta.url), 'utf8');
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

  it('brings over all of MyCalendar’s themes', () => {
    const cal = ['original', 'glass', 'minimal', 'moonglass', 'nebula', 'sol', 'iris', 'halo', 'studio', 'lilac', 'espresso', 'sage', 'ember', 'dusk'];
    for (const id of cal) expect(THEMES.some((t) => t.id === id), id).toBe(true);
  });

  it('designs.css holds no colour variables (designs are layout only)', () => {
    for (const v of ['--text:', '--accent:', '--panel:', '--stage-bg:', '--bg:']) expect(designs, v).not.toContain(v);
  });

  it('each design keeps its own look when no theme is picked', () => {
    expect(defaultTheme('dusk')).toBe('dusk');
    expect(defaultTheme('launcher')).toBe('daylight');
    expect(themeOf({ design: 'launcher' }).id).toBe('daylight');
    expect(themeOf({ design: 'dusk', theme: 'nebula' }).id).toBe('nebula');
    expect(themeOf({ design: 'dusk', theme: 'gone' }).id).toBe('dusk');
  });
});

describe('settings migration', () => {
  it('turns the old design B into design A + start page B + the Glass theme', () => {
    const s = settingsFrom(base, { design: 'glass' } as unknown as Partial<Settings>);
    expect(s.design).toBe('dusk');
    expect(s.startStyle).toBe('sidebar');
    expect(s.theme).toBe('glass');
  });

  it('keeps a theme already picked and leaves A / C2 alone', () => {
    expect(settingsFrom(base, { design: 'glass', theme: 'halo' } as unknown as Partial<Settings>).theme).toBe('halo');
    const c = settingsFrom(base, { design: 'launcher' });
    expect(c.design).toBe('launcher');
    expect(c.theme).toBeUndefined();
    expect(settingsFrom(base, { design: 'weird' } as unknown as Partial<Settings>).design).toBe('dusk');
  });
});
