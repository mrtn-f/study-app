/*
 * The frame of design C (Ribbed Glass) on the Mac and in the browser: one sidebar for the whole app. On top the pages,
 * below them a tree that belongs to the open page: the Library's files (also on Home, Settings and the Bin), the notes
 * with their collections, the card sets, or the quizzes. The pages leave their own navigator out (lib/oneSidebar.ts).
 * It can be hidden (ui 'side.hidden'); a button at the top left of the page brings it back. The iPad and iPhone keep
 * their own frames (native/TabletShell, PhoneShell).
 */
import { useEffect, useMemo, useState, type CSSProperties, type MouseEvent, type ReactNode } from 'react';
import type { Deck, DeckGroup } from '../types';
import { useStore, useUi } from '../store';
import { sectionOf, useNav, type Page } from '../nav';
import { ACTIONS } from '../lib/commands';
import { deckStats, queueFor } from '../lib/derived';
import { CARDS_SIDE } from '../lib/homePrefs';
import { dueLabel, openAttempt, quizDue } from '../lib/quizzes';
import { decksInGroup, setActive } from '../lib/supersets';
import { navKeyLabel } from '../lib/shortcuts';
import { askSession, OneSidebar, SIDE_HIDDEN, useRunning, type Session } from '../lib/oneSidebar';
import { pendingSession } from '../pages/Practise';
import { Icon } from './Icon';
import { REVEAL_EVENT, revealInNavigator } from '../lib/explorer';
import { Navigator } from './Navigator';
import { FocusPill } from './FocusTimer';
import { MOD, useActionCtx, useSpotlight } from './Search';
import { ContextMenu, type MenuItem } from './FolderPicker';
import { openStudyOptions } from './StudyOptions';
import { showCollection } from './notes/Collections';

export const PAGES: { page: Page; label: string; icon: string }[] = [
  { page: 'start', label: 'Home', icon: 'home' },
  { page: 'library', label: 'Library', icon: 'folder' },
  { page: 'pages', label: 'Notes', icon: 'page' },
  { page: 'flashcards', label: 'Cards', icon: 'cards' },
  { page: 'quizzes', label: 'Quizzes', icon: 'quiz' },
];

export type Menu = { x: number; y: number; items: MenuItem[] } | null;

