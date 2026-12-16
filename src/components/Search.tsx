/*
 * Search UI: <SearchBox> (the field + filter chips + results, used by the launcher start page) and <Spotlight> (the
 * ⌘K overlay, every design). Filters: Tab / ⇧Tab cycle, ⌘1–5 pick one, "> " searches actions only.
 * ⌘K anywhere: on the launcher start page it focuses the big field, everywhere else it opens the spotlight.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useStore, useUi } from '../store';
import { useNav } from '../nav';
import { useWorkspace } from '../workspace';
import { ACTIONS, type ActionCtx } from '../lib/commands';
import { FILTERS, searchAll, type Filter, type Hit } from '../lib/search';
import { createNote } from '../lib/actions';
import { pendingSession } from '../pages/Practise';
import { Icon } from './Icon';

const GROUP_LABEL: Record<Hit['group'], string> = { pages: 'Pages', files: 'Files', sets: 'Flashcard sets', actions: 'Actions' };
export const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);
export const MOD = isMac ? '⌘' : 'Ctrl ';

function useActionCtx(): ActionCtx {
  const { data, update } = useStore();
  const nav = useNav();
  const ws = useWorkspace();
  const { setUi } = useUi();
  return { data, update, nav, ws, setUi };
}

export function SearchBox({ variant, onDone, autoFocus }: { variant: 'launcher' | 'spotlight'; onDone?: () => void; autoFocus?: boolean }) {
  const ctx = useActionCtx();
  const { data, nav } = ctx;
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [sel, setSel] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const actions = useMemo(() => ACTIONS.filter((a) => !a.when || a.when(ctx)), [ctx]);
  const hits = useMemo(() => searchAll(data, actions, q, filter, variant === 'launcher' ? 8 : 14), [data, actions, q, filter, variant]);
  const canCreate = q.trim() && !q.trim().startsWith('>') && (filter === 'all' || filter === 'pages');
  const total = hits.length + (canCreate ? 1 : 0);
  const open = variant === 'spotlight' || !!q.trim() || filter !== 'all';

  useEffect(() => {
    if (variant !== 'launcher') return;
    const focus = () => input.current?.focus();
    window.addEventListener('mystudy:focus-search', focus);
    return () => window.removeEventListener('mystudy:focus-search', focus);
  }, [variant]);
  useEffect(() => {
    setSel(0);
  }, [q, filter]);
  useEffect(() => {
    list.current?.querySelector('.on')?.scrollIntoView({ block: 'nearest' });
  }, [sel]);

  const run = (h: Hit | undefined) => {
    if (!h) {
      if (canCreate) nav.openPage(createNote(ctx.update, { title: q.trim(), space: 'pages' }));
      else return;
    } else if (h.actionId) ACTIONS.find((a) => a.id === h.actionId)?.run(ctx);
    else if (h.itemId) nav.openItem(h.itemId, h.anchor);
    else if (h.deckId) {
      const quiz = h.deckId.startsWith('qz:');
      pendingSession.v = { kind: quiz ? 'quiz' : 'review', deckId: h.deckId };
      nav.go(quiz ? 'quizzes' : 'flashcards');
    }
    setQ('');
    onDone?.();
  };

  const cycle = (dir: number) => {
    const i = FILTERS.findIndex((f) => f.id === filter);
    setFilter(FILTERS[(i + dir + FILTERS.length) % FILTERS.length].id);
  };

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'Tab') {
      e.preventDefault();
      cycle(e.shiftKey ? -1 : 1);
    } else if ((e.metaKey || e.ctrlKey) && /^[1-5]$/.test(e.key)) {
      e.preventDefault();
      e.stopPropagation();
      setFilter(FILTERS[Number(e.key) - 1].id);
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      setSel((n) => Math.min(total - 1, n + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setSel((n) => Math.max(0, n - 1));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      run(hits[sel]);
    } else if (e.key === 'Escape') {
      if (q || filter !== 'all') {
        setQ('');
        setFilter('all');
      } else onDone?.();
    }
  };

  let lastGroup = '';
  const results = (
    <div className={`sr-list v-${variant}`} ref={list} role="listbox">
      {hits.map((h, n) => {
        // empty field: opened pages + files are one "Recent" group
        const g = !q.trim() && (h.group === 'pages' || h.group === 'files') ? 'recent' : h.group;
        const head = filter === 'all' && g !== lastGroup ? (g === 'recent' ? 'Recent' : GROUP_LABEL[h.group]) : '';
        lastGroup = g;
        const a = h.actionId ? ACTIONS.find((x) => x.id === h.actionId) : undefined;
        return (
          <div key={h.key}>
            {head && <p className="sr-group">{head}</p>}
            <button role="option" aria-selected={n === sel} className={n === sel ? 'on' : ''} onMouseMove={() => setSel(n)} onClick={() => run(h)}>
              <span className="sr-ico">
                <Icon name={h.icon} size={16} />
              </span>
              <span className="sr-text">
                <b>{h.title}</b>
                {h.sub && <span>{h.sub}</span>}
              </span>
              {a?.keys && <kbd>{a.keys.replace('⌘', MOD)}</kbd>}
              {n === sel && <span className="sr-enter">↵</span>}
            </button>
          </div>
        );
      })}
      {canCreate && (
        <button className={sel === hits.length ? 'on' : ''} onMouseMove={() => setSel(hits.length)} onClick={() => run(undefined)}>
          <span className="sr-ico">
            <Icon name="plus" size={16} />
          </span>
          <span className="sr-text">
            <b>Create page “{q.trim()}”</b>
          </span>
        </button>
      )}
      {!total && <p className="sr-empty">Nothing found{filter !== 'all' ? ` in ${FILTERS.find((f) => f.id === filter)!.label}` : ''}.</p>}
    </div>
  );

  const chips = (
    <div className="sr-filters" role="tablist" aria-label="Search in">
      {FILTERS.map((f, i) => (
        <button key={f.id} role="tab" aria-selected={filter === f.id} className={filter === f.id ? 'on' : ''} onMouseDown={(e) => e.preventDefault()} onClick={() => setFilter(f.id)}>
          {f.label}
          <kbd>
            {MOD}
            {i + 1}
          </kbd>
        </button>
      ))}
      <span className="sr-tip">Tab switches · “&gt;” for actions</span>
    </div>
  );

  if (variant === 'spotlight')
    return (
      <div className="spotlight-box">
        <label className="sp-field">
          <Icon name="search" size={19} stroke={2} />
          <input ref={input} autoFocus value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={onKey} placeholder="Search pages, files, sets and actions" aria-label="Search" />
          <kbd>esc</kbd>
        </label>
        {chips}
        {results}
      </div>
    );

  return (
    <div className="sc-search-wrap">
      <label className="sc-search">
        <Icon name="search" size={18} stroke={2} />
        <input
          ref={input}
          autoFocus={autoFocus}
          placeholder="Search, or name a new page"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={onKey}
          aria-label="Search"
        />
        <kbd className="sc-k">{MOD}K</kbd>
        <button onClick={() => nav.openPage(createNote(ctx.update, { title: q.trim() || undefined, space: 'pages' }))}>Create page</button>
      </label>
      {open && (
        <div className="sc-results">
          {chips}
          {results}
        </div>
      )}
    </div>
  );
}

/* ------------------------------------------------------------- spotlight */

