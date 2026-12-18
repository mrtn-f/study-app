/*
 * App logo (Settings → App logo, ui['app.logo']): the μ logos approved for myStudy / mewStudy, or 'classic' (the book
 * tile the app had before, in the theme's colours); Calm μ is the default. Pictures are SVGs in src/assets/logos/.
 * Shown in the rail (A), the start page sidebar (B), beside the wordmark (C2) and as the browser tab's icon
 * (`AppLogo.tsx`), and as the app's own icon: the Mac's Dock / Finder icon (electron/appIcon.ts, PNGs in
 * build/app-icons/) and the iPad / iPhone home screen icon (alternate icons `AppIcon-<id>` in the iOS asset
 * catalog, src/native/appIcon.ts). After changing or adding an SVG run `node scripts/app-icons.mjs`.
 */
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
  /** picture (URL); none for 'classic' (the book icon on the theme's tile) */
  src?: string;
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
];

export const LOGO_GROUPS: { id: AppLogo['group']; label: string }[] = [
  { id: 'mu', label: 'μ — myStudy / mewStudy' },
  { id: 'classic', label: 'The old logo' },
];

/** the picked logo (none or unknown → the default, Calm μ; the removed drafts 'mu-dusk' / 'mu-theme' too) */
export function logoById(id: string | undefined): AppLogo {
  return LOGOS.find((l) => l.id === id) ?? LOGOS.find((l) => l.id === DEFAULT_LOGO)!;
}

/** the iOS alternate icon for a logo (null = the app's main icon, which is the default logo) */
export function iosIconName(id: string): string | null {
  const l = logoById(id);
  return l.id === DEFAULT_LOGO ? null : `AppIcon-${l.id}`;
}
