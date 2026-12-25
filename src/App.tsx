/*
 * The app shell. The design (settings.design, layout only) picks the frame; the theme (settings.theme, lib/themes.ts)
 * only the colours:
 *   dusk      A · Rail: rail on the left + rounded stage. Start page A (cards) or, with settings.startStyle 'sidebar',
 *             B: the start page has its own sidebar (no rail) that morphs into the rail on the other pages
 *   bold      B · Bold: one sidebar for pages and files that can collapse by itself (components/BoldShell.tsx), edge to
 *             edge, fat type; colour accents and moving metal are options (ui 'bold.accents', 'bold.metal')
 *   ribbed    C · Ribbed Glass: one sidebar for pages, files, notes and sets (components/SideShell.tsx)
 */
import { useEffect, useRef } from 'react';
import { useStore } from './store';
import { NavProvider, sectionOf, useNav, type Page } from './nav';
import { Icon } from './components/Icon';
import { StartA, StartB, StartC } from './pages/Start';
import { StartD } from './pages/StartHome';
import { SideShell } from './components/SideShell';
import { BoldShell } from './components/BoldShell';
import { BOLD_ACCENTS, BOLD_METAL } from './lib/bold';
import { LibraryPage } from './pages/Library';
import { PagesPage } from './pages/Pages';
import { PractisePage } from './pages/Practise';
import { Workshop } from './components/Workshop';
import { SettingsPage } from './pages/Settings';
import { BinPage } from './pages/Bin';
import { SearchButton, SpotlightProvider, MOD, useActionCtx } from './components/Search';
import { ConfirmHost } from './components/Confirm';
import { AskHost } from './components/AskClaude';
import { PictureMenuHost } from './components/PictureMenu';
import { ACTIONS } from './lib/commands';
import { favIndexFor, navKeyLabel, navPageFor, parseFavorites, favKeyLabel, isNoteFav, noteOfFav } from './lib/shortcuts';
import { toast } from './components/Toast';
import { ToastHost } from './components/Toast';
import { BackupHost } from './components/Backup';
import { ImportHost } from './components/ImportDialog';
import { NotebookExportHost } from './components/NotebookExport';
import { PdfExportHost } from './components/PdfExport';
import { StudyOptionsHost } from './components/StudyOptions';
import { CardExportHost } from './components/CardExport';
import { QuickNoteHost } from './components/notes/QuickNote';
import { NoteSelectionHost } from './components/notes/Selection';
import { NoteExportHost } from './components/notes/ExportDialog';
import { NoteImportHost } from './components/notes/ImportNotes';
import { queueFor } from './lib/derived';
import { BundleExportHost } from './components/BundleExport';
import { UniLinkHost, UniSync } from './components/ReviewStatus';
import { DEMO } from './demo';
import { PhoneShell, usePhone } from './native/PhoneShell';
import { TabletShell, useTablet } from './native/TabletShell';
import type { Design, StartStyle } from './types';
import { THEMES, applyTheme, themeOf, withDesign } from './lib/themes';
import { LogoMark, hasPicture, useLogo, useLogoFavicon, useNativeAppIcon } from './components/AppLogo';
import { FindBar } from './components/FindBar';
// last, so the layouts of designs B and C come after the pages' own styles
import './styles/ribbed.css';
import './styles/bold.css';

export function App() {
  const { loaded, demo } = useStore();
  if (!loaded) return <div className="boot">MyStudy</div>;
  return (
    <NavProvider>
      <SpotlightProvider>
        <Shell />
        <BackupHost />
        <ImportHost />
        <NotebookExportHost />
        <PdfExportHost />
        <BundleExportHost />
        <UniLinkHost />
        <UniSync />
        <StudyOptionsHost />
        <CardExportHost />
        <QuickNoteHost />
        <NoteSelectionHost />
        <NoteExportHost />
        <NoteImportHost />
        <FindBar />
        <ToastHost />
        <ConfirmHost />
        <AskHost />
        <PictureMenuHost />
        {DEMO ? <DemoBar /> : demo && <DemoModeBar />}
      </SpotlightProvider>
    </NavProvider>
  );
}

