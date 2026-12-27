/*
 * Colour themes (Settings → Design → Theme). A theme is only colours; the design (settings.design) is only layout, so
 * any theme works in any design. The colours are CSS variables in src/styles/themes.css, under
 * html[data-theme='<id>']. Those marked `cal` are palettes from MyCalendar and go through the "engine" block in themes.css
 * (html[data-family='cal']), the rest are MyStudy's own. Themes that were taken out are in RETIRED.
 * To add a theme: an entry here + a block in themes.css (the test in tests/themes.test.ts checks both exist).
 */
import type { Design, Settings } from '../types';

export interface ThemeDef {
  id: string;
  name: string;
  /** light type on the page (dark backgrounds); 'auto' follows the device (Minimal) */
  dark: boolean | 'auto';
  /** flash cards are dark too (the "Reveal" highlight colours switch to their bright set) */
  darkCards?: boolean | 'auto';
  /** palette from MyCalendar, mapped by the engine block in themes.css */
  cal?: boolean;
  /** one of MyCalendar's Dec 2026 theme drafts (its draft engine defaults apply) */
  draft?: boolean;
  /** colours for the picker's swatch */
  preview: string[];
  blurb: string;
}

export const THEMES: ThemeDef[] = [
  { id: 'moonnight', name: 'Moon Garden Night', dark: true, darkCards: true, preview: ['#0a0a0b', '#2b2b2e', '#f3f1ee'], blurb: 'Black, with the same glass lit from below' },
  { id: 'eclipse', name: 'Eclipse', dark: true, darkCards: true, preview: ['#3a3838', '#1f1e1d', '#ffffff'], blurb: 'Graphite with raised keys and a ring of light' },
  { id: 'prism', name: 'Prism', dark: true, darkCards: true, preview: ['#000000', '#5aa0ff', '#e9f6ff', '#ffb36b'], blurb: 'Pure black, clear glass with a rainbow edge' },
  { id: 'midnight', name: 'Midnight', dark: true, darkCards: true, preview: ['#060b1f', '#131d45', '#b9c8ff'], blurb: 'Dark navy with pale moonlight' },
  { id: 'pine', name: 'Pine', dark: true, darkCards: true, preview: ['#0d0e0e', '#1e2120', '#35865f'], blurb: 'Near black, green on what you can press' },
  { id: 'bordeaux', name: 'Bordeaux', dark: true, darkCards: true, preview: ['#181012', '#5a2032', '#faeae9'], blurb: 'Warm black, a hint of wine, reddish white' },
  { id: 'dusk', name: 'Dusk', dark: true, preview: ['#3b3956', '#28253c', '#fbcfc0', '#f7ab98'], blurb: 'Deep violet with a rosy light on the horizon' },
  { id: 'glass', name: 'Amethyst', dark: true, darkCards: true, preview: ['#0f0e18', '#4a35a0', '#d9d0ff'], blurb: 'Dark glass over a soft violet glow' },
  { id: 'ember', name: 'Ember', dark: true, darkCards: true, preview: ['#181410', '#312923', '#eda67c'], blurb: 'Warm charcoal and copper' },
  { id: 'slate', name: 'Ember Slate', dark: true, darkCards: true, cal: true, draft: true, preview: ['#b7d3c8', '#24282c', '#dcefe7'], blurb: 'Cool charcoal in a mint frame' },
  { id: 'iris', name: 'Iris', dark: true, darkCards: true, cal: true, draft: true, preview: ['#b9c4ff', '#f78fb0', '#fbb27f', '#0b0b0e'], blurb: 'Plain black, buttons with an iridescent sheen' },
  { id: 'ribbed', name: 'Ribbed Glass', dark: true, darkCards: true, preview: ['#0b0b0c', '#1c1c1f', '#4f7fe8', '#b7a5ef', '#ffc48a'], blurb: 'Near black, white buttons, light behind glass in small places' },
  { id: 'espresso', name: 'Espresso', dark: true, cal: true, draft: true, preview: ['#d8d8d6', '#1a1a1a', '#ece8df', '#6b625c'], blurb: 'Matte black with cream cards' },
  { id: 'moonglass', name: 'Moon Garden', dark: true, darkCards: true, cal: true, draft: true, preview: ['#756c63', '#574f47', '#fff6e3', '#8d8379'], blurb: 'Frosted acrylic on a warm wall, lit from below' },
  { id: 'minimal', name: 'Minimal', dark: 'auto', darkCards: 'auto', cal: true, preview: ['#ffffff', '#ffffff', '#000000', '#000000'], blurb: 'Only black and white, light or dark like the device' },
  { id: 'daylight', name: 'Daylight', dark: false, preview: ['#f6f7f9', '#b9e6f2', '#c9c3fb', '#3d4bd8'], blurb: 'Light and quiet, ink blue accents' },
  { id: 'sol', name: 'Sol Studio', dark: false, cal: true, draft: true, preview: ['#efe8df', '#ffffff', '#d98a5b', '#1b1b1b'], blurb: 'Sand, frosted paper, black pills, a low sun' },
  { id: 'studio', name: 'Studio Grey', dark: false, cal: true, draft: true, preview: ['#d9dadc', '#eeeff0', '#ffd977', '#27282c'], blurb: 'Soft grey keys with a warm glow' },
  { id: 'lilac', name: 'Lilac', dark: false, cal: true, draft: true, preview: ['#e7e8f6', '#c3c5e8', '#7e82da', '#2a2958'], blurb: 'Lavender soft-touch with deep indigo' },
  { id: 'sage', name: 'Sage', dark: false, cal: true, draft: true, preview: ['#f6f4ee', '#c9dcd1', '#457060'], blurb: 'Warm paper and white panels with sage buttons' },
];

