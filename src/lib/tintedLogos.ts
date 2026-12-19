/*
 * The μ logos redrawn in the current theme's colours, for the logo at the top left of the app (the rail in A, the
 * start page 2 sidebar, beside the wordmark in design B). The Settings picker, the browser tab and the Mac / iPad app
 * icons keep the logos as drawn.
 *
 * The tile behind the picture is the theme's logo tile (`--logo-bg`, which may be a gradient), so the tile rect of
 * each SVG is dropped and every colour becomes `currentColor` (`--logo-ink`), whole or see-through. Night μ and
 * μ flashcards are inverted, so they cut the μ out of a solid shape with a mask instead (see `tinted()`).
 * Swapping a file in src/assets/logos/ carries over here as long as it keeps the colours listed in INK / SOFT.
 */
import muCalm from '../assets/logos/mu-calm.svg?raw';
import muInk from '../assets/logos/mu-ink.svg?raw';
import muCat from '../assets/logos/mu-cat.svg?raw';
import muMarker from '../assets/logos/mu-marker.svg?raw';
import muPage from '../assets/logos/mu-page.svg?raw';
import muRibbon from '../assets/logos/mu-ribbon.svg?raw';
import muTick from '../assets/logos/mu-tick.svg?raw';
import muBook from '../assets/logos/mu-book.svg?raw';
import muPencil from '../assets/logos/mu-pencil.svg?raw';
import muCap from '../assets/logos/mu-cap.svg?raw';
/** the μ glyph (100 × 100 box), as in the logo files */
const MU_PATH = 'M36 34V82M36 50c0 10 5.5 16 13.5 16S64 60 64 50M64 34v26c0 4 1.6 6 5 6';

/** the drawing colours of the logos: they become the theme's logo ink */
const INK = ['#111', '#1e2747'];
/** the lighter colours: the ink, see-through (marker stroke, ribbon, the page and its fold and line) */
const SOFT: Record<string, number> = { '#ffd94a': 0.3, '#e2574c': 0.55, '#fff': 0.14, '#d8d4ca': 0.3, '#c9c4b8': 0.4 };

const RAW: Record<string, string> = {
  'mu-calm': muCalm, 'mu-ink': muInk, 'mu-cat': muCat, 'mu-marker': muMarker, 'mu-page': muPage, 'mu-ribbon': muRibbon,
  'mu-tick': muTick, 'mu-book': muBook, 'mu-pencil': muPencil, 'mu-cap': muCap,
};

/** the logo's own SVG recoloured: tile rect dropped, ink → currentColor, light colours → see-through ink */
export function recolour(svg: string): string {
  let out = svg.replace(/<rect width="100" height="100"[^>]*\/>/, '');
  for (const c of INK) out = out.split(`"${c}"`).join('"currentColor"');
  for (const [c, a] of Object.entries(SOFT)) {
    out = out.split(`fill="${c}"`).join(`fill="currentColor" fill-opacity="${a}"`).split(`stroke="${c}"`).join(`stroke="currentColor" stroke-opacity="${a}"`);
  }
  return out;
}

const glyph = (t: string, w: number, colour: string) =>
  `<path d="${MU_PATH}" transform="${t}" fill="none" stroke="${colour}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"/>`;
const svg = (body: string) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">${body}</svg>`;

/**
 * The logo in theme colours, or null when it has none (classic already follows the theme).
 * `uid` keeps the mask ids apart when more than one logo is on the page.
 */
export function tinted(id: string, uid = 'l'): string | null {
  const m = `tl-${uid.replace(/[^\w-]/g, '')}`;
  if (id === 'mu-night') {
    // a solid ink tile with the μ cut out of it, so the theme's tile shows through the μ
    return svg(
      `<mask id="${m}"><rect width="100" height="100" fill="#fff"/>${glyph('translate(50 52) scale(0.5) translate(-50 -55)', 6.5, '#000')}</mask>` +
        `<rect width="100" height="100" fill="currentColor" mask="url(#${m})"/>`,
    );
  }
  if (id === 'mu-cards') {
    // the back card see-through behind a solid front card, with the μ cut out of the front card
    return svg(
      `<mask id="${m}-b"><rect width="100" height="100" fill="#fff"/><rect x="22" y="34" width="56" height="44" rx="7" fill="#000"/></mask>` +
        `<mask id="${m}-f"><rect width="100" height="100" fill="#fff"/>${glyph('translate(50 56) scale(0.5) translate(-50 -55)', 7, '#000')}</mask>` +
        `<g mask="url(#${m}-b)"><rect x="24" y="22" width="52" height="40" rx="7" fill="currentColor" fill-opacity="0.4" transform="rotate(-9 50 42)"/></g>` +
        `<rect x="22" y="34" width="56" height="44" rx="7" fill="currentColor" mask="url(#${m}-f)"/>`,
    );
  }
  const raw = RAW[id];
  return raw ? recolour(raw) : null;
}
