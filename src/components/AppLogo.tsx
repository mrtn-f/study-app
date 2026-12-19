/*
 * The app logo picked in Settings → App logo (src/lib/logos.ts). `LogoMark` fills the tile it sits in; the classic
 * logo keeps the book icon on the theme's tile colours. `LogoSettings` is the picker, `useLogoFavicon` puts the
 * picked logo on the browser tab.
 */
import { useEffect, useId } from 'react';
import { useStore, useUi } from '../store';
import { DEFAULT_LOGO, LOGOS, LOGO_GROUPS, LOGO_KEY, iosIconName, logoById, type AppLogo } from '../lib/logos';
import { setNativeAppIcon } from '../native/appIcon';
import { tinted } from '../lib/tintedLogos';
import { Icon } from './Icon';

export function useLogo() {
  const { data } = useStore();
  return logoById(data.settings.ui[LOGO_KEY] || DEFAULT_LOGO);
}

/** a logo's picture filling its tile (the classic one is the book icon, `size` / `stroke` for it) */
function Picture({ logo, size, stroke }: { logo: AppLogo; size: number; stroke: number }) {
  if (!logo.src) return <Icon name="book" size={size} stroke={stroke} />;
  return <img className="logo-img" src={logo.src} alt="" draggable={false} />;
}

/** true when the logo fills its tile with a picture of its own (not the classic book on the theme's tile) */
export const hasPicture = (l: AppLogo) => !!l.src;

/**
 * the picked logo inside a tile, at the top left of the app: a μ logo is redrawn in the theme's logo colours
 * (`--logo-bg` tile, `--logo-ink` drawing; src/lib/tintedLogos.ts). The picker, the tab icon and the app icons keep the original.
 */
export function LogoMark({ size = 26, stroke = 2 }: { size?: number; stroke?: number }) {
  const logo = useLogo();
  const uid = useId();
  const svg = tinted(logo.id, uid);
  if (svg) return <span className="logo-img logo-tinted" aria-hidden="true" dangerouslySetInnerHTML={{ __html: svg }} />;
  return <Picture logo={logo} size={size} stroke={stroke} />;
}

/** the tab icon follows the logo (the classic one leaves the browser's default) */
export function useLogoFavicon() {
  const logo = useLogo();
  useEffect(() => {
    let link = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
    if (!logo.src) {
      link?.remove();
      return;
    }
    if (!link) {
      link = document.createElement('link');
      link.rel = 'icon';
      document.head.appendChild(link);
    }
    link.type = 'image/svg+xml';
    link.href = logo.src;
  }, [logo.src]);
}

/** iPad / iPhone: the home screen icon follows the logo (src/native/appIcon.ts; the Mac app does this in electron/) */
export function useNativeAppIcon() {
  const logo = useLogo();
  useEffect(() => setNativeAppIcon(iosIconName(logo.id)), [logo.id]);
}

export function LogoSettings() {
  const { ui, setUi } = useUi();
  const cur = logoById(ui[LOGO_KEY] || DEFAULT_LOGO).id;
  return (
    <section className="set-group" id="app-logo" data-sid="app-logo">
      <h2>App logo</h2>
      <p className="muted">Shown in the sidebar, beside the wordmark, on the browser tab and as the app's icon on your Mac (Dock and Finder) and on the iPad / iPhone home screen. At the top left of the app every μ logo takes the colours of your theme; the pictures here, the browser tab and the app icons keep the original.</p>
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
