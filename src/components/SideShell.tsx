/*
 * The frame of design C (Ribbed Glass) on the Mac and in the browser: one sidebar for the whole app. On top the pages,
 * below them a tree that belongs to the open page: the Library's files (also on Home, Settings and the Bin), the notes
 * with their collections, the card sets, or the quizzes. The pages leave their own navigator out (lib/oneSidebar.ts).
 * It can be hidden (ui 'side.hidden'); a button at the top left of the page brings it back. The iPad and iPhone keep
 * their own frames (native/TabletShell, PhoneShell).
 */
import { useMemo, useState, type CSSProperties, type MouseEvent, type ReactNode } from 'react';
import type { Deck, DeckGroup } from '../types';
import { useStore, useUi } from '../store';
import { useNav, type Page } from '../nav';
import { ACTIONS } from '../lib/commands';
import { deckStats, groupStats, queueFor } from '../lib/derived';
import { dueLabel, openAttempt, quizDue } from '../lib/quizzes';
import { groupAllInactive, setActive } from '../lib/supersets';
import { navKeyLabel } from '../lib/shortcuts';
import { askSession, OneSidebar, SIDE_HIDDEN, useRunning, type Session } from '../lib/oneSidebar';
import { openCreateQuiz, pendingCreate, pendingSession } from '../pages/Practise';
import { Icon } from './Icon';
import { Navigator } from './Navigator';
import { MOD, useActionCtx, useSpotlight } from './Search';
import { ContextMenu, type MenuItem } from './FolderPicker';
import { openStudyOptions } from './StudyOptions';
import { showCollection } from './notes/Collections';

const PAGES: { page: Page; label: string; icon: string }[] = [
  { page: 'start', label: 'Home', icon: 'home' },
  { page: 'library', label: 'Library', icon: 'folder' },
  { page: 'pages', label: 'Notes', icon: 'page' },
  { page: 'flashcards', label: 'Cards', icon: 'cards' },
  { page: 'quizzes', label: 'Quizzes', icon: 'quiz' },
];

type Menu = { x: number; y: number; items: MenuItem[] } | null;

export function SideShell({ children }: { children: ReactNode }) {
  const nav = useNav();
  const { ui, setUi } = useUi();
  const hidden = ui[SIDE_HIDDEN] === '1';
  return (
    <OneSidebar.Provider value={true}>
      <div className={`shell ribbed page-${nav.page} ${hidden ? 'side-off' : ''}`}>
        {hidden ? (
          <button className="os-icon os-show" onClick={() => setUi(SIDE_HIDDEN, '0')} aria-label="Show the sidebar" title="Show the sidebar">
            <Icon name="sidebar" size={18} />
          </button>
        ) : (
          <Sidebar onHide={() => setUi(SIDE_HIDDEN, '1')} />
        )}
        <main className="stage">{children}</main>
      </div>
    </OneSidebar.Provider>
  );
}

