/** which page is shown, and shortcuts that open things in the Library workspace */
import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from 'react';
import { useWorkspace, type TabKind, type Where } from './workspace';
import { useStore } from './store';

export type Page = 'start' | 'projects' | 'library' | 'pages' | 'flashcards' | 'quizzes' | 'workshop' | 'settings' | 'bin' | 'exam' | 'lecture' | 'project';
/** the pages that show one exam, lecture or project (`studyId`); 'start' only as the way back */
export type StudyPage = 'exam' | 'lecture' | 'project' | 'projects' | 'start';

interface Nav {
  page: Page;
  go: (p: Page) => void;
  /** the page shown before this one (the iOS edge swipe); false when there is none */
  back: () => boolean;
  /** Pages: the open page ('' = the Pages screen) */
  pageId: string;
  openPage: (id: string, anchor?: string) => void;
  pageAnchor?: { anchor: string; nonce: number };
  /** the exam ('' = the list), the document whose lecture is shown, or the project, on the pages 'exam', 'lecture' and 'project' */
  studyId: string;
  openStudy: (page: StudyPage, id: string) => void;
  /** up to the page this one belongs to: as if this one had never been opened, so "back" there doesn't return here */
  upTo: (page: StudyPage, id: string) => void;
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
const storedStudy = () => sessionStorage.getItem('mystudy/studyId') ?? '';

/** the section a page belongs to (making and editing sets is part of Flashcards, the exam plan of Home, a project of the Projects, a lecture of the Library) */
export const sectionOf = (p: Page): Page => (p === 'workshop' ? 'flashcards' : p === 'exam' ? 'start' : p === 'project' ? 'projects' : p === 'lecture' ? 'library' : p);

export function NavProvider({ children }: { children: ReactNode }) {
  const { update, data } = useStore();
  const [page, setPage] = useState<Page>(() => storedPage() ?? 'start');
  const [pageId, setPageId] = useState(() => sessionStorage.getItem('mystudy/pageId') ?? '');
  const [studyId, setStudyId] = useState(storedStudy);
  const [pageAnchor, setPageAnchor] = useState<{ anchor: string; nonce: number } | undefined>();
  const dataRef = useRef(data);
  dataRef.current = data;
  const [workshop, setWorkshop] = useState<Nav['workshop']>({ deckId: '', panel: 'sets' });
  const { open } = useWorkspace();
  const pageRef = useRef(page);
  pageRef.current = page;

  /** where we came from, newest last (for `back`) */
  const trail = useRef<{ page: Page; pageId: string; studyId: string; workshop: Nav['workshop'] }[]>([]);
  const here = useRef({ pageId, studyId, workshop });
  here.current = { pageId, studyId, workshop };

  /** switch page */
  const show = useCallback((p: Page, also?: () => void) => {
    sessionStorage.setItem('mystudy/page', p);
    const from = { page: pageRef.current, ...here.current };
    const apply = () => {
      also?.();
      setPage(p);
    };
    const last = trail.current[trail.current.length - 1];
    if (!last || last.page !== from.page || last.pageId !== from.pageId || last.studyId !== from.studyId || last.workshop !== from.workshop) trail.current = [...trail.current.slice(-30), from];
    apply();
  }, []);

  const back = useCallback(() => {
    const now = { page: pageRef.current, ...here.current };
    let to = trail.current.pop();
    // entries that lead to where we already are (the same page tapped again) are skipped
    while (to && to.page === now.page && (to.page !== 'pages' || to.pageId === now.pageId) && ((to.page !== 'exam' && to.page !== 'lecture' && to.page !== 'project') || to.studyId === now.studyId) && (to.page !== 'workshop' || to.workshop === now.workshop)) to = trail.current.pop();
    if (!to) return false;
    sessionStorage.setItem('mystudy/page', to.page);
    sessionStorage.setItem('mystudy/pageId', to.pageId);
    sessionStorage.setItem('mystudy/studyId', to.studyId);
    setPageId(to.pageId);
    setStudyId(to.studyId);
    setPageAnchor(undefined);
    setWorkshop(to.workshop);
    setPage(to.page);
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

  const openStudy = useCallback((p: StudyPage, id: string) => show(p, () => (setStudyId(id), sessionStorage.setItem('mystudy/studyId', id))), [show]);

  const upTo = useCallback(
    (p: StudyPage, id: string) => {
      const at = trail.current.map((x) => x.page === p && x.studyId === id).lastIndexOf(true);
      const keep = at < 0 ? trail.current.slice() : trail.current.slice(0, at);
      openStudy(p, id);
      trail.current = keep;
    },
    [openStudy],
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
      go,
      back,
      pageId,
      openPage,
      pageAnchor,
      studyId,
      openStudy,
      upTo,
      openTab,
      openItem,
      workshop,
      openWorkshop,
    }),
    [page, go, back, pageId, openPage, pageAnchor, studyId, openStudy, upTo, openTab, openItem, workshop, openWorkshop],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useNav() {
  const n = useContext(Ctx);
  if (!n) throw new Error('useNav outside NavProvider');
  return n;
}