export function SideShell({ children }: { children: ReactNode }) {
  const nav = useNav();
  const { ui, setUi } = useUi();
  const hidden = ui[SIDE_HIDDEN] === '1';
  // "Show in navigator" brings the hidden sidebar back; its file tree then hears the same event
  useEffect(() => {
    if (!hidden) return;
    const on = (e: Event) => {
      const { id, open } = (e as CustomEvent<{ id: string; open: boolean }>).detail;
      if (!open) return;
      setUi(SIDE_HIDDEN, '0');
      window.setTimeout(() => revealInNavigator(id, true), 60);
    };
    window.addEventListener(REVEAL_EVENT, on);
    return () => window.removeEventListener(REVEAL_EVENT, on);
  });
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
        {hidden && <FocusPill place="float" />}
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
  const on = sectionOf(nav.page);

  const go = useGoPage();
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
      <FocusPill place="side" />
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

/** a page's button in the sidebar; a click on the page you are on leads back to its overview */
export function useGoPage() {
  const nav = useNav();
  return (p: Page) => {
    if (p === 'pages') showCollection('');
    if (p === 'flashcards') askSession('review', null);
    if (p === 'quizzes') askSession('quiz', null);
    nav.go(p);
  };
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

/** a tree's section: its heading folds it (ui key), `tools` show on hover */
function Section({ id, label, n, tools, children }: { id: string; label: string; n?: number; tools?: ReactNode; children: ReactNode }) {
  const { ui, setUi } = useUi();
  const shut = ui[id] === '1';
  return (
    <>
      <div className="k">
        <button className="os-sec" aria-expanded={!shut} onClick={() => setUi(id, shut ? '0' : '1')}>
          {label}
          <Icon name="chevronRight" size={12} stroke={2.2} />
          {shut && !!n && <span className="os-n">{n}</span>}
        </button>
        {tools && <span className="os-tools">{tools}</span>}
      </div>
      {!shut && children}
    </>
  );
}

const indent = (depth: number) => ({ paddingLeft: 10 + depth * 18, '--d': depth }) as CSSProperties;

/* ------------------------------------------------------------------ card sets */
export function CardTree({ setMenu }: { setMenu: (m: Menu) => void }) {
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
  const due = useMemo(() => new Map(data.decks.map((k) => [k.id, deckStats(data, k).due])), [data]);
  const byTitle = (a: { title: string }, b: { title: string }) => a.title.localeCompare(b.title);
  const editing = nav.page === 'workshop' ? nav.workshop : undefined;

  const deckMenu = (e: MouseEvent, k: Deck) => {
    e.preventDefault();
    setMenu({
      x: e.clientX,
      y: e.clientY,
      items: [
        { label: 'Study', icon: 'play', run: () => start({ kind: 'review', deckId: k.id }) },
        { label: 'Edit set', icon: 'edit', run: () => nav.openWorkshop({ panel: 'sets', deckId: k.id }) },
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
  /** Active and Inactive show the same supersets, each with only its own sets inside */
  type Side = 'active' | 'inactive';
  const mine = (k: Deck, side: Side) => !!k.inactive === (side === 'inactive');
  const groupRow = (g: DeckGroup, depth: number, side: Side): ReactNode => {
    const off = side === 'inactive';
    const key = off ? `x:${g.id}` : g.id;
    const shut = folded.has(key);
    const n = decksInGroup(data, g.id).reduce((sum, k) => sum + (mine(k, side) ? due.get(k.id)! : 0), 0);
    const on = !editing && !running && ui['cards.group'] === g.id && off === (ui[CARDS_SIDE] === 'off');
    return (
      <div key={key}>
        <div className={`os-row ${on ? 'on' : ''}`} style={indent(depth)}>
          <button className={`tr-caret ${shut ? '' : 'open'}`} onClick={() => fold(key)} aria-expanded={!shut} aria-label={`${shut ? 'Unfold' : 'Fold'} ${g.title}`}>
            <Icon name="chevronRight" size={12} stroke={2.2} />
          </button>
          <button
            className="os-open"
            title={`Open “${g.title}”`}
            onClick={() => {
              setUi('cards.group', g.id);
              setUi(CARDS_SIDE, off ? 'off' : '');
              askSession('review', null);
              nav.go('flashcards');
            }}
          >
            <span className="dot" style={{ background: g.color }} />
            <span className="os-label">{g.title}</span>
            {n > 0 && <span className="os-n">{n}</span>}
          </button>
        </div>
        {!shut && tree(g.id, depth + 1, side)}
      </div>
    );
  };
  const shows = (g: DeckGroup, side: Side) => {
    const inside = decksInGroup(data, g.id);
    // an empty superset stays with the active ones
    return inside.length ? inside.some((k) => mine(k, side)) : side === 'active';
  };
  const tree = (parent: string | null, depth: number, side: Side): ReactNode => (
    <>
      {data.deckGroups.filter((g) => parentOf(g.parentId) === parent && shows(g, side)).sort(byTitle).map((g) => groupRow(g, depth, side))}
      {data.decks.filter((k) => mine(k, side) && parentOf(k.groupId) === parent).sort(byTitle).map((k) => deckRow(k, depth))}
    </>
  );
  const count = (side: Side) => data.decks.filter((k) => mine(k, side)).length;
  return (
    <div className="os-tree">
      <Section
        id="cnav.shut.active"
        label="Active"
        n={count('active')}
        tools={
          <button onClick={() => nav.openWorkshop({ panel: 'new' })} aria-label="New card set" title="New card set">
            <Icon name="plus" size={15} />
          </button>
        }
      >
        {tree(null, 0, 'active')}
        {!count('active') && <p className="nav-none">No active sets.</p>}
      </Section>
      {count('inactive') > 0 && (
        <Section id="cnav.shut.inactive" label="Inactive" n={count('inactive')}>
          {tree(null, 0, 'inactive')}
        </Section>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ quizzes */
export function QuizTree() {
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
      {ready.length > 0 && (
        <Section id="qnav.shut.ready" label="Ready" n={ready.length}>
          {ready.map(row)}
        </Section>
      )}
      {later.length > 0 && (
        <Section id="qnav.shut.later" label="Later" n={later.length}>
          {later.map(row)}
        </Section>
      )}
      {!list.length && <p className="nav-none">No quizzes yet.</p>}
    </div>
  );
}
