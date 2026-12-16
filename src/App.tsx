/*
 * The app shell. The design (settings.design) picks the frame:
 *   dusk      rail on the left + rounded stage (MyCalendar Dusk)
 *   glass     the start page has its own sidebar; other pages get the slide-3 rail; the Library adds the navigator
 *   launcher  a light top bar with the wordmark and links
 */
import { useEffect, useRef, useState } from 'react';
import { useStore } from './store';
import { NavProvider, useNav, type Page } from './nav';
import { Icon } from './components/Icon';
import { StartA, StartB, StartC } from './pages/Start';
import { LibraryPage } from './pages/Library';
import { PractisePage } from './pages/Practise';
import { Workshop } from './components/Workshop';
import { SettingsPage } from './pages/Settings';
import { BinPage } from './pages/Bin';
import { SearchButton, SpotlightProvider, MOD, useSpotlight } from './components/Search';
import { ToastHost } from './components/Toast';
import { BackupHost } from './components/Backup';
import { queueFor } from './lib/derived';
import { useCalendarToday } from './lib/useCalendar';
import { DEMO } from './demo';
import type { Design } from './types';

export function App() {
  const { loaded } = useStore();
  if (!loaded) return <div className="boot">MyStudy</div>;
  return (
    <NavProvider>
      <SpotlightProvider>
        <Shell />
        <BackupHost />
        <ToastHost />
        {DEMO && <DemoBar />}
      </SpotlightProvider>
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

  const page = <PageView page={nav.page} design={design} />;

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

function PageView({ page, design, preview }: { page: Page; design: Design; preview?: boolean }) {
  return (
    <>
      {page === 'start' && (design === 'dusk' ? <StartA /> : design === 'glass' ? <StartB /> : <StartC preview={preview} />)}
      {page === 'library' && <LibraryPage />}
      {page === 'flashcards' && <PractisePage mode="flashcards" />}
      {page === 'quizzes' && <PractisePage mode="quizzes" />}
      {page === 'workshop' && <Workshop />}
      {page === 'settings' && <SettingsPage />}
      {page === 'bin' && <BinPage />}
    </>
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
      <SearchButton className="rb rb-search" />
      <button className={`rb ${nav.page === 'bin' ? 'on' : ''}`} onClick={() => nav.go('bin')} title="Deleted things, kept 14 days">
        <Icon name="trash" size={20} stroke={2} />
        Bin
      </button>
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
      <Wordmark />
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
        {nav.page !== 'start' && <LbarSearch />}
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

function LbarSearch() {
  const { open } = useSpotlight();
  return (
    <button className="lbar-search" onClick={open} title="Search pages, files and actions">
      <Icon name="search" size={15} stroke={2} /> Search <kbd>{MOD}K</kbd>
    </button>
  );
}

/*
 * The launcher's wordmark switches between the search screen and the last other page. Pointing at it shows a
 * small live preview of the page it leads to, growing from the cursor towards the bottom right.
 */
function Wordmark() {
  const nav = useNav();
  const { data } = useStore();
  const target: Page = nav.page === 'start' ? nav.lastOther : 'start';
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const timer = useRef(0);
  const go = () => {
    window.clearTimeout(timer.current);
    setAt(null);
    nav.go(target);
  };
  const W = 440;
  const scale = W / window.innerWidth;
  const H = Math.round(window.innerHeight * scale);
  const label: Record<Page, string> = { start: 'Search', library: 'Library', flashcards: 'Flashcards', quizzes: 'Quizzes', workshop: 'Flashcard Workshop', settings: 'Settings', bin: 'Bin' };
  return (
    <div
      className="wordmark-wrap"
      onMouseEnter={(e) => {
        const { clientX: x, clientY: y } = e;
        timer.current = window.setTimeout(() => setAt({ x, y }), 280);
      }}
      onMouseLeave={() => {
        window.clearTimeout(timer.current);
        setAt(null);
      }}
    >
      <button className="wordmark" onClick={go} aria-label={`mystudy — go to ${label[target]}`}>
        mystudy
      </button>
      {at && (
        <div className="page-peek" role="link" tabIndex={-1} style={{ left: at.x - 6, top: at.y - 6, width: W, height: H + 34 }} onClick={go} aria-label={`Go to ${label[target]}`}>
          <span className="pp-label">
            {label[target]} <span>↵ click to switch</span>
          </span>
          <span className="pp-frame" style={{ height: H }} {...({ inert: '' } as object)}>
            <span className={`pp-inner shell launcher page-${target}`} style={{ width: window.innerWidth, height: window.innerHeight, transform: `scale(${scale})` }}>
              <main className="stage">
                <PageView page={target} design={data.settings.design} preview />
              </main>
            </span>
          </span>
        </div>
      )}
    </div>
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
