/*
 * The app shell. The design (settings.design) picks the frame:
 *   dusk      rail on the left + rounded stage (MyCalendar Dusk)
 *   glass     the start page has its own sidebar; other pages get the slide-3 rail; the Library adds the navigator
 *   launcher  a light top bar with the wordmark and links
 */
import { useEffect } from 'react';
import { useStore } from './store';
import { NavProvider, useNav, type Page } from './nav';
import { Icon } from './components/Icon';
import { StartA, StartB, StartC } from './pages/Start';
import { LibraryPage } from './pages/Library';
import { PractisePage } from './pages/Practise';
import { Workshop } from './components/Workshop';
import { SettingsPage } from './pages/Settings';
import { queueFor } from './lib/derived';
import { useCalendarToday } from './lib/useCalendar';
import { DEMO } from './demo';
import type { Design } from './types';

export function App() {
  const { loaded } = useStore();
  if (!loaded) return <div className="boot">MyStudy</div>;
  return (
    <NavProvider>
      <Shell />
      {DEMO && <DemoBar />}
    </NavProvider>
  );
}

const RAIL: { page: Page | 'pages'; label: string; icon: string }[] = [
  { page: 'start', label: 'Start', icon: 'home' },
  { page: 'library', label: 'Library', icon: 'folder' },
  { page: 'pages', label: 'Pages', icon: 'page' },
  { page: 'flashcards', label: 'Cards', icon: 'cards' },
  { page: 'quizzes', label: 'Quizzes', icon: 'quiz' },
  { page: 'workshop', label: 'Workshop', icon: 'wand' },
];

function Shell() {
  const { data } = useStore();
  const nav = useNav();
  const design = data.settings.design;
  useEffect(() => {
    document.documentElement.dataset.design = design;
  }, [design]);

  // keyboard: ⌘1–6 switch pages
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.shiftKey || e.altKey) return;
      const n = Number(e.key);
      if (n >= 1 && n <= RAIL.length) {
        e.preventDefault();
        const r = RAIL[n - 1];
        if (r.page === 'pages') nav.setLibFilter('note');
        else nav.go(r.page);
      }
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [nav]);

  const page = (
    <>
      {nav.page === 'start' && (design === 'dusk' ? <StartA /> : design === 'glass' ? <StartB /> : <StartC />)}
      {nav.page === 'library' && <LibraryPage />}
      {nav.page === 'flashcards' && <PractisePage mode="flashcards" />}
      {nav.page === 'quizzes' && <PractisePage mode="quizzes" />}
      {nav.page === 'workshop' && <Workshop />}
      {nav.page === 'settings' && <SettingsPage />}
    </>
  );

  if (design === 'launcher')
    return (
      <div className={`shell launcher page-${nav.page}`}>
        <LauncherBar />
        <main className="stage">{page}</main>
      </div>
    );

  const bare = design === 'glass' && nav.page === 'start';
  return (
    <div className={`shell ${design} page-${nav.page}`}>
      {!bare && <Rail />}
      <main className="stage">{page}</main>
    </div>
  );
}

function Rail() {
  const { data } = useStore();
  const nav = useNav();
  const due = queueFor(data, '').length;
  const isOn = (p: Page | 'pages') => (p === 'pages' ? nav.page === 'library' && nav.libFilter === 'note' : p === 'library' ? nav.page === 'library' && nav.libFilter !== 'note' : nav.page === p);
  return (
    <nav className="rail" aria-label="Sections">
      <button className="rail-logo" onClick={() => nav.go('start')} aria-label="MyStudy start">
        <Icon name="book" size={26} stroke={2} />
      </button>
      <div className="rail-sep" />
      {RAIL.map((r) => (
        <button
          key={r.page}
          className={`rb ${isOn(r.page) ? 'on' : ''}`}
          onClick={() => (r.page === 'pages' ? nav.setLibFilter('note') : nav.go(r.page))}
          aria-current={isOn(r.page) ? 'page' : undefined}
        >
          <Icon name={r.icon} size={20} stroke={2} />
          {r.label}
          {r.page === 'flashcards' && due > 0 && <span className="rail-badge">{due}</span>}
        </button>
      ))}
      <div className="flex1" />
      <button className={`rb ${nav.page === 'settings' ? 'on' : ''}`} onClick={() => nav.go('settings')}>
        <Icon name="settings" size={20} stroke={2} />
        Settings
      </button>
    </nav>
  );
}

function LauncherBar() {
  const { data } = useStore();
  const nav = useNav();
  const cal = useCalendarToday();
  const due = queueFor(data, '').length;
  const links: [Page | 'pages', string][] = [
    ['library', 'Library'],
    ['pages', 'Pages'],
    ['flashcards', 'Flashcards'],
    ['quizzes', 'Quizzes'],
    ['workshop', 'Workshop'],
  ];
  return (
    <header className="lbar">
      <button className="wordmark" onClick={() => nav.go('start')}>
        mystudy
      </button>
      {nav.page !== 'start' && (
        <nav className="lbar-links">
          {links.map(([p, label]) => {
            const on = p === 'pages' ? nav.page === 'library' && nav.libFilter === 'note' : p === 'library' ? nav.page === 'library' && nav.libFilter !== 'note' : nav.page === p;
            return (
              <button key={p} className={on ? 'on' : ''} onClick={() => (p === 'pages' ? nav.setLibFilter('note') : nav.go(p))}>
                {label}
                {p === 'flashcards' && due > 0 && <span className="lbar-badge">{due}</span>}
              </button>
            );
          })}
        </nav>
      )}
      <div className="lbar-right">
        <span className="lbar-cal">
          <span className={`dot ${cal?.connected ? 'on' : ''}`} />
          {cal?.connected ? 'Connected to MyCalendar' : 'MyCalendar not connected'}
        </span>
        <button className={nav.page === 'settings' ? 'on' : ''} onClick={() => nav.go('settings')}>
          Settings
        </button>
      </div>
    </header>
  );
}

/** preview build only: switch designs quickly, start over */
function DemoBar() {
  const { data, update } = useStore();
  const opts: [Design, string][] = [['dusk', 'A'], ['glass', 'B'], ['launcher', 'C2']];
  const reset = () => {
    try {
      localStorage.removeItem('mystudy-demo/data');
      localStorage.removeItem('mystudy/workspace');
      sessionStorage.removeItem('mystudy/page');
    } catch {
      /* ignore */
    }
    location.reload();
  };
  return (
    <div className="demo-bar" role="toolbar" aria-label="Preview">
      <span>Preview · sample data</span>
      {opts.map(([id, label]) => (
        <button key={id} className={data.settings.design === id ? 'on' : ''} onClick={() => update((d) => ({ ...d, settings: { ...d.settings, design: id } }))}>
          {label}
        </button>
      ))}
      <button onClick={reset} title="Start over with the sample data">Reset</button>
    </div>
  );
}