const SpotCtx = createContext<{ open: () => void; toggle: () => void }>({ open: () => {}, toggle: () => {} });
export const useSpotlight = () => useContext(SpotCtx);

export function SpotlightProvider({ children }: { children: ReactNode }) {
  const [shown, setShown] = useState(false);
  const { data } = useStore();
  const nav = useNav();
  const launcherStart = data.settings.design === 'launcher' && nav.page === 'start';
  const open = useCallback(() => {
    if (launcherStart) window.dispatchEvent(new Event('mystudy:focus-search'));
    else setShown(true);
  }, [launcherStart]);
  const toggle = useCallback(() => (shown ? setShown(false) : open()), [shown, open]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        toggle();
      }
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [toggle]);
  useEffect(() => {
    setShown(false);
  }, [nav.page]);
  const value = useMemo(() => ({ open, toggle }), [open, toggle]);
  return (
    <SpotCtx.Provider value={value}>
      {children}
      {shown && (
        <div className="spotlight" onMouseDown={(e) => e.target === e.currentTarget && setShown(false)}>
          <SearchBox variant="spotlight" onDone={() => setShown(false)} />
        </div>
      )}
    </SpotCtx.Provider>
  );
}

/** the "Search ⌘K" button at the bottom of the sidebars */
export function SearchButton({ className = 'rail-btn', label = 'Search' }: { className?: string; label?: string }) {
  const { open } = useSpotlight();
  return (
    <button className={className} onClick={open} title={`Search (${MOD}K)`}>
      <Icon name="search" size={18} />
      <span>{label}</span>
      <kbd>{MOD}K</kbd>
    </button>
  );
}