function Sidebar({ onHide }: { onHide: () => void }) {
  const { data } = useStore();
  const nav = useNav();
  const ctx = useActionCtx();
  const { open: search } = useSpotlight();
  const [menu, setMenu] = useState<Menu>(null);
  const cardsDue = useMemo(() => queueFor(data, '').length, [data]);
  const quizzesDue = useMemo(() => data.quizSets.filter((z) => quizDue(data, z) <= Date.now()).length, [data]);
  const on = nav.page === 'workshop' ? 'flashcards' : nav.page;

  const go = (p: Page) => {
    // a click on the page you are on leads back to its overview
    if (p === 'pages') showCollection('');
    if (p === 'flashcards') askSession('review', null);
    if (p === 'quizzes') askSession('quiz', null);
    nav.go(p);
  };
  const newMenu = (e: MouseEvent) => {
    const r = e.currentTarget.getBoundingClientRect();
    const item = (id: string, label: string, icon: string): MenuItem => ({
      label,
      icon,
      run: () => {
        const a = ACTIONS.find((x) => x.id === id);
        if (a && (!a.when || a.when(ctx))) a.run(ctx);
      },
    });
    setMenu({
      x: r.left,
      y: r.bottom + 6,
      items: [
        item('new-page', 'New note', 'page'),
        item('new-notebook', 'New notebook', 'notebook'),
        item('new-set', 'New card set', 'cards'),
        item('create-quiz', 'Create a quiz', 'quiz'),
        item('import', 'Import files', 'upload'),
      ],
    });
  };
  const badge = (p: Page) => (p === 'flashcards' ? cardsDue : p === 'quizzes' ? quizzesDue : 0);

  return (
    <nav className="os" aria-label="Sidebar">
      <div className="os-top">
        <button className="os-icon" onClick={onHide} aria-label="Hide the sidebar" title="Hide the sidebar">
          <Icon name="sidebar" size={18} />
        </button>
        <span className="flex1" />
        <button className="os-icon" onClick={search} aria-label="Search" title={`Search  ${MOD}K`}>
          <Icon name="search" size={18} />
        </button>
        <button className="os-icon" onClick={newMenu} aria-label="New" title={`New (a quick note: ${MOD}N)`}>
          <Icon name="plus" size={19} />
        </button>
      </div>
      <div className="os-pages">
        {PAGES.map((p) => (
          <button key={p.page} className={`os-row ${on === p.page ? 'on' : ''}`} onClick={() => go(p.page)} aria-current={on === p.page ? 'page' : undefined} title={`${p.label}  ${navKeyLabel(p.page)}`}>
            <Icon name={p.icon} size={17} />
            <span className="os-label">{p.label}</span>
            {badge(p.page) > 0 && <span className="os-n">{badge(p.page)}</span>}
          </button>
        ))}
      </div>
      {on === 'pages' ? <Navigator key="pages" space="pages" embedded /> : on === 'flashcards' ? <CardTree setMenu={setMenu} /> : on === 'quizzes' ? <QuizTree /> : <Navigator key="library" embedded />}
      <div className="os-foot">
        <button className={`os-icon ${nav.page === 'bin' ? 'on' : ''}`} onClick={() => nav.go('bin')} aria-label="Bin" title={`Bin: deleted things, kept 14 days  ${navKeyLabel('bin')}`}>
          <Icon name="trash" size={17} />
        </button>
        <button className={`os-icon ${nav.page === 'settings' ? 'on' : ''}`} onClick={() => nav.go('settings')} aria-label="Settings" title={`Settings  ${navKeyLabel('settings')}`}>
          <Icon name="settings" size={17} />
        </button>
      </div>
      {menu && <ContextMenu {...menu} onClose={() => setMenu(null)} />}
    </nav>
  );
}

/** start a session on its page, also when that page is already open */
export function useStartSession() {
  const nav = useNav();
  return (s: Session) => {
    // the clicked row lets go of the keyboard: Space and 1–4 belong to the card now
    (document.activeElement as HTMLElement | null)?.blur?.();
    pendingSession.v = s;
    nav.go(s.kind === 'review' ? 'flashcards' : 'quizzes');
    askSession(s.kind, s);
  };
}

const indent = (depth: number) => ({ paddingLeft: 10 + depth * 18 }) as CSSProperties;

