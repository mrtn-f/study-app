/*
 * The frame of design B (Bold) on the Mac and in the browser: the menu and the file navigator are one bar on the left,
 * the page goes edge to edge beside it. "Auto collapse" (the switch at the bottom, ui 'bold.collapse') keeps the bar
 * slim: icons, and folders as three letters. It opens over the page while pointed at (or reached with Tab). Switched
 * off, it stays open and the page makes room. The trees are the same as in design C (SideShell.tsx, Navigator).
 * The iPad and iPhone keep their own frames (native/TabletShell, PhoneShell).
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useStore, useUi } from '../store';
import { sectionOf, useNav, type Page } from '../nav';
import { queueFor } from '../lib/derived';
import { quizDue } from '../lib/quizzes';
import { navKeyLabel } from '../lib/shortcuts';
import { inLibrary, inPages } from '../lib/spaces';
import { OneSidebar } from '../lib/oneSidebar';
import { autoCollapse, BOLD_ACCENTS, BOLD_COLLAPSE, BOLD_METAL, shortName } from '../lib/bold';
import { Icon } from './Icon';
import { useOpenOnReveal } from '../lib/reveal';
import { Liquid } from './Liquid';
import { FocusPill } from './FocusTimer';
import { Navigator } from './Navigator';
import { MOD, useSpotlight } from './Search';
import { ContextMenu } from './FolderPicker';
import { CardTree, PAGES, QuizTree, useGoPage, type Menu } from './SideShell';

/** menus and dialogs the bar opened live on <body>: while one is up, the bar stays open under it */
const HOLDS = '.fp-pop, .ctx-menu, .modal-back, .nc-back';

export function BoldShell({ children }: { children: ReactNode }) {
  const nav = useNav();
  return (
    <OneSidebar.Provider value={true}>
      <div className={`shell bold page-${nav.page}`}>
        <Bar />
        <main className="stage">{children}</main>
      </div>
    </OneSidebar.Provider>
  );
}

function Bar() {
  const { data } = useStore();
  const { ui, setUi } = useUi();
  const nav = useNav();
  const goPage = useGoPage();
  const { open: search } = useSpotlight();
  const [menu, setMenu] = useState<Menu>(null);
  const [over, setOver] = useState(false);
  const bar = useRef<HTMLElement>(null);
  const timer = useRef(0);
  const auto = autoCollapse(ui);
  const open = !auto || over;
  const metal = ui[BOLD_METAL] === '1';
  const on = sectionOf(nav.page);

  const cardsDue = useMemo(() => queueFor(data, '').length, [data]);
  const quizzesDue = useMemo(() => data.quizSets.filter((z) => quizDue(data, z) <= Date.now()).length, [data]);
  const badge = (p: Page) => (p === 'flashcards' ? cardsDue : p === 'quizzes' ? quizzesDue : 0);

  // what the slim bar shows of the tree: the top folders (collections, supersets) as three letters
  const short = useMemo(() => {
    const top =
      on === 'flashcards'
        ? data.deckGroups.filter((g) => !g.parentId).map((g) => ({ id: g.id, name: g.title }))
        : on === 'quizzes'
          ? []
          : data.folders.filter((f) => !f.parentId && (on === 'pages' ? inPages(f) : inLibrary(f))).map((f) => ({ id: f.id, name: f.name }));
    return top.sort((a, b) => a.name.localeCompare(b.name)).slice(0, 12);
  }, [data.deckGroups, data.folders, on]);

  const enter = () => {
    window.clearTimeout(timer.current);
    setOver(true);
  };
  /** closes once the pointer is gone, nothing in it has the keyboard and no menu of its is open */
  const leave = () => {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      const el = bar.current;
      if (!el || el.matches(':hover')) return;
      const a = document.activeElement as HTMLElement | null;
      const typing = !!a && el.contains(a) && (a.tagName === 'INPUT' || a.matches(':focus-visible'));
      if (typing || document.querySelector(HOLDS)) return leave();
      setOver(false);
    }, 160);
  };
  useEffect(() => () => window.clearTimeout(timer.current), []);
  useOpenOnReveal(bar, enter, leave);

  return (
    <div className={`bs ${open ? 'open' : ''} ${auto ? 'auto' : ''}`}>
      <nav className="os bs-bar" ref={bar} aria-label="Sidebar" onPointerEnter={enter} onPointerLeave={leave} onFocus={(e) => (e.target as HTMLElement).matches(':focus-visible') && enter()} onBlur={leave}>
        <button className="bs-row bs-search" onClick={search} title={`Search  ${MOD}K`} aria-label="Search">
          <span className="bs-i">
            <Icon name="search" size={18} />
          </span>
          <span className="bs-t">Find anything</span>
        </button>
        <div className="bs-pages">
          {PAGES.map((p) => (
            <button key={p.page} className={`bs-row bs-page ${on === p.page ? 'on' : ''}`} onClick={() => goPage(p.page)} aria-current={on === p.page ? 'page' : undefined} title={`${p.label}  ${navKeyLabel(p.page)}`}>
              {metal && on === p.page && <Liquid key={ui[BOLD_ACCENTS] ?? ''} width={open ? 260 : 52} height={46} />}
              <span className="bs-i">
                <Icon name={p.icon} size={19} />
              </span>
              <span className="bs-t">{p.label}</span>
              {badge(p.page) > 0 && <span className="bs-n">{badge(p.page)}</span>}
            </button>
          ))}
        </div>
        <div className="bs-mid">
          <div className="bs-short" aria-hidden="true">
            {short.map((f) => (
              <span key={f.id}>{shortName(f.name)}</span>
            ))}
          </div>
          <div className="bs-tree" {...(open ? {} : ({ inert: '' } as object))}>
            {on === 'pages' ? <Navigator key="pages" space="pages" embedded /> : on === 'flashcards' ? <CardTree setMenu={setMenu} /> : on === 'quizzes' ? <QuizTree /> : <Navigator key="library" embedded />}
          </div>
        </div>
        <FocusPill place="bold" />
        <button className={`bs-row bs-low ${nav.page === 'settings' ? 'on' : ''}`} onClick={() => nav.go('settings')} title={`Settings  ${navKeyLabel('settings')}`}>
          <span className="bs-i">
            <Icon name="settings" size={18} />
          </span>
          <span className="bs-t">Settings</span>
        </button>
        <button className={`bs-row bs-low ${nav.page === 'bin' ? 'on' : ''}`} onClick={() => nav.go('bin')} title={`Bin: deleted things, kept 14 days  ${navKeyLabel('bin')}`}>
          <span className="bs-i">
            <Icon name="trash" size={18} />
          </span>
          <span className="bs-t">Bin</span>
        </button>
        <button
          className="bs-row bs-auto"
          role="switch"
          aria-checked={auto}
          onClick={() => {
            setUi(BOLD_COLLAPSE, auto ? '0' : '1');
            setOver(true);
          }}
          title={auto ? 'The bar opens when you point at it. Click to keep it open.' : 'The bar stays open. Click to let it collapse by itself.'}
        >
          <span className="bs-i">
            <Icon name="sidebar" size={18} />
          </span>
          <span className="bs-t">Auto collapse</span>
          <span className={`switch ${auto ? 'on' : ''}`} aria-hidden="true" />
        </button>
        {menu && <ContextMenu {...menu} onClose={() => setMenu(null)} />}
      </nav>
    </div>
  );
}
