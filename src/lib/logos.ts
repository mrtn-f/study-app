/*
 * App logo (Settings → App logo, ui['app.logo']). Draft logos for review — placeholders until one is picked and
 * finished. 'classic' is the logo the app always had (the book tile in the theme's colours); every other one is an
 * SVG in src/assets/logos/ (swap a file there to change its picture). Shown in the rail (A), the start page sidebar
 * (B), beside the wordmark (C2) and as the browser tab's icon (`AppLogo.tsx`).
 */
import muCalm from '../assets/logos/mu-calm.svg';
import muNight from '../assets/logos/mu-night.svg';
import muInk from '../assets/logos/mu-ink.svg';
import muCat from '../assets/logos/mu-cat.svg';
import muMarker from '../assets/logos/mu-marker.svg';
import muCards from '../assets/logos/mu-cards.svg';
import muPage from '../assets/logos/mu-page.svg';
import muSeal from '../assets/logos/mu-seal.svg';
import muDusk from '../assets/logos/mu-dusk.svg';
import openBook from '../assets/logos/open-book.svg';
import cardCheck from '../assets/logos/card-check.svg';
import gradCap from '../assets/logos/grad-cap.svg';
import recallCurve from '../assets/logos/recall-curve.svg';

export interface AppLogo {
  id: string;
  name: string;
  /** one line on the idea */
  desc: string;
  group: 'classic' | 'mu' | 'study';
  /** picture (URL); none for 'classic' */
  src?: string;
}

export const LOGO_KEY = 'app.logo';
export const DEFAULT_LOGO = 'classic';

export const LOGOS: AppLogo[] = [
  { id: 'classic', name: 'Classic', desc: 'The book tile, in your theme’s colours', group: 'classic' },
  { id: 'mu-calm', name: 'Calm μ', desc: 'A small black μ on white, lots of quiet space', group: 'mu', src: muCalm },
  { id: 'mu-night', name: 'Night μ', desc: 'The calm μ inverted, for dark docks', group: 'mu', src: muNight },
  { id: 'mu-ink', name: 'Ink μ', desc: 'μ written with a pen on paper, with an ink dot', group: 'mu', src: muInk },
  { id: 'mu-cat', name: 'mewStudy', desc: 'The μ as a cat: ears on the stems, the descender curls into a tail', group: 'mu', src: muCat },
  { id: 'mu-marker', name: 'Highlighted μ', desc: 'μ with a yellow marker stroke, like a highlight in your notes', group: 'mu', src: muMarker },
  { id: 'mu-cards', name: 'μ flashcards', desc: 'μ on the front card of a small stack', group: 'mu', src: muCards },
  { id: 'mu-page', name: 'μ page', desc: 'μ on a sheet with a folded corner', group: 'mu', src: muPage },
  { id: 'mu-seal', name: 'μ seal', desc: 'A thin ring like a university seal: MYSTUDY · MEWSTUDY', group: 'mu', src: muSeal },
  { id: 'mu-dusk', name: 'Dusk μ', desc: 'μ on the current icon’s dusk gradient and warm glow', group: 'mu', src: muDusk },
  { id: 'open-book', name: 'Open book', desc: 'An open book with a bookmark', group: 'study', src: openBook },
  { id: 'card-check', name: 'Card + tick', desc: 'A flashcard you got right', group: 'study', src: cardCheck },
  { id: 'grad-cap', name: 'Graduation cap', desc: 'The classic study sign, on warm yellow', group: 'study', src: gradCap },
  { id: 'recall-curve', name: 'Recall curve', desc: 'The forgetting curve, reset by each review (spaced repetition)', group: 'study', src: recallCurve },
];

export const LOGO_GROUPS: { id: AppLogo['group']; label: string }[] = [
  { id: 'classic', label: 'Today' },
  { id: 'mu', label: 'μ — myStudy / mewStudy' },
  { id: 'study', label: 'Study' },
];

/** the picked logo (unknown ids fall back to the classic one) */
export function logoById(id: string | undefined): AppLogo {
  return LOGOS.find((l) => l.id === id) ?? LOGOS[0];
}
