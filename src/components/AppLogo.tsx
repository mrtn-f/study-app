/*
 * The app logo picked in Settings → App logo (src/lib/logos.ts). `LogoMark` fills the tile it sits in; the classic
 * logo keeps the book icon on the theme's tile colours. `LogoSettings` is the picker, `useLogoFavicon` puts the
 * picked logo on the browser tab.
 */
import { useEffect } from 'react';
import { useStore, useUi } from '../store';
import { DEFAULT_LOGO, LOGOS, LOGO_GROUPS, LOGO_KEY, MU_PATH, logoById, themeLogoSvg, type AppLogo } from '../lib/logos';
import { Icon } from './Icon';

export function useLogo() {
  const { data } = useStore();
  return logoById(data.settings.ui[LOGO_KEY] || DEFAULT_LOGO);
}

/** the theme μ: the tile takes the theme's colours from CSS (.logo-theme), the glyph is currentColor */
function ThemeMu() {
  return (
    <span className="logo-img logo-theme">
      <svg viewBox="0 0 100 100" aria-hidden="true">
        <path d={MU_PATH} transform="translate(50 52) scale(.62) translate(-50 -55)" fill="none" stroke="currentColor" strokeWidth={7} strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </span>
  );
}

/** a logo's picture filling its tile (the classic one is the book icon, `size` / `stroke` for it) */
function Picture({ logo, size, stroke }: { logo: AppLogo; size: number; stroke: number }) {
  if (logo.themed) return <ThemeMu />;
  if (!logo.src) return <Icon name="book" size={size} stroke={stroke} />;
  return <img className="logo-img" src={logo.src} alt="" draggable={false} />;
}

/** true when the logo fills its tile with a picture of its own (not the classic book on the theme's tile) */
export const hasPicture = (l: AppLogo) => !!(l.src || l.themed);

/** the picked logo inside a tile */
export function LogoMark({ size = 26, stroke = 2 }: { size?: number; stroke?: number }) {
  return <Picture logo={useLogo()} size={size} stroke={stroke} />;
}

/** the theme logo's colours, read from the CSS variables of the theme in use */
function themeColours(): [string, string] {
  const cs = getComputedStyle(document.documentElement);
  const v = (a: string, b: string) => (cs.getPropertyValue(a) || cs.getPropertyValue(b)).trim();
  return [v('--logo-mu-bg', '--bg') || '#ffffff', v('--logo-mu-ink', '--accent') || '#111111'];
}

/** the tab icon follows the logo (the classic one leaves the browser's default; the theme one follows the theme) */
export function useLogoFavicon() {
  const logo = useLogo();
  useEffect(() => {
    let link = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
    if (!hasPicture(logo)) {
      link?.remove();
      return;
    }
    if (!link) {
      link = document.createElement('link');
      link.rel = 'icon';
      document.head.appendChild(link);
    }
    const el = link;
    el.type = 'image/svg+xml';
    if (logo.src) {
      el.href = logo.src;
      return;
    }
    // theme μ: redrawn whenever the theme / design attributes on <html> change
    const paint = () => {
      const [bg, ink] = themeColours();
      el.href = `data:image/svg+xml,${encodeURIComponent(themeLogoSvg(bg, ink))}`;
    };
    paint();
    const mo = new MutationObserver(paint);
    mo.observe(document.documentElement, { attributes: true });
    return () => mo.disconnect();
  }, [logo]);
}

export function LogoSettings() {
  const { ui, setUi } = useUi();
  const cur = logoById(ui[LOGO_KEY] || DEFAULT_LOGO).id;
  return (
    <section className="set-group" id="app-logo" data-sid="app-logo">
      <h2>App logo</h2>
      <p className="muted">Shown in the sidebar, beside the wordmark and on the browser tab. Theme μ takes the colours of your theme. The Mac and iPad app icons stay the same for now.</p>
      {LOGO_GROUPS.map((g) => (
        <div key={g.id} className="logo-group">
          <p className="k">{g.label}</p>
          <div className="logo-picker" data-sid="logo-pick">
            {LOGOS.filter((l) => l.group === g.id).map((l) => (
              <button key={l.id} className={`logo-opt ${cur === l.id ? 'on' : ''}`} onClick={() => setUi(LOGO_KEY, l.id)} title={l.desc} aria-pressed={cur === l.id}>
                <span className={`logo-prev ${hasPicture(l) ? '' : 'classic'}`}>
                  <Picture logo={l} size={24} stroke={2} />
                </span>
                <b>{l.name}</b>
              </button>
            ))}
          </div>
        </div>
      ))}
    </section>
  );
}
