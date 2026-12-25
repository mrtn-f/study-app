/** which page is shown, and shortcuts that open things in the Library workspace */
import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { useWorkspace, type TabKind, type Where } from './workspace';
import { useStore } from './store';

export type Page = 'start' | 'library' | 'pages' | 'flashcards' | 'quizzes' | 'workshop' | 'settings' | 'bin';

interface Nav {
  page: Page;
  /** the last page that wasn't Start (the launcher's wordmark switches between the two) */
  lastOther: Page;
  go: (p: Page) => void;
  /** the page shown before this one (the iOS edge swipe); false when there is none */
  back: () => boolean;
  /** Pages: the open page ('' = the Pages screen) */
  pageId: string;
  openPage: (id: string, anchor?: string) => void;
  pageAnchor?: { anchor: string; nonce: number };
  /** open in the workspace and switch to the Library (a page of the Pages section opens there instead) */
  openTab: (kind: TabKind, ref: string, opts?: { anchor?: string; where?: Where; stay?: boolean }) => void;
  openItem: (itemId: string, anchor?: string, where?: Where) => void;
  /** making and editing card sets, part of Flashcards (components/Workshop.tsx): the set being edited, or a panel */
  workshop: { deckId: string; panel: 'sets' | 'import' | 'tailor' | 'guide' | 'new' };
  /** panel 'sets' without a set = the Flashcards page */
  openWorkshop: (w: Partial<Nav['workshop']>) => void;
}

const Ctx = createContext<Nav | null>(null);

/** the page of this window before a reload; which set was being edited isn't kept, so that leads to Flashcards */
const storedPage = () => {
  const p = sessionStorage.getItem('mystudy/page') as Page | null;
  return p === 'workshop' ? 'flashcards' : p;
};

/** the section a page belongs to (making and editing sets is part of Flashcards) */
export const sectionOf = (p: Page): Page => (p === 'workshop' ? 'flashcards' : p);

export function NavProvider({ children }: { children: ReactNode }) {
  const { update, data } = useStore();
  // the launcher design always opens on its search screen; the others come back to the page you were on
  const [page, setPage] = useState<Page>(() => (data.settings.design === 'launcher' ? 'start' : storedPage() ?? 'start'));
  const [pageId, setPageId] = useState(() => sessionStorage.getItem('mystudy/pageId') ?? '');
  const [pageAnchor, setPageAnchor] = useState<{ anchor: string; nonce: number } | undefined>();
  const dataRef = useRef(data);
  dataRef.current = data;
  const [workshop, setWorkshop] = useState<Nav['workshop']>({ deckId: '', panel: 'sets' });
  const { open } = useWorkspace();
  const [lastOther, setLastOther] = useState<Page>(() => {
    const p = storedPage();
    return p && p !== 'start' ? p : 'library';
  });
  const pageRef = useRef(page);
  pageRef.current = page;
  const sidebarRef = useRef(false);
  sidebarRef.current = data.settings.design === 'dusk' && data.settings.startStyle === 'sidebar';

  /** where we came from, newest last (for `back`) */
  const trail = useRef<{ page: Page; pageId: string; workshop: Nav['workshop'] }[]>([]);
  const here = useRef({ pageId, workshop });
  here.current = { pageId, workshop };

  /** switch page. Design A with the sidebar start page (B) morphs its start-page sidebar into the app's sidebar (View Transitions, where supported) */
  const show = useCallback((p: Page, also?: () => void) => {
    sessionStorage.setItem('mystudy/page', p);
    const from = { page: pageRef.current, ...here.current };
    const apply = () => {
      also?.();
      setPage(p);
      if (p !== 'start') setLastOther(p);
    };
    const doc = document as Document & { startViewTransition?: (cb: () => void) => unknown };
    const morph =
      sidebarRef.current &&
      pageRef.current !== p &&
      (pageRef.current === 'start') !== (p === 'start') &&
      typeof doc.startViewTransition === 'function' &&
      !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const last = trail.current[trail.current.length - 1];
    if (!last || last.page !== from.page || last.pageId !== from.pageId || last.workshop !== from.workshop) trail.current = [...trail.current.slice(-30), from];
    if (morph) doc.startViewTransition!(() => flushSync(apply));
    else apply();
  }, []);

  const back = useCallback(() => {
    const now = { page: pageRef.current, ...here.current };
    let to = trail.current.pop();
    // entries that lead to where we already are (the same page tapped again) are skipped
    while (to && to.page === now.page && (to.page !== 'pages' || to.pageId === now.pageId) && (to.page !== 'workshop' || to.workshop === now.workshop)) to = trail.current.pop();
    if (!to) return false;
    sessionStorage.setItem('mystudy/page', to.page);
    sessionStorage.setItem('mystudy/pageId', to.pageId);
    setPageId(to.pageId);
    setPageAnchor(undefined);
    setWorkshop(to.workshop);
    setPage(to.page);
    if (to.page !== 'start') setLastOther(to.page);
    return true;
  }, []);

  const openPage = useCallback(
    (id: string, anchor?: string) => {
      sessionStorage.setItem('mystudy/pageId', id);
      if (id) {
        const now = Date.now();
        update((d) => ({ ...d, items: d.items.map((i) => (i.id === id ? { ...i, lastOpenedAt: now } : i)) }));
      }
      show('pages', () => {
        setPageId(id);
        setPageAnchor(anchor ? { anchor, nonce: Date.now() } : undefined);
      });
    },
    [show, update],
  );

  const go = useCallback((p: Page) => show(p, () => p === 'pages' && (setPageId(''), sessionStorage.setItem('mystudy/pageId', ''))), [show]);

  const openTab = useCallback(
    (kind: TabKind, ref: string, opts: { anchor?: string; where?: Where; stay?: boolean } = {}) => {
      if (kind === 'item' && dataRef.current.items.find((i) => i.id === ref)?.space === 'pages') return openPage(ref, opts.anchor);
      const doOpen = () => open({ kind, ref, anchor: opts.anchor }, opts.where ?? 'focus');
      if (kind === 'item' && ref) {
        const now = Date.now();
        update((d) => ({ ...d, items: d.items.map((i) => (i.id === ref ? { ...i, lastOpenedAt: now } : i)) }));
      }
      if (opts.stay) doOpen();
      else show('library', doOpen);
    },
    [open, update, show, openPage],
  );

  const openItem = useCallback((itemId: string, anchor?: string, where?: Where) => openTab('item', itemId, { anchor, where }), [openTab]);

  const openWorkshop = useCallback(
    (w: Partial<Nav['workshop']>) => {
      const panel = w.panel ?? 'sets';
      if (panel === 'sets' && !w.deckId) return show('flashcards');
      show('workshop', () => setWorkshop({ deckId: panel === 'sets' ? w.deckId! : '', panel }));
    },
    [show],
  );

  const value = useMemo(
    () => ({
      page,
      lastOther,
      go,
      back,
      pageId,
      openPage,
      pageAnchor,
      openTab,
      openItem,
      workshop,
      openWorkshop,
    }),
    [page, lastOther, go, back, pageId, openPage, pageAnchor, openTab, openItem, workshop, openWorkshop],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useNav() {
  const n = useContext(Ctx);
  if (!n) throw new Error('useNav outside NavProvider');
  return n;
}
