/*
 * App logo (Settings → App logo, ui['app.logo']): the μ logos approved for myStudy / mewStudy, or 'classic' (the book
 * tile the app had before); Calm μ is the default. Pictures are SVGs in src/assets/logos/ (swap a file there to change one).
 * 'mu-theme' has no file: it is drawn in the current theme's colours (`--logo-mu-bg` / `--logo-mu-ink`, falling back
 * to `--bg` / `--accent`), so every theme — new ones too — gets its own version. Shown in the rail (A), the start page
 * sidebar (B), beside the wordmark (C2) and as the browser tab's icon (`AppLogo.tsx`).
 */

/** the μ glyph (100 × 100 box), shared by the theme logo and its tab icon */
export const MU_PATH = 'M36 34V82M36 50c0 10 5.5 16 13.5 16S64 60 64 50M64 34v26c0 4 1.6 6 5 6';
import muCalm from '../assets/logos/mu-calm.svg';
import muNight from '../assets/logos/mu-night.svg';
import muInk from '../assets/logos/mu-ink.svg';
import muCat from '../assets/logos/mu-cat.svg';
import muMarker from '../assets/logos/mu-marker.svg';
import muCards from '../assets/logos/mu-cards.svg';
import muPage from '../assets/logos/mu-page.svg';
import muRibbon from '../assets/logos/mu-ribbon.svg';
import muTick from '../assets/logos/mu-tick.svg';
import muBook from '../assets/logos/mu-book.svg';
import muPencil from '../assets/logos/mu-pencil.svg';
import muCap from '../assets/logos/mu-cap.svg';

export interface AppLogo {
  id: string;
  name: string;
  /** one line on the idea */
  desc: string;
  group: 'classic' | 'mu';
  /** picture (URL); none for 'classic' and the theme one */
  src?: string;
  /** drawn in the current theme's colours */
  themed?: boolean;
}

export const LOGO_KEY = 'app.logo';
/** what a library that never picked a logo shows */
export const DEFAULT_LOGO = 'mu-calm';

export const LOGOS: AppLogo[] = [
  { id: 'classic', name: 'Classic', desc: 'The book tile the app had before, in your theme’s colours', group: 'classic' },
  { id: 'mu-calm', name: 'Calm μ', desc: 'A small black μ on white, lots of quiet space', group: 'mu', src: muCalm },
  { id: 'mu-night', name: 'Night μ', desc: 'The calm μ inverted, for dark docks', group: 'mu', src: muNight },
  { id: 'mu-ink', name: 'Ink μ', desc: 'μ written with a pen on paper, with an ink dot', group: 'mu', src: muInk },
  { id: 'mu-cat', name: 'mewStudy', desc: 'The μ as a cat: ears on the stems, the descender curls into a tail', group: 'mu', src: muCat },
  { id: 'mu-marker', name: 'Highlighted μ', desc: 'μ with a yellow marker stroke, like a highlight in your notes', group: 'mu', src: muMarker },
  { id: 'mu-cards', name: 'μ flashcards', desc: 'μ on the front card of a small stack', group: 'mu', src: muCards },
  { id: 'mu-page', name: 'μ page', desc: 'μ on a sheet with a folded corner', group: 'mu', src: muPage },
  { id: 'mu-ribbon', name: 'μ bookmark', desc: 'A red bookmark ribbon hanging from the top edge', group: 'mu', src: muRibbon },
  { id: 'mu-tick', name: 'μ tick', desc: 'The μ’s tail flicks up into a tick, like a card you got right', group: 'mu', src: muTick },
  { id: 'mu-book', name: 'μ over a book', desc: 'μ standing over an open book drawn as one line', group: 'mu', src: muBook },
  { id: 'mu-pencil', name: 'μ + pencil', desc: 'An outlined pencil under the μ, ready to write', group: 'mu', src: muPencil },
  { id: 'mu-cap', name: 'μ with a cap', desc: 'The μ wearing a graduation cap drawn in thick, round outlines', group: 'mu', src: muCap },
  { id: 'mu-theme', name: 'Theme μ', desc: 'μ in the colours of the theme you use, changing with it', group: 'mu', themed: true },
];

export const LOGO_GROUPS: { id: AppLogo['group']; label: string }[] = [
  { id: 'mu', label: 'μ — myStudy / mewStudy' },
  { id: 'classic', label: 'The old logo' },
];

/** the picked logo (none or unknown → the default, Calm μ; the old draft 'mu-dusk' became the theme one) */
export function logoById(id: string | undefined): AppLogo {
  if (id === 'mu-dusk') id = 'mu-theme';
  return LOGOS.find((l) => l.id === id) ?? LOGOS.find((l) => l.id === DEFAULT_LOGO)!;
}

/** the theme logo as a stand-alone SVG (for the tab icon), in the given colours */
export function themeLogoSvg(bg: string, ink: string): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect width="100" height="100" rx="22" fill="${bg}"/><path d="${MU_PATH}" transform="translate(50 52) scale(.62) translate(-50 -55)" fill="none" stroke="${ink}" stroke-width="7" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
}