export const RAIL: { page: Page; label: string; icon: string }[] = [
  { page: 'start', label: 'Start', icon: 'home' },
  { page: 'library', label: 'Library', icon: 'folder' },
  { page: 'pages', label: 'Notes', icon: 'page' },
  { page: 'flashcards', label: 'Cards', icon: 'cards' },
  { page: 'quizzes', label: 'Quizzes', icon: 'quiz' },
];

function Shell() {
  const { data } = useStore();
  const nav = useNav();
  const design = data.settings.design;
  const startStyle: StartStyle = design === 'dusk' ? (data.settings.startStyle ?? 'cards') : 'cards';
  const theme = themeOf(data.settings).id;
  useEffect(() => {
    document.documentElement.dataset.design = design;
    document.documentElement.dataset.start = startStyle;
  }, [design, startStyle]);
  // design B's two options: colour accents, moving metal on buttons and selection marks
  const accents = design === 'bold' ? (data.settings.ui[BOLD_ACCENTS] === '1' ? 'on' : 'off') : '';
  const metal = design === 'bold' && data.settings.ui[BOLD_METAL] === '1';
  useEffect(() => {
    const d = document.documentElement.dataset;
    if (accents) d.accents = accents;
    else delete d.accents;
    if (metal) d.metal = 'on';
    else delete d.metal;
  }, [accents, metal]);
  const firstTheme = useRef(true);
  useEffect(() => {
    applyTheme(theme, !firstTheme.current);
    firstTheme.current = false;
  }, [theme]);
  // Settings → Notes → Line spacing: lines made with Enter as close as pasted lines (tight, default) or with a gap
  const spacing = data.settings.ui['notes.lineSpacing'] === 'roomy' ? 'roomy' : 'tight';
  useEffect(() => {
    document.documentElement.dataset.lineSpacing = spacing;
  }, [spacing]);
  useLogoFavicon();
  useNativeAppIcon();

  // keyboard: letters switch pages (⌥⌘S Start, ⌥⌘L Library …, lib/shortcuts.ts); ⌘1 … ⌘0 run favourite actions
  const ctx = useActionCtx();
  const ctxRef = useRef(ctx);
  ctxRef.current = ctx;
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      const p = navPageFor(e);
      if (p) {
        e.preventDefault();
        if (p === 'workshop') ctxRef.current.nav.openWorkshop({ panel: 'new' });
        else nav.go(p);
        return;
      }
      const n = favIndexFor(e);
      if (n < 0) return;
      e.preventDefault();
      const c = ctxRef.current;
      const id = parseFavorites(c.data.settings.ui['cmd.favorites'])[n];
      if (id && isNoteFav(id)) {
        // a fixed note (Settings → Shortcuts)
        const note = c.data.items.find((i) => i.id === noteOfFav(id) && i.kind === 'note');
        if (note) return c.nav.openItem(note.id);
        return toast(noteOfFav(id) ? `The note on ${favKeyLabel(n)} is gone. Pick another in Settings → Shortcuts.` : `Pick the note for ${favKeyLabel(n)} in Settings → Shortcuts.`);
      }
      const a = id ? ACTIONS.find((x) => x.id === id) : undefined;
      if (!a) return toast(`No favourite on ${favKeyLabel(n)} yet. Star an action in the search (${MOD}K) to put it here.`);
      if (a.when && !a.when(c)) return toast(`“${a.title}” can’t run right now`);
      a.run(c);
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [nav]);

  const page = <PageView page={nav.page} design={design} startStyle={startStyle} />;
  const phone = usePhone();
  const tablet = useTablet();
  if (phone) return <PhoneShell rail={RAIL}>{page}</PhoneShell>;
  if (tablet) return <TabletShell rail={RAIL}>{page}</TabletShell>;

  if (design === 'bold') return <BoldShell>{page}</BoldShell>;
  if (design === 'ribbed') return <SideShell>{page}</SideShell>;

  const bare = startStyle === 'sidebar' && nav.page === 'start';
  return (
    <div className={`shell ${design} start-${startStyle} page-${nav.page}`}>
      {!bare && <Rail />}
      <main className="stage">{page}</main>
    </div>
  );
}

