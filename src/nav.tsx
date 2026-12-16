/** which page is shown, and shortcuts that open things in the Library workspace */
import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';
import { useWorkspace, type TabKind, type Where } from './workspace';
import { useStore } from './store';

export type Page = 'start' | 'library' | 'flashcards' | 'quizzes' | 'workshop' | 'settings';

interface Nav {
  page: Page;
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
  const [page, setPage] = useState<Page>(() => (sessionStorage.getItem('mystudy/page') as Page) || 'start');
  const [libFilter, setLibFilter] = useState<'all' | 'note'>('all');
  const [workshop, setWorkshop] = useState<Nav['workshop']>({ deckId: '', panel: 'sets' });
  const { open } = useWorkspace();
  const { update } = useStore();

  const go = useCallback((p: Page) => {
    sessionStorage.setItem('mystudy/page', p);
    setPage(p);
    if (p === 'library') setLibFilter('all');
  }, []);

  const openTab = useCallback(
    (kind: TabKind, ref: string, opts: { anchor?: string; where?: Where; stay?: boolean } = {}) => {
      open({ kind, ref, anchor: opts.anchor }, opts.where ?? 'focus');
      if (kind === 'item' && ref) {
        const now = Date.now();
        update((d) => ({ ...d, items: d.items.map((i) => (i.id === ref ? { ...i, lastOpenedAt: now } : i)) }));
      }
      if (!opts.stay) {
        sessionStorage.setItem('mystudy/page', 'library');
        setPage('library');
      }
    },
    [open, update],
  );

  const openItem = useCallback((itemId: string, anchor?: string, where?: Where) => openTab('item', itemId, { anchor, where }), [openTab]);

  const openWorkshop = useCallback(
    (w: Partial<Nav['workshop']>) => {
      setWorkshop((cur) => ({ deckId: w.deckId ?? (w.panel && w.panel !== 'sets' ? '' : cur.deckId), panel: w.panel ?? 'sets' }));
      go('workshop');
    },
    [go],
  );

  const value = useMemo(
    () => ({
      page,
      go,
      libFilter,
      setLibFilter: (f: 'all' | 'note') => {
        setLibFilter(f);
        sessionStorage.setItem('mystudy/page', 'library');
        setPage('library');
      },
      openTab,
      openItem,
      workshop,
      openWorkshop,
    }),
    [page, go, libFilter, openTab, openItem, workshop, openWorkshop],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useNav() {
  const n = useContext(Ctx);
  if (!n) throw new Error('useNav outside NavProvider');
  return n;
}
