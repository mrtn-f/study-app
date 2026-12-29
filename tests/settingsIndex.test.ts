import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { SETTINGS, SETTINGS_CATS, SETTINGS_SECTIONS, catOf, searchSettings, sectionOf } from '../src/lib/settingsIndex';
import { ACTIONS } from '../src/lib/commands';

const page = ['../src/pages/Settings.tsx', '../src/components/AppLogo.tsx', '../src/components/CalendarSetup.tsx'].map((f) => readFileSync(new URL(f, import.meta.url), 'utf8')).join('\n');

describe('settings map', () => {
  it('has unique ids and known sections / categories', () => {
    const ids = [...SETTINGS.map((e) => e.id), ...SETTINGS_SECTIONS.map((s) => s.id)];
    expect(new Set(ids).size).toBe(ids.length);
    for (const e of SETTINGS) expect(sectionOf(e.id)?.id).toBe(e.section);
    for (const s of SETTINGS_SECTIONS) expect(SETTINGS_CATS.some((c) => c.id === s.cat)).toBe(true);
    for (const c of SETTINGS_CATS) expect(SETTINGS_SECTIONS.some((s) => s.cat === c.id)).toBe(true);
  });

  it('every section and setting is marked on the page (data-sid), so search and ⌘K can jump to it', () => {
    for (const id of [...SETTINGS.map((e) => e.id), ...SETTINGS_SECTIONS.map((s) => s.id)]) expect([`data-sid="${id}"`, `sid: '${id}'`, `row('${id}'`].some((x) => page.includes(x)), id).toBe(true);
  });

  it('finds settings by name, hint, keyword, section and category', () => {
    expect(searchSettings('line spac')[0].entry.id).toBe('line-spacing');
    expect(searchSettings('dark mode').map((h) => h.entry.id)).toContain('theme-pick');
    expect(searchSettings('api key')[0].entry.id).toBe('api-key');
    expect(searchSettings('ipad').map((h) => h.entry.id)).toContain('sync-code');
    expect(searchSettings('appearance').length).toBeGreaterThan(2);
    expect(searchSettings('Tick a habit')[0].entry.id).toBe('calendar-habit');
    expect(searchSettings('')).toEqual([]);
    expect(searchSettings('zzzz nothing')).toEqual([]);
  });

  it('maps ids and cat: targets to their category', () => {
    expect(catOf('nb-writing')).toBe('notes');
    expect(catOf('calendar-habit')).toBe('calendar');
    expect(catOf('connector')).toBe('claude');
    expect(catOf('cat:data')).toBe('data');
    expect(catOf('nope')).toBeUndefined();
  });

  it('has a ⌘K action per category and one for the search', () => {
    for (const c of SETTINGS_CATS) expect(ACTIONS.some((a) => a.id === `settings-${c.id}`)).toBe(true);
    expect(ACTIONS.some((a) => a.id === 'settings-search')).toBe(true);
  });
});
