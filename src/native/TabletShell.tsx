/*
 * The iPad frame (any design, `npm run ios:*` builds on a tablet): a floating tab bar at the top centre with the
 * sections, Search, New (+) and More (Bin, Settings) at the top right. The sidebar button turns the tab bar into a
 * sidebar on the left with labels (and back); the choice is kept in `ui['tablet.sidebar']`. Section labels and icons
 * come from RAIL in App.tsx, like the iPhone's tab bar (PhoneShell.tsx).
 */
import { useEffect, useState, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { sectionOf, useNav, type Page } from '../nav';
import { useStore, useUi } from '../store';
import { Icon } from '../components/Icon';
import { FocusPill } from '../components/FocusTimer';
import { useActionCtx, useSpotlight } from '../components/Search';
import { ContextMenu, type MenuItem } from '../components/FolderPicker';
import { ACTIONS } from '../lib/commands';
import { queueFor } from '../lib/derived';
import { NATIVE } from './platform';
import { useSwipeBack } from './swipeBack';

export function useTablet() {
  const get = () => NATIVE && document.documentElement.dataset.device === 'tablet' && window.innerWidth > 760;
  const [on, setOn] = useState(get);
  useEffect(() => {
    if (!NATIVE) return;
    const f = () => setOn(get());
    window.addEventListener('resize', f);
    return () => window.removeEventListener('resize', f);
  }, []);
  return on;
}

/** View Transition where the browser has one, so the tab bar and the sidebar morph into each other */
function morph(f: () => void) {
  const d = document as Document & { startViewTransition?: (cb: () => void) => unknown };
  if (d.startViewTransition && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) d.startViewTransition(() => flushSync(f));
  else f();
}

export function TabletShell({ rail, children }: { rail: { page: Page; label: string; icon: string }[]; children: ReactNode }) {
  const nav = useNav();
  useSwipeBack(nav.back);
  const { data } = useStore();
  const { ui, setUi } = useUi();
  const { open } = useSpotlight();
  const ctx = useActionCtx();
  const side = ui['tablet.sidebar'] === '1';
  const due = queueFor(data, '').length;
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null);

  const go = (p: Page) => nav.go(p);
  const toggle = () => morph(() => setUi('tablet.sidebar', side ? '0' : '1'));
  const run = (id: string) => () => {
    const a = ACTIONS.find((x) => x.id === id);
    if (a && (!a.when || a.when(ctx))) a.run(ctx);
  };
  const at = (e: React.MouseEvent) => {
    const r = e.currentTarget.getBoundingClientRect();
    return { x: Math.min(r.left, window.innerWidth - 268), y: r.bottom + 6 };
  };
  const newMenu = (e: React.MouseEvent) =>
    setMenu({
      ...at(e),
      items: [
        { label: 'New note', icon: 'page', run: run('new-page') },
        { label: 'New notebook', icon: 'notebook', run: run('new-notebook') },
        { label: 'New flashcard set', icon: 'cards', run: run('new-set') },
        { label: 'Create a quiz', icon: 'quiz', run: run('create-quiz') },
        { label: 'Import files', icon: 'upload', run: run('import') },
      ],
    });
  const moreMenu = (e: React.MouseEvent) =>
    setMenu({
      ...at(e),
      items: [
        { label: 'Bin', icon: 'trash', run: () => nav.go('bin') },
        { label: 'Settings', icon: 'settings', run: () => nav.go('settings') },
        { label: side ? 'Show the tab bar' : 'Show the sidebar', icon: 'sidebar', run: toggle },
      ],
    });

  const badge = (p: Page) => p === 'flashcards' && due > 0 && <span className="tt-badge">{due}</span>;
  const tools = (
    <div className="tt-tools">
      {!side && <FocusPill place="tablet" />}
      <button className="tt-round" onClick={open} aria-label="Search">
        <Icon name="search" size={20} stroke={2} />
      </button>
      <button className="tt-round tt-new" onClick={newMenu} aria-label="New">
        <Icon name="plus" size={21} stroke={2.2} />
      </button>
      {!side && (
        <button className="tt-round" onClick={moreMenu} aria-label="More">
          <Icon name="more" size={21} stroke={2.6} />
        </button>
      )}
    </div>
  );

  return (
    <div className={`shell tablet ${data.settings.design} page-${nav.page} ${side ? 'with-side' : 'with-tabs'}`}>
      {side ? (
        <nav className="tt-side" aria-label="Sections">
          <div className="tt-side-top">
            <button className="tt-toggle" onClick={toggle} aria-label="Show the tab bar" title="Show the tab bar">
              <Icon name="sidebar" size={21} stroke={1.9} />
            </button>
            {tools}
          </div>
          <h2 className="tt-title">MyStudy</h2>
          {rail.map((r) => (
            <button key={r.page} className={`tt-row ${sectionOf(nav.page) === r.page ? 'on' : ''}`} onClick={() => go(r.page)} aria-current={sectionOf(nav.page) === r.page ? 'page' : undefined}>
              <Icon name={r.icon} size={20} stroke={1.9} />
              <span>{r.label}</span>
              {badge(r.page)}
            </button>
          ))}
          <div className="flex1" />
          <FocusPill place="tablet" />
          <button className={`tt-row ${nav.page === 'bin' ? 'on' : ''}`} onClick={() => nav.go('bin')}>
            <Icon name="trash" size={20} stroke={1.9} />
            <span>Bin</span>
          </button>
          <button className={`tt-row ${nav.page === 'settings' ? 'on' : ''}`} onClick={() => nav.go('settings')}>
            <Icon name="settings" size={20} stroke={1.9} />
            <span>Settings</span>
          </button>
        </nav>
      ) : (
        <nav className="tt-bar" aria-label="Sections">
          <button className="tt-toggle" onClick={toggle} aria-label="Show the sidebar" title="Show the sidebar">
            <Icon name="sidebar" size={20} stroke={1.9} />
          </button>
          {rail.map((r) => (
            <button key={r.page} className={`tt-tab ${sectionOf(nav.page) === r.page ? 'on' : ''}`} onClick={() => go(r.page)} aria-current={sectionOf(nav.page) === r.page ? 'page' : undefined}>
              {r.label}
              {badge(r.page)}
            </button>
          ))}
        </nav>
      )}
      {!side && tools}
      <main className="stage">{children}</main>
      {menu && <ContextMenu {...menu} onClose={() => setMenu(null)} />}
    </div>
  );
}
