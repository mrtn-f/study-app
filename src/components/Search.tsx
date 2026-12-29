/*
 * Search UI: <SearchBox> (the field + filter chips + results) inside the ⌘K spotlight, in every design. Filters: Tab / ⇧Tab cycle, ⌥1–5 pick one,
 * (⌘1 … ⌘0 run favourite actions everywhere: the star on an action row adds it, lib/shortcuts.ts), "> " searches actions only.
 */
import { createContext, useCallback, useContext, useDeferredValue, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useStore, useUi } from '../store';
import { useNav } from '../nav';
import { allGroups, useWorkspace } from '../workspace';
import { perWindow, windowUi } from '../lib/windowUi';
import { ACTIONS, type ActionCtx } from '../lib/commands';
import { FILTERS, searchEverything, type Filter, type Hit } from '../lib/search';
import { readPdfs, usePdfTexts } from '../lib/pdfText';
import { findAt } from './FindBar';
import { jumpToComment } from './Comments';
import { editCardIn } from './Workshop';
import { createNote } from '../lib/actions';
import { pendingSession } from '../pages/Practise';
import { HiddenPicture } from './HiddenPicture';
import { Icon } from './Icon';
import { MAX_FAVORITES, favKeyLabel, parseFavorites } from '../lib/shortcuts';
import { toast } from './Toast';
import { ClaudeMark } from './AskClaude';
import { openLibraryAsk } from './LibraryAsk';

const GROUP_LABEL: Record<Hit['group'], string> = { pages: 'Notes', files: 'Files', sets: 'Flashcard sets', actions: 'Actions', inside: 'Inside your documents', cards: 'Cards' };
export const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);
export const MOD = isMac ? '⌘' : 'Ctrl ';

export function useActionCtx(): ActionCtx {
  const { data, update, demo, setDemo } = useStore();
  const nav = useNav();
  const ws = useWorkspace();
  const { setUi: setDevice } = useUi();
  // actions act on the Library window used last: they read and set what that window shows (lib/windowUi.ts)
  const { setWindowUi } = ws;
  const win = nav.page === 'library' ? allGroups(ws.ws).find((g) => g.id === ws.ws.focus) : undefined;
  const seen = useMemo(() => (win?.ui ? { ...data, settings: { ...data.settings, ui: windowUi(data.settings.ui, win.ui) } } : data), [data, win?.ui]);
  const setUi = useCallback((k: string, v: string) => (win && perWindow(k) ? setWindowUi(win.id, k, v) : setDevice(k, v)), [win?.id, setWindowUi, setDevice]);
  return { data: seen, update, nav, ws, setUi, demo, setDemo };
}

