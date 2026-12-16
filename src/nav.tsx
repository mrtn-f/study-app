/** which page is shown, and shortcuts that open things in the Library workspace */
import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { useWorkspace, type TabKind, type Where } from './workspace';
import { useStore } from './store';

export type Page = 'start' | 'library' | 'flashcards' | 'quizzes' | 'workshop' | 'settings' | 'bin';

interface Nav {
  page: Page;
  /** the last page that wasn't Start (the launcher's wordmark switches between the two) */
  lastOther: Page;
  go: (p: Page) => void;
  /** Library filter: all files or only pages (notes) */
  libFilter: 'all' | 'note';
  setLibFilter: (f: 'all' | 'note') => void;
  /** open in the workspace and switch to the Library */
  openTab: (kind: TabKind, ref: string, opts?: { anchor?: string; where?: Where; stay?: boolean }) => void;
  openItem: (itemId: string, anchor?: string, where?: Where) => void;
  /** Workshop: which set is being edited ('' = overview) and which panel */
  workshop: { deckId: string; panel: 'sets' | 'import' | 'tailor' | 'guide' | 'new' };
  openWorkshop: (w: Partial<Nav['workshop']>) => void;
}

const Ctx = createContext<Nav | null>(null);

export function NavProvider({ children }: { children: ReactNode }) {
  const { update, data } = useStore();
  // the launcher design always opens on its search screen; the others come back to the page you were on
  const [page, setPage] = useState<Page>(() => (data.settings.design === 'launcher' ? 'start' : (sessionStorage.getItem('mystudy/page') as Page) || 'start'));
  const [libFilter, setLibFilter] = useState<'all' | 'note'>('all');
  const [workshop, setWorkshop] = useState<Nav['workshop']>({ deckId: '', panel: 'sets' });
  const { open } = useWorkspace();
  const [lastOther, setLastOther] = useState<Page>(() => {
    const p = sessionStorage.getItem('mystudy/page') as Page | null;
    return p && p !== 'start' ? p : 'library';
  });
  const pageRef = useRef(page);
  pageRef.current = page;
  const designRef = useRef(data.settings.design);
  designRef.current = data.settings.design;

  /** switch page. Design B morphs its start-page sidebar into the app's sidebar (View Transitions, where supported) */
  const show = useCallback((p: Page, also?: () => void) => {
    sessionStorage.setItem('mystudy/page', p);
    const apply = () => {
      also?.();
      setPage(p);
      if (p !== 'start') setLastOther(p);
    };
    const doc = document as Document & { startViewTransition?: (cb: () => void) => unknown };
    const morph =
      designRef.current === 'glass' &&
      pageRef.current !== p &&
      (pageRef.current === 'start') !== (p === 'start') &&
      typeof doc.startViewTransition === 'function' &&
      !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (morph) doc.startViewTransition!(() => flushSync(apply));
    else apply();
  }, []);

  const go = useCallback((p: Page) => show(p, () => p === 'library' && setLibFilter('all')), [show]);

  const openTab = useCallback(
    (kind: TabKind, ref: string, opts: { anchor?: string; where?: Where; stay?: boolean } = {}) => {
      const doOpen = () => open({ kind, ref, anchor: opts.anchor }, opts.where ?? 'focus');
      if (kind === 'item' && ref) {
        const now = Date.now();
        update((d) => ({ ...d, items: d.items.map((i) => (i.id === ref ? { ...i, lastOpenedAt: now } : i)) }));
      }
      if (opts.stay) doOpen();
      else show('library', doOpen);
    },
    [open, update, show],
  );

  const openItem = useCallback((itemId: string, anchor?: string, where?: Where) => openTab('item', itemId, { anchor, where }), [openTab]);

  const openWorkshop = useCallback(
    (w: Partial<Nav['workshop']>) => {
      show('workshop', () => setWorkshop((cur) => ({ deckId: w.deckId ?? (w.panel && w.panel !== 'sets' ? '' : cur.deckId), panel: w.panel ?? 'sets' })));
    },
    [show],
  );

  const value = useMemo(
    () => ({
      page,
      lastOther,
      go,
      libFilter,
      setLibFilter: (f: 'all' | 'note') => show('library', () => setLibFilter(f)),
      openTab,
      openItem,
      workshop,
      openWorkshop,
    }),
    [page, lastOther, go, show, libFilter, openTab, openItem, workshop, openWorkshop],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useNav() {
  const n = useContext(Ctx);
  if (!n) throw new Error('useNav outside NavProvider');
  return n;
}