function PageView({ page, design, startStyle }: { page: Page; design: Design; startStyle: StartStyle }) {
  return (
    <>
      {page === 'start' && (design === 'bold' ? <StartC /> : design === 'ribbed' ? <StartD /> : startStyle === 'sidebar' ? <StartB /> : <StartA />)}
      {page === 'library' && <LibraryPage />}
      {page === 'pages' && <PagesPage />}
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
  const isOn = (p: Page) => sectionOf(nav.page) === p;
  const logo = useLogo();
  return (
    <nav className="rail" aria-label="Sections">
      <button className={`rail-logo ${hasPicture(logo) ? 'has-img' : ''}`} onClick={() => nav.go('start')} aria-label="MyStudy start">
        <LogoMark size={26} stroke={2} />
      </button>
      <div className="rail-sep" />
      {RAIL.map((r) => (
        <button
          key={r.page}
          className={`rb ${isOn(r.page) ? 'on' : ''}`}
          onClick={() => nav.go(r.page)}
          aria-current={isOn(r.page) ? 'page' : undefined}
          title={`${r.label}  ${navKeyLabel(r.page)}`}
        >
          <Icon name={r.icon} size={20} stroke={2} />
          {r.label}
          {r.page === 'flashcards' && due > 0 && <span className="rail-badge">{due}</span>}
        </button>
      ))}
      <div className="flex1" />
      <SearchButton className="rb rb-search" />
      <button className={`rb ${nav.page === 'bin' ? 'on' : ''}`} onClick={() => nav.go('bin')} title={`Deleted things, kept 14 days  ${navKeyLabel('bin')}`}>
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

/** demo mode (Settings → Demo mode): says so, and leads back to your data */
function DemoModeBar() {
  const { setDemo } = useStore();
  return (
    <div className="demo-bar mode" role="toolbar" aria-label="Demo mode">
      <span>Demo · sample data, nothing is saved</span>
      <button onClick={() => setDemo(true)} title="Start the demo over with fresh sample data">
        Reset
      </button>
      <button className="on" onClick={() => setDemo(false)} title="Leave demo mode">
        My data
      </button>
    </div>
  );
}

/** preview build only: switch designs and themes quickly, start over */
function DemoBar() {
  const { data, update } = useStore();
  const s = data.settings;
  const opts: [string, string, Partial<typeof s>][] = [
    ['a', 'A1', { design: 'dusk', startStyle: 'cards' }],
    ['b', 'A2', { design: 'dusk', startStyle: 'sidebar' }],
    ['c', 'B', { design: 'bold' }],
    ['d', 'C', { design: 'ribbed' }],
  ];
  const on = s.design === 'ribbed' ? 'd' : s.design === 'bold' ? 'c' : s.startStyle === 'sidebar' ? 'b' : 'a';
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
      {opts.map(([id, label, patch]) => (
        <button key={id} className={on === id ? 'on' : ''} onClick={() => update((d) => ({ ...d, settings: { ...withDesign(d.settings, patch.design!), ...patch } }))}>
          {label}
        </button>
      ))}
      <select aria-label="Theme" value={themeOf(s).id} onChange={(e) => update((d) => ({ ...d, settings: { ...d.settings, theme: e.target.value } }))}>
        {THEMES.map((t) => (
          <option key={t.id} value={t.id}>
            {t.name}
          </option>
        ))}
      </select>
      <button onClick={reset} title="Start over with the sample data">Reset</button>
    </div>
  );
}
