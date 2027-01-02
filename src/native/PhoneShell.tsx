/*
 * The iPhone frame (any design): the page fills the screen, a floating glass tab bar at the bottom with the main
 * sections and "More" for the rest (a sheet), and a round Search button beside it. Scrolling down shrinks the bar to
 * its icons; scrolling up (or reaching the top) brings the labels back. Section labels and icons come from the desktop rail (RAIL in App.tsx), so a renamed
 * section is renamed here too. Used by App.tsx's Shell when usePhone() is true (iPhone app, narrow windows of it).
 */
import { useEffect, useState, type ReactNode } from 'react';
import { sectionOf, useNav, type Page } from '../nav';
import { useStore } from '../store';
import { Icon } from '../components/Icon';
import { FocusPill } from '../components/FocusTimer';
import { useSpotlight } from '../components/Search';
import { queueFor } from '../lib/derived';
import { NATIVE } from './platform';
import { useSwipeBack } from './swipeBack';
import { useWorkspace } from '../workspace';

const MAIN: Page[] = ['library', 'pages', 'flashcards']; // beside Home these get a tab, the rest go under More

export function usePhone() {
  const q = '(max-width: 760px)';
  const [on, setOn] = useState(() => NATIVE && window.matchMedia(q).matches);
  useEffect(() => {
    if (!NATIVE) return;
    const m = window.matchMedia(q);
    const f = () => setOn(m.matches);
    m.addEventListener('change', f);
    return () => m.removeEventListener('change', f);
  }, []);
  return on;
}

export function PhoneShell({ rail, children }: { rail: { page: Page; label: string; icon: string }[]; children: ReactNode }) {
  const nav = useNav();
  const { data } = useStore();
  const { open } = useSpotlight();
  const [more, setMore] = useState(false);
  const due = queueFor(data, '').length;
  // Library with a file open: the file fills the screen; tapping Library again shows the files over it
  const [files, setFiles] = useState(false);
  const { ws } = useWorkspace();
  useEffect(() => setFiles(false), [ws.focus, ws.root]);
  // edge swipe: an open file goes back to the files first
  useSwipeBack(nav.back, () => {
    if (nav.page !== 'library' || files || !ws.root) return false;
    setFiles(true);
    return true;
  });
  const tabs = rail.filter((r) => MAIN.includes(r.page));
  const rest: { page?: Page; label: string; icon: string; run?: () => void }[] = [
    ...rail.filter((r) => r.page !== 'start' && !tabs.includes(r)),
    { page: 'bin', label: 'Bin', icon: 'trash' },
    { page: 'settings', label: 'Settings', icon: 'settings' },
  ];
  const go = (p: Page) => {
    setMore(false);
    if (p === 'library' && nav.page === 'library') setFiles((f) => !f);
    else setFiles(false);
    nav.go(p);
  };
  const tab = (p: Page, label: string, icon: string) => (
    <button key={p} className={`pt ${sectionOf(nav.page) === p ? 'on' : ''}`} onClick={() => go(p)} aria-current={sectionOf(nav.page) === p ? 'page' : undefined}>
      <Icon name={icon} size={22} stroke={2} />
      <span>{label}</span>
      {p === 'flashcards' && due > 0 && <span className="pt-badge">{due}</span>}
    </button>
  );
  const moreOn = rest.some((r) => r.page === sectionOf(nav.page));
  // scrolling down anywhere in the page shrinks the tab bar (iOS 26 style); up brings it back
  const [mini, setMini] = useState(false);
  useEffect(() => {
    const last = new WeakMap<EventTarget, number>();
    const f = (e: Event) => {
      const el = e.target as HTMLElement;
      const y = el === (document as unknown as HTMLElement) ? window.scrollY : el.scrollTop;
      if (typeof y !== 'number') return;
      const prev = last.get(el) ?? y;
      last.set(el, y);
      if (y < 24) setMini(false);
      else if (y - prev > 6) setMini(true);
      else if (prev - y > 6) setMini(false);
    };
    document.addEventListener('scroll', f, { capture: true, passive: true });
    return () => document.removeEventListener('scroll', f, { capture: true });
  }, []);
  useEffect(() => setMini(false), [nav.page]);
  return (
    <div className={`shell phone page-${nav.page} ${files ? 'show-files' : ''}`}>
      <main className="stage">{children}</main>
      <div className={`phone-dock ${mini ? 'mini' : ''}`}>
      <nav className="phone-tabs" aria-label="Sections">
        {tab('start', 'Home', 'home')}
        {tabs.map((r) => tab(r.page, r.label, r.icon))}
        <button className={`pt ${moreOn || more ? 'on' : ''}`} onClick={() => setMore((m) => !m)} aria-expanded={more}>
          <Icon name="menu" size={22} stroke={2} />
          <span>More</span>
        </button>
      </nav>
      <button className="phone-search" onClick={open} aria-label="Search">
        <Icon name="search" size={22} stroke={2} />
      </button>
      <FocusPill place="phone" />
      </div>
      {more && (
        <div className="phone-more" onClick={() => setMore(false)}>
          <div className="pm-sheet" onClick={(e) => e.stopPropagation()} role="menu">
            <span className="pm-grab" />
            {rest.map((r) => (
              <button
                key={r.label}
                role="menuitem"
                className={sectionOf(nav.page) === r.page ? 'on' : ''}
                onClick={() => (r.run ? (setMore(false), r.run()) : go(r.page!))}
              >
                <Icon name={r.icon} size={20} stroke={2} />
                {r.label}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
