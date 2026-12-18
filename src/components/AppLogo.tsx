/*
 * The app logo picked in Settings → App logo (src/lib/logos.ts). `LogoMark` fills the tile it sits in; the classic
 * logo keeps the book icon on the theme's tile colours. `LogoSettings` is the picker, `useLogoFavicon` puts the
 * picked logo on the browser tab.
 */
import { useEffect } from 'react';
import { useStore, useUi } from '../store';
import { DEFAULT_LOGO, LOGOS, LOGO_GROUPS, LOGO_KEY, logoById } from '../lib/logos';
import { Icon } from './Icon';

export function useLogo() {
  const { data } = useStore();
  return logoById(data.settings.ui[LOGO_KEY] || DEFAULT_LOGO);
}

/** the logo inside a tile: the picture, or the classic book icon (`size` / `stroke` for the icon) */
export function LogoMark({ size = 26, stroke = 2 }: { size?: number; stroke?: number }) {
  const logo = useLogo();
  if (!logo.src) return <Icon name="book" size={size} stroke={stroke} />;
  return <img className="logo-img" src={logo.src} alt="" draggable={false} />;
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

export function LogoSettings() {
  const { ui, setUi } = useUi();
  const cur = logoById(ui[LOGO_KEY] || DEFAULT_LOGO).id;
  return (
    <section className="set-group" id="app-logo">
      <h2>App logo</h2>
      <p className="muted">Drafts to try out — shown in the sidebar, beside the wordmark and on the browser tab. The Mac and iPad app icons stay the same for now.</p>
      {LOGO_GROUPS.map((g) => (
        <div key={g.id} className="logo-group">
          <p className="k">{g.label}</p>
          <div className="logo-picker">
            {LOGOS.filter((l) => l.group === g.id).map((l) => (
              <button key={l.id} className={`logo-opt ${cur === l.id ? 'on' : ''}`} onClick={() => setUi(LOGO_KEY, l.id)} title={l.desc} aria-pressed={cur === l.id}>
                <span className={`logo-prev ${l.src ? '' : 'classic'}`}>{l.src ? <img src={l.src} alt="" draggable={false} /> : <Icon name="book" size={24} stroke={2} />}</span>
                <b>{l.name}</b>
              </button>
            ))}
          </div>
        </div>
      ))}
    </section>
  );
}