/** taken out in Dec 2026 → what a device that still has them set gets */
export const RETIRED: Record<string, string> = { nebula: 'glass', halo: 'daylight', original: 'daylight' };

/** themes with a second palette behind a switch (html[data-soft='on'], per device): ui key and texts */
export const SOFT: Record<string, { key: string; label: string; hint: string }> = {
  moonglass: { key: 'theme.moonSoft', label: 'Moon Garden in low contrast', hint: 'The lighter wall of its first version. White type is harder to read on it.' },
  pine: { key: 'theme.pineLight', label: 'Pine with light green', hint: 'Buttons, the open page and the logo in a pale green instead of the deep one.' },
};
/** is the second palette on for this theme? */
export const softOn = (theme: string, ui: Record<string, string> | undefined) => !!SOFT[theme] && ui?.[SOFT[theme].key] === '1';

/** settings with defaults; the very first design B ('glass') becomes design A with that theme (now Amethyst) */
export function settingsFrom(base: Settings, s: Partial<Settings> | undefined): Settings {
  const out: Settings = { ...base, ...(s ?? {}), ui: { ...(s?.ui ?? {}) } };
  const design = out.design as string;
  if (design === 'glass') {
    out.design = 'dusk';
    out.theme = out.theme ?? 'glass';
  } else if (design === 'launcher') out.design = 'bold'; // the old B, replaced Dec 2026
  else if (design !== 'dusk' && design !== 'bold' && design !== 'ribbed') out.design = 'dusk';
  if (out.theme && RETIRED[out.theme]) out.theme = RETIRED[out.theme];
  if (RETIRED[out.ui[THEME_BEFORE] as string]) out.ui[THEME_BEFORE] = RETIRED[out.ui[THEME_BEFORE] as string];
  // design A's two old start pages: Home is ui 'home.style' now (lib/home.ts)
  delete (out as { startStyle?: string }).startStyle;
  return out;
}

export const themeById = (id: string | undefined): ThemeDef | undefined => THEMES.find((t) => t.id === id);

/** each design's own look when no theme was picked: A → Dusk, B → Espresso, C → Ribbed Glass */
export function defaultTheme(design: Design): string {
  return design === 'bold' ? 'espresso' : design === 'ribbed' ? 'ribbed' : 'dusk';
}

/** ui key: the theme picked before design C brought its own */
const THEME_BEFORE = 'look.themeBefore';

/** switch the design. C · Ribbed Glass was drawn together with its black theme, so picking it also puts that theme on
 *  (any other can be picked afterwards); leaving it with that theme still on brings the earlier one back. */
export function withDesign(s: Settings, design: Design): Settings {
  if (s.design === design) return s;
  if (design === 'ribbed') return { ...s, design, theme: undefined, ui: { ...s.ui, [THEME_BEFORE]: s.theme ?? '' } };
  const own = s.design === 'ribbed' && themeOf(s).id === 'ribbed';
  return own ? { ...s, design, theme: s.ui[THEME_BEFORE] || undefined } : { ...s, design };
}

/** the theme in use */
export function themeOf(s: Pick<Settings, 'design' | 'theme'>): ThemeDef {
  return themeById(s.theme) ?? themeById(defaultTheme(s.design))!;
}

/** the swatch background for the picker */
export function swatch(t: ThemeDef): string {
  const c = t.preview;
  return c.length === 1 ? c[0] : `linear-gradient(135deg, ${c.map((x, i) => `${x} ${Math.round((i / (c.length - 1)) * 100)}%`).join(', ')})`;
}

const darkQuery = typeof window !== 'undefined' && window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
let current = '';

/** set the theme on <html>; animated with a view transition where the browser supports it */
export function applyTheme(id: string, animate = false) {
  const t = themeById(id) ?? THEMES[0];
  current = t.id;
  const root = document.documentElement;
  const set = () => {
    const devDark = !!darkQuery?.matches;
    const dark = t.dark === 'auto' ? devDark : t.dark;
    const darkCards = t.darkCards === 'auto' ? devDark : !!t.darkCards;
    root.dataset.theme = t.id === 'minimal' ? (dark ? 'minimal-dark' : 'minimal-light') : t.id;
    root.dataset.dark = String(dark);
    root.dataset.cards = darkCards ? 'dark' : 'light';
    if (t.cal) root.dataset.family = 'cal';
    else delete root.dataset.family;
    if (t.draft) root.dataset.draft = 'on';
    else delete root.dataset.draft;
  };
  type VT = { ready?: Promise<unknown>; finished?: Promise<unknown>; updateCallbackDone?: Promise<unknown> };
  const doc = document as Document & { startViewTransition?: (cb: () => void) => VT };
  if (animate && doc.startViewTransition && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    // a page switch starting its own transition skips this one: that's fine, the colours are set either way
    const vt = doc.startViewTransition(set);
    for (const p of [vt?.ready, vt?.finished, vt?.updateCallbackDone]) p?.catch(() => {});
  } else set();
}
// Minimal follows the device's light / dark setting live
darkQuery?.addEventListener?.('change', () => current === 'minimal' && applyTheme('minimal'));