function SearchBox({ onDone }: { onDone: () => void }) {
  const ctx = useActionCtx();
  const { data, nav } = ctx;
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [sel, setSel] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const actions = useMemo(() => ACTIONS.filter((a) => !a.when || a.when(ctx)), [ctx]);
  // the text of PDFs is read in the background the first time (lib/pdfText.ts)
  const pdf = usePdfTexts(data.items);
  const slowQ = useDeferredValue(q);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const found = useMemo(() => searchEverything(data, actions, slowQ, filter, pdf.texts), [data, actions, slowQ, filter, pdf.version]);
  const hits = found.hits;
  const canCreate = q.trim() && !q.trim().startsWith('>') && (filter === 'all' || filter === 'pages');
  // a longer input reads like a question: the last row asks it across the library
  const canAsk = filter === 'all' && !q.trim().startsWith('>') && (q.trim().split(/\s+/).length > 2 || /\S{3}\s*\?$/.test(q));
  // a question is asked first, anything else becomes a page first
  const askFirst = canAsk && /\?\s*$/.test(q);
  const askAt = hits.length + (canCreate && !askFirst ? 1 : 0);
  const createAt = hits.length + (askFirst ? 1 : 0);
  const total = hits.length + (canCreate ? 1 : 0) + (canAsk ? 1 : 0);

  useEffect(() => {
    setSel(0);
  }, [q, filter]);
  useEffect(() => {
    list.current?.querySelector('.on')?.scrollIntoView({ block: 'nearest' });
  }, [sel]);

  const pictureOf = (h: Hit) => (h.inside?.cardId ? data.cards.find((c) => c.id === h.inside!.cardId)?.hide : undefined);

  const runAsk = () => {
    openLibraryAsk(q.trim());
    onDone?.();
  };
  const run = (h: Hit | undefined) => {
    if (!h) {
      if (canCreate) nav.openPage(createNote(ctx.update, { title: q.trim(), space: 'pages' }));
      else return;
    } else if (h.inside) openInside(h);
    else if (h.actionId) ACTIONS.find((a) => a.id === h.actionId)?.run(ctx);
    else if (h.itemId) nav.openItem(h.itemId, h.anchor);
    else if (h.deckId) {
      const quiz = h.deckId.startsWith('qz:');
      pendingSession.v = { kind: quiz ? 'quiz' : 'review', deckId: h.deckId };
      nav.go(quiz ? 'quizzes' : 'flashcards');
    }
    setQ('');
    onDone?.();
  };

  /** a place inside something: the document opens there with its words marked (⌘F goes on to the next one) */
  const openInside = ({ inside: i }: Hit) => {
    if (!i) return;
    if (i.cardId) {
      editCardIn.v = i.cardId;
      nav.openWorkshop({ panel: 'sets', deckId: i.deckId });
    } else if (i.itemId) {
      const paged = data.items.find((x) => x.id === i.itemId)?.kind === 'pdf';
      nav.openItem(i.itemId, i.comment ? undefined : paged ? `p${i.page ?? 1}` : i.anchor);
      if (i.comment) jumpToComment(i.itemId, i.comment);
      else findAt({ itemId: i.itemId, query: i.find ?? i.match, page: i.page, k: i.k, before: i.before, after: i.after });
    }
  };

  // favourite actions (⌘1 … ⌘0): the star on an action row
  const favs = parseFavorites(data.settings.ui['cmd.favorites']);
  const toggleFav = (id: string) => {
    const has = favs.includes(id);
    if (!has && favs.length >= MAX_FAVORITES) return toast(`You already have ${MAX_FAVORITES} favourites. Remove one in Settings → Shortcuts first.`);
    const next = has ? favs.filter((f) => f !== id) : [...favs, id];
    ctx.setUi('cmd.favorites', JSON.stringify(next));
    if (!has) toast(`Favourite added: ${favKeyLabel(next.length - 1)} runs “${ACTIONS.find((a) => a.id === id)?.title}”`);
  };

  const cycle = (dir: number) => {
    const i = FILTERS.findIndex((f) => f.id === filter);
    setFilter(FILTERS[(i + dir + FILTERS.length) % FILTERS.length].id);
  };

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'Tab') {
      e.preventDefault();
      cycle(e.shiftKey ? -1 : 1);
    } else if (e.altKey && !e.metaKey && !e.ctrlKey && /^Digit[1-5]$/.test(e.code)) {
      e.preventDefault();
      setFilter(FILTERS[Number(e.code.slice(5)) - 1].id);
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      setSel((n) => Math.min(total - 1, n + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setSel((n) => Math.max(0, n - 1));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (canAsk && sel === askAt) runAsk();
      else run(hits[sel]);
    } else if (e.key === 'Escape') {
      if (q || filter !== 'all') {
        setQ('');
        setFilter('all');
      } else onDone?.();
    }
  };

  let lastGroup = '';
  const createRow = canCreate && (
    <button className={sel === createAt ? 'on' : ''} onMouseMove={() => setSel(createAt)} onClick={() => run(undefined)}>
      <span className="sr-ico">
        <Icon name="plus" size={16} />
      </span>
      <span className="sr-text">
        <b>Create page “{q.trim()}”</b>
      </span>
    </button>
  );
  const askRow = canAsk && (
    <button className={sel === askAt ? 'on' : ''} onMouseMove={() => setSel(askAt)} onClick={runAsk}>
      <span className="sr-ico">
        <ClaudeMark size={16} />
      </span>
      <span className="sr-text">
        <b>Ask your library: “{q.trim()}”</b>
      </span>
      {sel === askAt && <span className="sr-enter">↵</span>}
    </button>
  );
  const results = (
    <div className="sr-list" ref={list} role="listbox">
      {hits.map((h, n) => {
        // empty field: opened pages + files are one "Recent" group
        const g = !q.trim() && (h.group === 'pages' || h.group === 'files') ? 'recent' : h.group;
        const head = filter === 'all' && g !== lastGroup ? (g === 'recent' ? 'Recent' : GROUP_LABEL[h.group]) : '';
        lastGroup = g;
        const a = h.actionId ? ACTIONS.find((x) => x.id === h.actionId) : undefined;
        const fav = a ? favs.indexOf(a.id) : -1;
        const keys = fav >= 0 ? favKeyLabel(fav) : a?.keys?.replace('⌘', MOD);
        return (
          <div key={h.key} className={`sr-item ${a ? 'has-star' : ''}`}>
            {head && (
              <p className="sr-group">
                {head}
                {h.group === 'inside' && <span>{found.places === 1 ? '1 place' : `${found.places} places`}</span>}
                {h.group === 'cards' && <span>{found.cards === 1 ? '1 card' : `${found.cards} cards`}</span>}
              </p>
            )}
            <button role="option" aria-selected={n === sel} className={n === sel ? 'on' : ''} onMouseMove={() => setSel(n)} onClick={() => run(h)}>
              {pictureOf(h) ? (
                <HiddenPicture hide={pictureOf(h)!} small />
              ) : (
                <span className="sr-ico">
                  <Icon name={h.icon} size={16} />
                </span>
              )}
              <span className="sr-text">
                <b>{h.title}</b>
                {h.sub && <span>{h.sub}</span>}
                {h.inside && (
                  <span className="sr-words">
                    {h.inside.before}
                    <mark>{h.inside.match}</mark>
                    {h.inside.after}
                  </span>
                )}
              </span>
              {h.inside && whereOf(h) && <span className="sr-where">{whereOf(h)}</span>}
              {keys && <kbd className={fav >= 0 ? 'fav' : ''}>{keys}</kbd>}
              {n === sel && <span className="sr-enter">↵</span>}
            </button>
            {a && (
              <button
                className={`sr-star ${fav >= 0 ? 'on' : ''}`}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => toggleFav(a.id)}
                aria-label={fav >= 0 ? `Remove “${a.title}” from favourites` : `Add “${a.title}” to favourites`}
                title={fav >= 0 ? `Favourite on ${favKeyLabel(fav)} — click to remove` : `Favourite: run it with ${MOD}1 … ${MOD}0`}
              >
                <StarIcon filled={fav >= 0} />
              </button>
            )}
          </div>
        );
      })}
      {askFirst ? askRow : createRow}
      {askFirst ? createRow : askRow}
      {!!q.trim() && pdf.waiting > 0 && filter !== 'actions' && <p className="sr-reading">Still reading {pdf.waiting === 1 ? 'one PDF' : `${pdf.waiting} PDFs`} for the first time…</p>}
      {!total && <p className="sr-empty">Nothing found{filter !== 'all' ? ` in ${FILTERS.find((f) => f.id === filter)!.label}` : ''}.</p>}
    </div>
  );

  const chips = (
    <div className="sr-filters" role="tablist" aria-label="Search in">
      {FILTERS.map((f, i) => (
        <button key={f.id} role="tab" aria-selected={filter === f.id} className={filter === f.id ? 'on' : ''} onMouseDown={(e) => e.preventDefault()} onClick={() => setFilter(f.id)}>
          {f.label}
          <kbd>
            {isMac ? '⌥' : 'Alt '}
            {i + 1}
          </kbd>
        </button>
      ))}
      <span className="sr-tip">Tab switches · “&gt;” for actions · ☆ = {MOD}1–0</span>
    </div>
  );

  return (
    <div className="spotlight-box">
      <label className="sp-field">
        <Icon name="search" size={19} stroke={2} />
        <input ref={input} autoFocus value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={onKey} placeholder="Search titles, text, PDFs, cards and actions" aria-label="Search" />
        <kbd>esc</kbd>
      </label>
      {chips}
      {results}
    </div>
  );
}