/* ------------------------------------------------------------------ card sets */
function CardTree({ setMenu }: { setMenu: (m: Menu) => void }) {
  const { data, update } = useStore();
  const { ui, setUi } = useUi();
  const nav = useNav();
  const running = useRunning();
  const start = useStartSession();
  const folded = new Set((ui['cnav.folded'] ?? '').split(',').filter(Boolean));
  const fold = (id: string) => {
    if (!folded.delete(id)) folded.add(id);
    setUi('cnav.folded', [...folded].join(','));
  };
  const known = new Set(data.deckGroups.map((g) => g.id));
  const parentOf = (id: string | null | undefined) => (id && known.has(id) ? id : null);
  const due = useMemo(() => {
    const m = new Map<string, number>();
    for (const k of data.decks) m.set(k.id, deckStats(data, k).due);
    for (const g of data.deckGroups) m.set(g.id, groupStats(data, g.id).due);
    return m;
  }, [data]);
  const byTitle = (a: { title: string }, b: { title: string }) => a.title.localeCompare(b.title);
  const editing = nav.page === 'workshop' ? nav.workshop : undefined;

  const deckMenu = (e: MouseEvent, k: Deck) => {
    e.preventDefault();
    setMenu({
      x: e.clientX,
      y: e.clientY,
      items: [
        { label: 'Study', icon: 'play', run: () => start({ kind: 'review', deckId: k.id }) },
        { label: 'Edit in the Workshop', icon: 'edit', run: () => nav.openWorkshop({ panel: 'sets', deckId: k.id }) },
        { label: 'Open beside notes', icon: 'columns', run: () => nav.openTab('review', k.id, { where: 'right' }) },
        { label: 'Review options…', icon: 'sliders', run: () => openStudyOptions(k.id) },
        { label: k.inactive ? 'Make active' : 'Make inactive', icon: 'eye', run: () => update((d) => setActive(d, [k.id], !!k.inactive)) },
      ],
    });
  };
  const deckRow = (k: Deck, depth: number) => {
    const on = editing ? editing.deckId === k.id : running?.kind === 'review' && running.deckId === k.id;
    return (
      <button
        key={k.id}
        className={`os-row ${on ? 'on' : ''}`}
        style={indent(depth)}
        title={`Study “${k.title}” (right-click for more)`}
        onClick={() => start({ kind: 'review', deckId: k.id })}
        onContextMenu={(e) => deckMenu(e, k)}
      >
        <Icon name="cards" size={15} />
        <span className="os-label">{k.title}</span>
        {!!due.get(k.id) && <span className="os-n">{due.get(k.id)}</span>}
      </button>
    );
  };
  const groupRow = (g: DeckGroup, depth: number): ReactNode => {
    const shut = folded.has(g.id);
    const on = !editing && !running && ui['cards.group'] === g.id;
    return (
      <div key={g.id}>
        <div className={`os-row ${on ? 'on' : ''}`} style={indent(depth)}>
          <button className={`tr-caret ${shut ? '' : 'open'}`} onClick={() => fold(g.id)} aria-expanded={!shut} aria-label={`${shut ? 'Unfold' : 'Fold'} ${g.title}`}>
            <Icon name="chevronRight" size={12} stroke={2.2} />
          </button>
          <button
            className="os-open"
            title={`Open “${g.title}”`}
            onClick={() => {
              setUi('cards.group', g.id);
              askSession('review', null);
              nav.go('flashcards');
            }}
          >
            <span className="dot" style={{ background: g.color }} />
            <span className="os-label">{g.title}</span>
            {!!due.get(g.id) && <span className="os-n">{due.get(g.id)}</span>}
          </button>
        </div>
        {!shut && tree(g.id, depth + 1)}
      </div>
    );
  };
  const tree = (parent: string | null, depth: number): ReactNode => (
    <>
      {data.deckGroups.filter((g) => parentOf(g.parentId) === parent && !groupAllInactive(data, g.id)).sort(byTitle).map((g) => groupRow(g, depth))}
      {data.decks.filter((k) => !k.inactive && parentOf(k.groupId) === parent).sort(byTitle).map((k) => deckRow(k, depth))}
    </>
  );
  const off = data.decks.filter((k) => k.inactive).sort(byTitle);
  return (
    <div className="os-tree">
      <p className="k">Active</p>
      {tree(null, 0)}
      {!data.decks.some((k) => !k.inactive) && <p className="nav-none">No active sets.</p>}
      {off.length > 0 && (
        <>
          <p className="k">Inactive</p>
          {off.map((k) => deckRow(k, 0))}
        </>
      )}
      <p className="k">Workshop</p>
      {(
        [
          ['sets', 'Edit sets', 'edit'],
          ['new', 'New set', 'plus'],
          ['import', 'Import', 'upload'],
          ['tailor', 'Deck Tailor', 'sparkle'],
        ] as const
      ).map(([panel, label, icon]) => (
        <button key={panel} className={`os-row ${editing?.panel === panel && !editing.deckId ? 'on' : ''}`} onClick={() => nav.openWorkshop({ panel, deckId: '' })}>
          <Icon name={icon} size={15} />
          <span className="os-label">{label}</span>
        </button>
      ))}
    </div>
  );
}

/* ------------------------------------------------------------------ quizzes */
function QuizTree() {
  const { data } = useStore();
  const running = useRunning();
  const start = useStartSession();
  const now = Date.now();
  const list = data.quizSets.map((z) => ({ z, at: quizDue(data, z), open: !!openAttempt(data, z.id) })).sort((a, b) => Number(b.open) - Number(a.open) || a.at - b.at);
  const row = ({ z, at, open }: (typeof list)[number]) => (
    <button key={z.id} className={`os-row ${running?.deckId === `qz:${z.id}` ? 'on' : ''}`} onClick={() => start({ kind: 'quiz', deckId: `qz:${z.id}` })} title={z.title}>
      <Icon name="quiz" size={15} />
      <span className="os-label">{z.title}</span>
      <span className="os-n">{open ? 'Started' : at <= now ? '' : dueLabel(at)}</span>
    </button>
  );
  const ready = list.filter((x) => x.open || x.at <= now);
  const later = list.filter((x) => !ready.includes(x));
  return (
    <div className="os-tree">
      {ready.length > 0 && <p className="k">Ready</p>}
      {ready.map(row)}
      {later.length > 0 && <p className="k">Later</p>}
      {later.map(row)}
      <p className="k">New</p>
      <button className="os-row" onClick={() => {
          // the dialog lives on the overview: during a quiz go back there first
          if (!running) return openCreateQuiz();
          pendingCreate.v = true;
          askSession('quiz', null);
        }}>
        <Icon name="plus" size={15} />
        <span className="os-label">Create a quiz</span>
      </button>
    </div>
  );
}