/** where in the document: the page, the section, or that it is a comment */
function whereOf(h: Hit) {
  const i = h.inside!;
  if (i.cardId) return '';
  const at = i.page ? `Page ${i.page}` : (i.head ?? '');
  return i.comment ? ['Comment', at].filter(Boolean).join(' · ') : at;
}

/* ------------------------------------------------------------- spotlight */

const SpotCtx = createContext<{ open: () => void; toggle: () => void }>({ open: () => {}, toggle: () => {} });
export const useSpotlight = () => useContext(SpotCtx);

export function SpotlightProvider({ children }: { children: ReactNode }) {
  const [shown, setShown] = useState(false);
  const nav = useNav();
  const open = useCallback(() => setShown(true), []);
  // PDFs are read a while after the start, so the first search finds their text at once
  const { data } = useStore();
  const items = useRef(data.items);
  items.current = data.items;
  useEffect(() => {
    const t = window.setTimeout(() => void readPdfs(items.current), 15_000);
    return () => window.clearTimeout(t);
  }, []);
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
          <SearchBox onDone={() => setShown(false)} />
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

function StarIcon({ filled }: { filled: boolean }) {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" aria-hidden="true">
      <path
        d="M12 3.2l2.6 5.5 6 .8-4.4 4.1 1.1 5.9L12 16.6l-5.3 2.9 1.1-5.9L3.4 9.5l6-.8z"
        fill={filled ? 'currentColor' : 'none'}
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinejoin="round"
      />
    </svg>
  );
}
