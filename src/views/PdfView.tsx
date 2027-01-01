/*
 * PDF reader (pdf.js) with LiquidText-style annotation. Parts: components/pdf/PdfPage.tsx (one page or slice),
 * Workspace.tsx + Card.tsx (the canvas beside it), LinkLayer.tsx (the lines between), Menus.tsx; pure logic in
 * lib/pdfWorkspace.ts, screen geometry in lib/pdfDom.ts.
 *
 * Reading: continuous pages fitted to the window width, selectable text, pinch (two fingers, ⌃ wheel / trackpad) zooms.
 * The reading position (item.page) is saved for "Continue".
 * Tools: highlighter (over text it marks the words, item.marks; elsewhere it draws), pen, eraser, scissors (cut an area
 * out as a picture), link (from anywhere to anywhere), squeeze (fold a part of the PDF away). The Apple Pencil always
 * draws in select mode; fingers scroll once a Pencil was used (components/InkSurface.tsx).
 * Everything is stored in page coordinates 0..1, so it stays in place at any zoom.
 *
 * Workspace = item.excerpts / wsGroups / wsLinks / wsInk of the PDF that was opened ("home"). Other PDFs can be read on
 * the same workspace (item.wsDocs, tabs above the page): `cur` is the one on screen, its own marks, ink and comments
 * stay with it; excerpts and link ends from it carry `doc`.
 */
import { DocScroll } from '../components/DocScroll';
import { placeOfDest } from '../lib/pdfLinks';
import { LeftOff } from '../components/LeftOff';
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as RPointerEvent } from 'react';
import { createPortal, flushSync } from 'react-dom';
import { pdfjs } from '../lib/pdfjs';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import 'pdfjs-dist/web/pdf_viewer.css';
import type { Excerpt, InkStroke, Item, LinkEnd, NoteComment, PageRect, PdfMark, WsLink } from '../types';
import { useStore, useUi } from '../store';
import { ensureFile, fileUrl, uploadFile } from '../lib/api';
import { openHideParts } from '../components/HideParts';
import { onPage, textUnder } from '../lib/hideParts';
import { clipTooBig, tooBigText } from '../lib/video';
import { uid } from '../lib/ids';
import { Icon } from '../components/Icon';
import { pencilWasSeen, usePencilSeen, type InkOptions, type InkTool } from '../components/InkSurface';
import { usePinchZoom, zoomAtCentre } from '../lib/pinch';
import { onPencil } from '../lib/pencil';
import { ViewBar } from '../components/ToolBox';
import { useDocButtons, useReviewItem } from '../components/DocButtons';
import { openCardFromSelection } from '../components/CardFromText';
import { COMMENT_KEY, CommentGlyph, CommentSidebar, CommentsToggle, HistoryToggle, isCommentKey, newPdfComment, PageComments, rememberCommentPick } from '../components/Comments';
import { AskButton, AskRow, ClaudeMark, askAboutSelection } from '../components/AskClaude';
import { addComment, patchComment, shown, SHOW_KEY, RESOLVED_KEY, tidyQuote } from '../lib/comments';
import { findMatches, registerFindProvider, type ProviderMatch } from '../lib/find';
import {
  addLink,
  clipText,
  copyCards,
  pasteCards,
  annotatedRanges,
  asUrl,
  boardOf,
  boardPatch,
  CARD_COLORS,
  CARD_W,
  cardColorOf,
  cardTitle,
  cleanFolds,
  endLabel,
  foldLabel,
  foldsAround,
  cutShape, inRects,
  lineRects,
  LINK_COLORS,
  MARK_COLORS,
  removeCards,
  rowsOf,
  workspaceMarkdown,
  type Board,
  type Clip,
  type Fold,
} from '../lib/pdfWorkspace';
import { cutOut, inPage, pageRuns, placeAt, searchRanges, spotBox, spotY, TextPicker, type TextPos } from '../lib/pdfDom';
import { AUTO_EXCERPT, CUT_MODE, DOCK_AT, DOCK_OFF, PDF_EVENT, PINCH_FOLD, THREADS, TOUR, WS_SIZE, type PdfCommand, type PdfTool } from '../lib/pdfBus';
import { fetchBlob, partsOfHtml, readClipboard, writeClipboard } from '../lib/clipboard';
import { openPdfExport } from '../components/PdfExport';
import { startRecording, tidyPicture, type Recording } from '../lib/recorder';
import { PdfPage, type PageOver } from '../components/pdf/PdfPage';
import { toggleDarkPages } from '../lib/pdfDark';
import { Workspace, type WsApi } from '../components/pdf/Workspace';
import { LinkLayer, type LineApi } from '../components/pdf/LinkLayer';
import { Help } from '../components/pdf/Help';
import { Tour } from '../components/pdf/Tour';
import { Dock } from '../components/pdf/Dock';
import { AddMenu, FoldMenu, ItemPicker, WebPop, type AddWhat } from '../components/pdf/Menus';
import { calm, fly, implode, sweep, vanish } from '../lib/motion';
import { pickFiles } from '../lib/pickFiles';
import { createNote, importLibraryFiles } from '../lib/actions';
import { toast } from '../components/Toast';
import { useNav } from '../nav';

const PEN_COLORS = ['#1f2340', '#d6453d', '#2f6fdb', '#2b9a66'];
const KEYS = ['ink', 'marks', 'excerpts', 'wsGroups', 'wsLinks', 'wsInk', 'wsDocs'] as const;
type Snapshot = { id: string; was: Pick<Item, (typeof KEYS)[number]> }[];
const snap = (i: Item) => ({ id: i.id, was: Object.fromEntries(KEYS.map((k) => [k, i[k]])) as Snapshot[number]['was'] });

interface Picked {
  text: string;
  page: number;
  rects: PageRect[];
  at: DOMRect;
  /** cut out with the scissors: a picture, not words */
  area?: boolean;
}

/** the PDF view used last: keys and ⌘K actions go there when several are open side by side */
let front: object | null = null;
/** what was copied last: cards (as new cards again), or words of a PDF (as an excerpt with its passage). It counts as
 *  long as the system's clipboard still holds the same words */
let copied: { text: string; clip?: Clip; pick?: Picked & { doc: string } } | null = null;
const sameWords = (a: string, b: string) => a.replace(/\s+/g, '') === b.replace(/\s+/g, '');

/** the shared pdf.js worker can't open a PDF while it is still closing one */
let closing: Promise<unknown> = Promise.resolve();

/** the tool in your hand: the mouse pointer over the pages and the workspace */
const svgCursor = (w: number, body: string, x: number, y: number, alt: string) => `url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${w}" fill="none" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`)}") ${x} ${y}, ${alt}`;
const toolCursor = (tool: PdfTool, color: string) =>
  tool === 'marker'
    ? svgCursor(30, `<rect x="11" y="5" width="8" height="20" rx="3" fill="${color}" stroke="#fff" stroke-width="3.5"/><rect x="11" y="5" width="8" height="20" rx="3" fill="${color}" stroke="#2a2536" stroke-width="1.3"/>`, 15, 15, 'text')
    : tool === 'pen'
      ? svgCursor(30, `<path d="M4 26l2-7L21 4l5 5L11 24z" fill="#fff" stroke="#2a2536" stroke-width="1.4"/><path d="M4 26l2-7 5 5z" fill="${color}" stroke="#2a2536" stroke-width="1.4"/>`, 4, 26, 'crosshair')
      : tool === 'eraser'
        ? svgCursor(24, '<circle cx="12" cy="12" r="8" fill="#ffffffa0" stroke="#fff" stroke-width="3.5"/><circle cx="12" cy="12" r="8" stroke="#2a2536" stroke-width="1.4"/>', 12, 12, 'cell')
        : undefined;

const NONE: never[] = [];
const byPage = <T,>(list: T[], pageOf: (x: T) => number | undefined) => {
  const m = new Map<number, T[]>();
  for (const x of list) {
    const p = pageOf(x);
    if (p) m.set(p, [...(m.get(p) ?? []), x]);
  }
  return m;
};

export function PdfView({ item: home, anchor, nonce, active }: { item: Item; anchor?: string; nonce?: number; active: boolean }) {
  const { data, update } = useStore();
  const { ui, setUi } = useUi();
  const docButtons = useDocButtons();
  const review = useReviewItem();
  const nav = useNav();
  const [curId, setCurId] = useState(home.id);
  const docs = useMemo(() => [home, ...(home.wsDocs ?? []).map((id) => data.items.find((i) => i.id === id && i.kind === 'pdf')).filter((i): i is Item => !!i)], [home, data.items]);
  /** the PDF on screen */
  const cur = docs.find((d) => d.id === curId) ?? home;
  const docRef = cur.id === home.id ? undefined : cur.id;
  const [doc, setDoc] = useState<PDFDocumentProxy | null>(null);
  const [error, setError] = useState('');
  const [sizes, setSizes] = useState<{ w: number; h: number }[]>([]);
  const [width, setWidth] = useState(800);
  const [zoom, setZoom] = useState(1);
  const [tool, setTool] = useState<PdfTool>('select');
  const [penColor, setPenColor] = useState(PEN_COLORS[0]);
  const [markerColor, setMarkerColor] = useState(MARK_COLORS[0]);
  const [page, setPage] = useState(cur.page ?? 1);
  const [wsOpen, setWsOpen] = useState(() => (home.excerpts?.length ?? 0) > 0 || !!home.wsInk?.length);
  const [flash, setFlash] = useState<{ page: number; rects: PageRect[]; n: number; color: string } | null>(null);
  const [focusCard, setFocusCard] = useState<{ id: string; n: number } | null>(null);
  const [sel, setSel] = useState<Picked | null>(null);
  const [markMenu, setMarkMenu] = useState<{ id: string; at: DOMRect } | null>(null);
  const [cards, setCards] = useState<string[]>([]);
  const [linkSel, setLinkSel] = useState<string | null>(null);
  const [folds, setFolds] = useState<Fold[]>([]);
  const [sq, setSq] = useState<Fold | null>(null);
  const [overs, setOvers] = useState<Record<number, PageOver>>({});
  /** the first end of a link, when it was tapped rather than dragged */
  const [pending, setPending] = useState<{ end: LinkEnd; back: PdfTool } | null>(null);
  const [menu, setMenu] = useState<{ kind: 'add' | 'item' | 'pdf' | 'web' | 'fold'; at: DOMRect; pos?: { x: number; y: number } } | null>(null);
  const closeMenu = useCallback(() => setMenu(null), []);
  const [rec, setRec] = useState<number | null>(null);
  const recorder = useRef<Recording | null>(null);
  const pencil = usePencilSeen();

  const viewEl = useRef<HTMLDivElement>(null);
  const bodyEl = useRef<HTMLDivElement>(null);
  const scroller = useRef<HTMLDivElement | null>(null);
  const [scrollEl, setScrollEl] = useState<HTMLDivElement | null>(null);
  const scrollPane = useCallback((el: HTMLDivElement | null) => {
    scroller.current = el;
    setScrollEl(el);
  }, []);
  const pagesEl = useRef<HTMLDivElement>(null);
  const wsApi = useRef<WsApi | null>(null);
  const lines = useRef<LineApi | null>(null);
  const undoStack = useRef<Snapshot[]>([]);
  const redoStack = useRef<Snapshot[]>([]);
  const me = useRef({});
  /** latest values for listeners */
  const S = useRef({ data, home, cur, docRef, tool, pending, folds, sizes, sel, zoom, markerColor, penColor, wsOpen, ui });
  S.current = { data, home, cur, docRef, tool, pending, folds, sizes, sel, zoom, markerColor, penColor, wsOpen, ui };
  useEffect(() => {
    if (active) front = me.current;
  }, [active]);
  const isFront = () => active && (front === me.current || !front);

  /* ---------------------------------------------------------------- the document */
  /** a place to go to once the other PDF is there */
  const goal = useRef<{ page: number; y: number; rects?: PageRect[]; color?: string } | null>(null);
  useEffect(() => {
    if (!cur.fileId) return;
    let cancelled = false;
    let task: ReturnType<typeof pdfjs.getDocument> | null = null;
    setDoc(null);
    setSizes([]);
    setError('');
    setFolds([]);
    setSel(null);
    setMarkMenu(null);
    const fileId = cur.fileId;
    const id = cur.id;
    void Promise.all([ensureFile(fileId), closing]).then(([here]) => {
      if (cancelled) return;
      if (!here) return setError('the file is only in the cloud and couldn’t be downloaded (no connection?). It opens as soon as the connection is back.');
      task = pdfjs.getDocument({ url: fileUrl(fileId) });
      task.promise
        .then(async (d) => {
          if (cancelled) return;
          const s: { w: number; h: number }[] = [];
          // page sizes up front, so the scroll height is right before pages render
          for (let i = 1; i <= d.numPages; i++) {
            const p = await d.getPage(i);
            const v = p.getViewport({ scale: 1 });
            s.push({ w: v.width, h: v.height });
          }
          if (cancelled) return;
          setSizes(s);
          setDoc(d);
          update((x) => (x.items.some((i) => i.id === id && i.pages !== d.numPages) ? { ...x, items: x.items.map((i) => (i.id === id ? { ...i, pages: d.numPages } : i)) } : x));
        })
        .catch((e: Error) => !cancelled && setError(e.message));
    });
    return () => {
      cancelled = true;
      if (task) closing = Promise.allSettled([closing, task.destroy()]);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cur.fileId]);

  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    // debounced: the hover navigator pushes this view aside frame by frame; re-render the pages once it settles
    // the comment column's room on the right (--cm-room, components/Comments.tsx) is not page width
    const avail = () => el.clientWidth - (parseFloat(el.style.getPropertyValue('--cm-room')) || 0);
    let t = 0;
    const later = () => {
      window.clearTimeout(t);
      // a tab in the background (display: none) measures 0: keep the pages as they are, so its scroll position stays
      t = window.setTimeout(resize, 140);
    };
    // pages of another width are also shorter or taller: what is being read stays where it is on screen (the first
    // comment makes room for its column, and on page 20 the page used to move away from under it)
    const resize = () => {
      if (el.clientWidth <= 0) return;
      const eye = el.getBoundingClientRect().top + el.clientHeight / 3;
      const g = placeAt(el, eye);
      flushSync(() => setWidth(avail()));
      const n = Math.floor(g);
      const now = spotY(el, n + 1, g - n);
      if (now !== null && Math.abs(now - eye) > 1) el.scrollTop += now - eye;
    };
    const ro = new ResizeObserver(later);
    ro.observe(el);
    const mo = new MutationObserver(later);
    mo.observe(el, { attributes: true, attributeFilter: ['style'] });
    setWidth(avail());
    return () => {
      ro.disconnect();
      mo.disconnect();
      window.clearTimeout(t);
    };
  }, []);

  const baseW = sizes[0]?.w ?? 600;
  const scale = (Math.max(240, Math.min(width - 48, 1100)) / baseW) * zoom;
  const rows = useMemo(() => rowsOf(sizes.length, folds, sq), [sizes.length, folds, sq]);

  /* ---------------------------------------------------------------- going places */
  /** scroll to a place; a fold it is hidden in opens. `y` undefined = the top of the page */
  const scrollToSpot = useCallback((n: number, y?: number, smooth = true) => {
    const el = scroller.current;
    if (!el || !S.current.sizes.length) return;
    const g = n - 1 + (y ?? 0) + 0.0005;
    if (S.current.folds.some(([a, b]) => g > a && g < b)) flushSync(() => setFolds((f) => f.filter(([a, b]) => !(g > a && g < b))));
    const at = spotY(el, n, y ?? 0);
    if (at === null) return;
    const top = at - el.getBoundingClientRect().top + el.scrollTop - (y === undefined ? 16 : el.clientHeight / 3);
    el.scrollTo({ top, behavior: smooth ? 'smooth' : 'auto' });
  }, []);
  const scrollToPage = useCallback((n: number, smooth = true) => scrollToSpot(n, undefined, smooth), [scrollToSpot]);
  const onDest = useCallback(
    (dest: string | unknown[]) => {
      if (doc) void placeOfDest(doc, dest).then((p) => (p ? scrollToSpot(p.page, p.y) : toast('This link leads nowhere in the PDF')), () => toast('This link leads nowhere in the PDF'));
    },
    [doc, scrollToSpot],
  );
  const goTo = useCallback(
    (to: { doc?: string; page: number; y: number; rects?: PageRect[]; color?: string }) => {
      const id = to.doc ?? S.current.home.id;
      if (id !== S.current.cur.id) {
        const there = S.current.data.items.some((i) => i.id === id);
        if (!there) return toast('That PDF was deleted');
        if (id !== S.current.home.id && !S.current.home.wsDocs?.includes(id)) update((d) => ({ ...d, items: d.items.map((i) => (i.id === S.current.home.id ? { ...i, wsDocs: [...(i.wsDocs ?? []), id] } : i)) }));
        goal.current = to;
        setCurId(id);
        return;
      }
      scrollToSpot(to.page, to.y);
      setFlash({ page: to.page, rects: to.rects ?? [], color: to.color ?? '#f5a623', n: Date.now() });
    },
    [scrollToSpot, update],
  );
  useEffect(() => {
    if (!flash) return;
    const t = window.setTimeout(() => setFlash(null), 1600);
    return () => window.clearTimeout(t);
  }, [flash]);

  // ⌘F (components/FindBar.tsx): every page's text from pdf.js, also pages whose text layer isn't rendered yet.
  // The text is joined like the text layer's spans (+ "\n" at line ends), so the n-th match on a page is the n-th there.
  useEffect(() => {
    const el = pagesEl.current;
    if (!doc || !el) return;
    let texts: Promise<string[]> | null = null;
    const load = () =>
      (texts ??= Promise.all(
        Array.from({ length: doc.numPages }, (_, i) =>
          doc
            .getPage(i + 1)
            .then((p) => p.getTextContent())
            .then((tc) => tc.items.map((it) => ('str' in it ? it.str + (it.hasEOL ? '\n' : '') : '')).join(''))
            .catch(() => ''),
        ),
      ));
    return registerFindProvider(el, {
      search: async (q, o) => {
        // the finder needs whole pages
        setFolds((f) => (f.length ? [] : f));
        const all = await load();
        const hits: ProviderMatch[] = [];
        let error: string | undefined;
        all.forEach((t, i) => {
          const r = findMatches(t, q, o);
          error ??= r.error;
          r.matches.forEach((_, k) => hits.push({ page: i + 1, k }));
        });
        return { matches: [], hits, error };
      },
      pageEl: (n) => el.querySelector<HTMLElement>(`.pdf-page[data-page="${n}"]`),
      reveal: (n) => scrollToPage(n, false),
    });
  }, [doc, scrollToPage]);

  // open at the saved page, at the asked one (card source "p12"), or at the passage a card / link leads to
  useEffect(() => {
    if (!doc) return;
    const m = cur.id === home.id ? /^p(\d+)$/.exec(anchor ?? '') : null;
    const to = goal.current;
    goal.current = null;
    requestAnimationFrame(() => (to ? (scrollToSpot(to.page, to.y, false), setFlash({ page: to.page, rects: to.rects ?? [], color: to.color ?? '#f5a623', n: Date.now() })) : scrollToPage(m ? Number(m[1]) : (cur.page ?? 1), false)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc, nonce]);

  // current page from the scroll position → saved (debounced)
  const onScroll = () => {
    const el = scroller.current;
    if (!el || !sizes.length) return;
    if (!S.current.sel?.area) setSel(null);
    setMarkMenu(null);
    const n = Math.min(sizes.length, Math.floor(placeAt(el, el.getBoundingClientRect().top + el.clientHeight / 3)) + 1);
    if (n !== page) setPage(n);
  };
  useEffect(() => {
    if (!doc || page === cur.page) return;
    const id = cur.id;
    const t = window.setTimeout(() => update((x) => ({ ...x, items: x.items.map((i) => (i.id === id ? { ...i, page, lastOpenedAt: Date.now() } : i)) })), 800);
    return () => window.clearTimeout(t);
  }, [page, doc, cur.id, cur.page, update]);

  /* ---------------------------------------------------------------- changes (all undoable) */
  const latest = (id: string) => S.current.data.items.find((i) => i.id === id);
  const change = useCallback(
    (...edits: { id: string; fn: (i: Item) => Partial<Item> }[]) => {
      const was = [...new Set(edits.map((e) => e.id))].map(latest).filter((i): i is Item => !!i);
      undoStack.current.push(was.map(snap));
      if (undoStack.current.length > 100) undoStack.current.shift();
      redoStack.current = [];
      update((x) => ({ ...x, items: x.items.map((i) => edits.filter((e) => e.id === i.id).reduce((k, e) => ({ ...k, ...e.fn(k), updatedAt: Date.now() }), i)) }));
    },
    [update],
  );
  const step = (from: Snapshot[], to: Snapshot[]) => {
    const s = from.pop();
    if (!s) return;
    to.push(s.map((x) => latest(x.id)).filter((i): i is Item => !!i).map(snap));
    update((x) => ({ ...x, items: x.items.map((i) => ({ ...i, ...(s.find((k) => k.id === i.id)?.was ?? {}), ...(s.some((k) => k.id === i.id) ? { updatedAt: Date.now() } : {}) })) }));
    setCards([]);
    setLinkSel(null);
    setMarkMenu(null);
  };
  const undo = () => step(undoStack.current, redoStack.current);
  const redo = () => step(redoStack.current, undoStack.current);

  /** change the workspace: cards, groups, links, and its ink */
  const board = (fn: (b: Board) => Board, ink?: (i: InkStroke[]) => InkStroke[]) => ({ id: S.current.home.id, fn: (i: Item) => ({ ...boardPatch(fn(boardOf(i))), ...(ink ? { wsInk: ink(i.wsInk ?? []) } : {}) }) });
  const editBoard = (fn: (b: Board) => Board, ink?: (i: InkStroke[]) => InkStroke[]) => change(board(fn, ink));

  /** a pen line that ran from one thing to another: it becomes a link (set on the way up, before the ink arrives) */
  const inkLink = useRef<{ a: LinkEnd; b: LinkEnd } | null>(null);
  const onStroke = useCallback(
    (pageNo: number, stroke: InkStroke) => {
      if (inkLink.current) return;
      change({ id: S.current.cur.id, fn: (i) => ({ ink: { ...(i.ink ?? {}), [pageNo]: [...(i.ink?.[pageNo] ?? []), stroke] } }) });
    },
    [change],
  );
  const onErase = useCallback((pageNo: number, idx: number[]) => change({ id: S.current.cur.id, fn: (i) => ({ ink: { ...(i.ink ?? {}), [pageNo]: (i.ink?.[pageNo] ?? []).filter((_, j) => !idx.includes(j)) } }) }), [change]);

  /* ---------------------------------------------------------------- cards */
  /** where a new card goes when nothing was said: a free place in sight, else below everything */
  const spotFor = (h: number) => {
    if (wsApi.current) return wsApi.current.freeSpot(h);
    const b = boardOf(S.current.home);
    return { x: 20, y: Math.max(20, ...b.excerpts.filter((e) => !e.group).map((e) => e.y + 180), ...b.groups.map((g) => g.y + 60 + 150 * b.excerpts.filter((e) => e.group === g.id).length)) };
  };
  const newCard = (c: Partial<Excerpt> & Pick<Excerpt, 'kind'>, at?: { x: number; y: number }, h = 130): Excerpt => ({ id: uid('x'), text: '', color: CARD_COLORS[5], createdAt: Date.now(), ...c, ...(at ? { x: Math.max(0, Math.round(at.x)), y: Math.max(0, Math.round(at.y)) } : spotFor(h)) });
  const showCard = useCallback((id: string) => {
    setWsOpen(true);
    setCards([id]);
    setFocusCard({ id, n: Date.now() });
  }, []);
  const putCard = (c: Excerpt, more: (b: Board) => Board = (b) => b) => {
    editBoard((b) => more({ ...b, excerpts: [...b.excerpts, c] }));
    showCard(c.id);
  };
  const cardEl = (id: string) => bodyEl.current?.querySelector<HTMLElement>(`.ws-card[data-x="${id}"]`) ?? null;
  /** where a passage is on screen (a new card starts its flight there) */
  const passageBox = (p: Pick<Picked, 'page' | 'rects'>) => {
    const el = scroller.current, r = p.rects[0];
    const s = el && r && spotBox(el, p.page, r[1]);
    return s && !s.hidden ? new DOMRect(s.page.left + r[0] * s.page.width, s.page.top + r[1] * s.page.height, r[2] * s.page.width, r[3] * s.page.height) : null;
  };
  const clearPick = () => {
    setSel(null);
    setOvers({});
    window.getSelection()?.removeAllRanges();
  };
  /** the picture of a cut-out area, stored as a file */
  const cutFile = async (p: Picked) => {
    const ink = S.current.cur.ink?.[p.page] ?? [];
    const blob = await cutOut(doc!, p.page, p.rects[0], ink);
    const fileId = uid('file');
    await uploadFile(fileId, blob);
    const s = S.current.sizes[p.page - 1];
    return { fileId, mime: 'image/png', ratio: +((p.rects[0][3] * s.h) / (p.rects[0][2] * s.w)).toFixed(4) };
  };
  const addExcerpt = async (p: Picked, at?: { x: number; y: number }, extra: Partial<Excerpt> = {}, start: DOMRect | null = passageBox(p)): Promise<Excerpt | null> => {
    const from = S.current.docRef;
    clearPick();
    try {
      const pic: Partial<Excerpt> = p.area ? await cutFile(p) : {};
      const ratio = pic.ratio ?? 0;
      const c = newCard({ kind: 'excerpt', text: p.text, page: p.page, rects: p.rects, doc: from, color: cardColorOf(S.current.markerColor), ...pic, ...extra }, at, ratio ? CARD_W * ratio + 60 : 60 + Math.ceil(p.text.length / 34) * 18);
      putCard(c);
      if (start) fly(() => cardEl(c.id), start);
      return c;
    } catch (e) {
      toast(`Couldn’t cut that out: ${(e as Error).message}`);
      return null;
    }
  };
  /** the last new note: left empty, it goes as if it had never been */
  const bornNote = useRef({ id: '', depth: 0 });
  const addNote = (at?: { x: number; y: number }, text = '') => {
    const c = newCard({ kind: 'note', text }, at);
    putCard(c);
    bornNote.current = { id: c.id, depth: undoStack.current.length };
    return c.id;
  };
  const dropEmpty = (id: string) => {
    const b = boardOf(latest(S.current.home.id) ?? S.current.home);
    // one that something is linked to was meant
    if (!b.excerpts.some((e) => e.id === id && !e.text.trim()) || b.links.some((l) => [l.a, l.b].some((n) => 'card' in n && n.card === id))) return;
    vanish(cardEl(id), false);
    if (bornNote.current.id === id && bornNote.current.depth === undoStack.current.length) step(undoStack.current, []);
    else editBoard((x) => removeCards(x, [id]));
  };
  const addFiles = async (files: File[], at?: { x: number; y: number }) => {
    let p = at;
    for (const f of files) {
      try {
        if (f.type === 'application/pdf' || /\.pdf$/i.test(f.name)) {
          const [id] = await importLibraryFiles(update, [f], S.current.home.folderId);
          if (id) addDoc(id);
          continue;
        }
        const image = f.type.startsWith('image/') || /\.(heic|heif)$/i.test(f.name);
        if (!image && !/^(audio|video)\//.test(f.type)) {
          toast(`“${f.name}” can’t go on the workspace (pictures, audio, video and PDFs can)`);
          continue;
        }
        if (clipTooBig(f)) {
          toast(tooBigText(f));
          continue;
        }
        const pic = image ? await tidyPicture(f) : null;
        const blob = pic?.blob ?? f;
        const fileId = uid('file');
        await uploadFile(fileId, blob);
        const c = newCard({ kind: image ? 'image' : 'media', text: image ? '' : f.name.replace(/\.[a-z0-9]{2,4}$/i, ''), fileId, mime: blob.type || f.type, ratio: pic ? +pic.ratio.toFixed(4) : undefined, ...(image ? {} : { w: 280 }) }, p, pic ? CARD_W * pic.ratio + 30 : 110);
        putCard(c);
        // several files: one below the other
        p = { x: c.x, y: c.y + (pic ? CARD_W * pic.ratio + 60 : 130) };
      } catch (e) {
        toast(`“${f.name}” couldn’t be added: ${(e as Error).message}`);
      }
    }
  };
  const addText = (t: string, at?: { x: number; y: number }) => {
    const url = asUrl(t);
    if (url) return putCard(newCard({ kind: 'link', url, text: '' }, at));
    // words dragged out of the PDF with the mouse keep their passage
    const s = readSelection();
    if (s && sameWords(s.text, t)) return void addExcerpt(s, at);
    const p = copied?.pick;
    if (p && sameWords(p.text, t)) return putCard(newCard({ kind: 'excerpt', text: p.text, page: p.page, rects: p.rects, doc: p.doc === S.current.home.id ? undefined : p.doc, color: cardColorOf(S.current.markerColor) }, at, 60 + Math.ceil(p.text.length / 34) * 18));
    const c = newCard({ kind: 'note', text: t.trim() }, at, 40 + Math.ceil(t.length / 34) * 18);
    putCard(c);
  };
  /** words and pictures from a web page or another app; `text` = what there is without the pictures */
  const addHtml = async (html: string, text: string, at?: { x: number; y: number }) => {
    const { files, text: words } = await partsOfHtml(html);
    // a picture dragged over comes with its address as the text
    if (words) addText(words, at);
    if (files.length) await addFiles(files, at && words ? { x: at.x, y: at.y + 60 + Math.ceil(words.length / 34) * 18 } : at);
    else if (!words && text.trim()) addText(text, at);
  };

  /* ---------------------------------------------------------------- copy and paste */
  /** where the mouse is on the canvas: things are pasted there */
  const mouse = useRef<{ x: number; y: number } | null>(null);
  useEffect(() => {
    const f = (e: PointerEvent) => void (mouse.current = e.pointerType === 'mouse' ? { x: e.clientX, y: e.clientY } : null);
    window.addEventListener('pointermove', f, { passive: true });
    return () => window.removeEventListener('pointermove', f);
  }, []);
  const underMouse = () => {
    const m = mouse.current;
    return m && wsApi.current && document.elementFromPoint(m.x, m.y)?.closest('.ws-scroll') && bodyEl.current?.contains(document.elementFromPoint(m.x, m.y)) ? wsApi.current.toWorld(m.x, m.y) : undefined;
  };
  const picOf = (c?: Excerpt) => (c?.fileId && (c.kind === 'image' || c.kind === 'excerpt') ? fetchBlob(fileUrl(c.fileId, c.mime)) : undefined);
  /** the picked cards and drawing; null = nothing is picked */
  const pickedClip = (): Clip | null => {
    const h = S.current.home;
    const strokes = (wsApi.current?.pickedInk() ?? []).map((i) => h.wsInk?.[i]).filter((s): s is InkStroke => !!s);
    return cards.length || strokes.length ? copyCards(boardOf(h), h.id, cards, strokes) : null;
  };
  const takeClip = (c: Clip) => {
    const text = clipText(c, titleOf) || 'Drawing';
    copied = { text, clip: c };
    return { text, picture: c.board.excerpts.length === 1 ? picOf(c.board.excerpts[0]) : undefined };
  };
  const copyPicked = () => {
    const c = pickedClip();
    if (!c) return false;
    const { text, picture } = takeClip(c);
    void writeClipboard(text, picture);
    toast(c.board.excerpts.length > 1 ? `Copied ${c.board.excerpts.length} cards` : c.board.excerpts.length ? 'Copied the card' : 'Copied the drawing');
    return true;
  };
  const removePicked = () => {
    const strokes = new Set(wsApi.current?.pickedInk() ?? []);
    cards.forEach((c) => vanish(cardEl(c)));
    editBoard((b) => removeCards(b, cards), strokes.size ? (l) => l.filter((_, i) => !strokes.has(i)) : undefined);
    setCards([]);
  };
  const pasteClip = (c: Clip, at?: { x: number; y: number }) => {
    const p = pasteCards(c, S.current.home.id, (k) => uid(k), at);
    editBoard((b) => ({ excerpts: [...b.excerpts, ...p.board.excerpts], groups: [...b.groups, ...p.board.groups], links: [...b.links, ...p.board.links] }), p.ink.length ? (l) => [...l, ...p.ink] : undefined);
    // pasted again without moving the mouse: beside the last one, not on top of it
    if (!at && copied?.clip === c) copied = { ...copied, clip: { ...c, board: { ...c.board, excerpts: c.board.excerpts.map((e) => (e.group ? e : { ...e, x: e.x + 26, y: e.y + 26 })), groups: c.board.groups.map((g) => ({ ...g, x: g.x + 26, y: g.y + 26 })) } } };
    const ids = p.board.excerpts.map((e) => e.id);
    if (ids[0]) showCard(ids[0]);
    setCards(ids);
  };
  /** cards from a cut-out's labels; its words are read from the page's text */
  const hideArea = async (p: Picked) => {
    const area = p.rects[0];
    try {
      const blob = await cutOut(doc!, p.page, area, S.current.cur.ink?.[p.page] ?? []);
      const runs = await pageRuns(doc!, p.page);
      const h = latest(S.current.home.id) ?? S.current.home;
      const of = S.current.cur;
      clearPick();
      openHideParts({ blob, source: { itemId: of.id, title: of.title, page: p.page }, title: h.title.replace(/\.pdf$/i, ''), read: async (r) => textUnder(runs, onPage(r, area)) });
    } catch (e) {
      toast(`Couldn’t cut that out: ${(e as Error).message}`);
    }
  };
  /** a cut-out that isn't on the workspace yet: as a picture for other apps, as an excerpt with its passage here */
  const copyArea = async (p: Picked) => {
    try {
      const file = cutFile(p);
      void writeClipboard(`Cut-out from page ${p.page}`, file.then((f) => fetchBlob(fileUrl(f.fileId, f.mime))));
      const h = S.current.home;
      const card = { ...newCard({ kind: 'excerpt', page: p.page, rects: p.rects, doc: S.current.docRef, color: cardColorOf(S.current.markerColor) }, { x: 0, y: 0 }), ...(await file) };
      copied = { text: `Cut-out from page ${p.page}`, clip: { home: h.id, board: { excerpts: [card], groups: [], links: [] }, ink: [] } };
      toast('Copied the cut-out');
    } catch (e) {
      toast(`Couldn’t copy that: ${(e as Error).message}`);
    }
  };
  const lastPaste = useRef({ x: 0, y: 0, n: 0 });
  const paste = (d: { text: string; html: string; files: File[] }, at = underMouse()) => {
    const { text, html, files } = d;
    setWsOpen(true);
    if (at) {
      // several things pasted while the mouse rests: each a little lower, so none hides the one before
      const l = lastPaste.current;
      const n = Math.hypot(l.x - at.x, l.y - at.y) < 4 ? l.n + 1 : 0;
      lastPaste.current = { ...at, n };
      at = { x: at.x + n * 26, y: at.y + n * 26 };
    }
    if (copied?.clip && sameWords(copied.text, text)) return pasteClip(copied.clip, at);
    // Word, Numbers … add a picture of the words: the words count
    const words = !!text.trim() && !!html && !/^\s*$/.test(html.replace(/<style[\s\S]*?<\/style>|<[^>]*>|&nbsp;/gi, ''));
    if (files.length && !words) void addFiles(files, at);
    else if (/<img\b/i.test(html)) void addHtml(html, text, at);
    else if (text.trim()) addText(text, at);
    else toast('There is nothing on the clipboard that can go on the workspace');
  };
  const pasteFromMenu = async (at?: { x: number; y: number }) => {
    const d = await readClipboard();
    if (d) return paste(d, at);
    if (copied?.clip) return pasteClip(copied.clip, at);
    toast(matchMedia('(pointer: coarse)').matches ? 'MyStudy isn’t allowed to read the clipboard' : 'Press ⌘V to paste (reading the clipboard isn’t allowed here)');
  };
  /** ⌘C / ⌘X: what is picked, until the browser's copy event asks for the words */
  const asked = useRef<{ text: string; picture?: Promise<Blob | null> } | null>(null);
  const addDoc = (id: string) => {
    if (id !== S.current.home.id && !S.current.home.wsDocs?.includes(id)) change({ id: S.current.home.id, fn: (i) => ({ wsDocs: [...(i.wsDocs ?? []).filter((x) => x !== id), id] }) });
    setCurId(id);
  };
  const recAt = useRef<{ x: number; y: number } | undefined>(undefined);
  const record = async (at?: { x: number; y: number }) => {
    recAt.current = at;
    try {
      recorder.current = await startRecording();
      setWsOpen(true);
      setRec(0);
    } catch (e) {
      toast((e as Error).name === 'NotAllowedError' ? 'MyStudy isn’t allowed to use the microphone (see your system’s privacy settings)' : `Can’t record: ${(e as Error).message}`);
    }
  };
  const stopRecording = async () => {
    const r = recorder.current;
    recorder.current = null;
    setRec(null);
    if (r) await addFiles([await r.stop()], recAt.current);
  };
  useEffect(() => {
    if (rec === null) return;
    const t = window.setTimeout(() => setRec((n) => (n === null ? n : n + 1)), 1000);
    return () => window.clearTimeout(t);
  }, [rec]);
  // closing the PDF while recording: the microphone goes off
  useEffect(() => () => void recorder.current?.stop(), []);
  const titleOf = useCallback((id: string) => data.items.find((i) => i.id === id)?.title, [data.items]);
  const toNote = () => {
    const h = S.current.home;
    const id = createNote(update, { title: `${h.title.replace(/\.pdf$/i, '')} — workspace`, folderId: h.folderId, content: workspaceMarkdown(h, titleOf) });
    toast('The workspace is now a note in the Library', { label: 'Open', run: () => nav.openItem(id, undefined, 'right') });
  };
  /** `pos` = where on the canvas (the menu was opened there) */
  const add = (w: AddWhat, at?: DOMRect, pos?: { x: number; y: number }) => {
    setWsOpen(true);
    const r = at ?? viewEl.current?.querySelector('.ws-toggle')?.getBoundingClientRect() ?? new DOMRect(200, 100);
    if (w === 'note') addNote(pos);
    else if (w === 'paste') void pasteFromMenu(pos);
    else if (w === 'export') openPdfExport(S.current.home.id);
    else if (w === 'file') void pickFiles('image/*,audio/*,video/*').then((f) => addFiles(f, pos));
    else if (w === 'record') void record(pos);
    else if (w === 'toNote') toNote();
    else setMenu({ kind: w, at: r, pos });
  };

  /* ---------------------------------------------------------------- picking text */
  const readSelection = useCallback((): Picked | null => {
    const s = window.getSelection();
    if (!s || s.isCollapsed || !s.rangeCount) return null;
    const range = s.getRangeAt(0);
    const host = (range.commonAncestorContainer instanceof Element ? range.commonAncestorContainer : range.commonAncestorContainer.parentElement)?.closest<HTMLElement>('.pdf-page');
    if (!host || !scroller.current?.contains(host)) return null;
    const text = s.toString().replace(/\s+/g, ' ').trim();
    if (!text) return null;
    const box = host.getBoundingClientRect();
    const rects = lineRects(Array.from(range.getClientRects()).map((r) => [(r.left - box.left) / box.width, (r.top - box.top) / box.height, r.width / box.width, r.height / box.height] as PageRect));
    return { text, page: Number(host.dataset.page), rects, at: range.getBoundingClientRect() };
  }, []);
  useEffect(() => {
    const f = () => setSel((s) => (S.current.tool === 'select' ? (readSelection() ?? (s?.area ? s : null)) : s?.area ? s : null));
    document.addEventListener('selectionchange', f);
    return () => document.removeEventListener('selectionchange', f);
  }, [readSelection]);

  /** `run` = the colour runs over the words (the highlighter tool has already painted them) */
  const addMark = (p: Picked, color: string, run = false) => {
    const m: PdfMark = { id: uid('m'), page: p.page, rects: p.rects, text: p.text, color, createdAt: Date.now() };
    const mark = { id: S.current.cur.id, fn: (i: Item) => ({ marks: [...(i.marks ?? []), m] }) };
    if (run) sweep(m.id);
    clearPick();
    if (S.current.ui[AUTO_EXCERPT] !== '1') return change(mark);
    const c = newCard({ kind: 'excerpt', text: p.text, page: p.page, rects: p.rects, doc: S.current.docRef, markId: m.id, color: cardColorOf(color) }, undefined, 60 + Math.ceil(p.text.length / 34) * 18);
    const start = passageBox(p);
    change(mark, board((b) => ({ ...b, excerpts: [...b.excerpts, c] })));
    showCard(c.id);
    if (start) fly(() => cardEl(c.id), start);
  };

  /* ---------------------------------------------------------------- comments beside the pages */
  const [cmActive, setCmActive] = useState<string | null>(null);
  const [cmHover, setCmHover] = useState<string | null>(null);
  const [cmFresh, setCmFresh] = useState<string | null>(null);
  const [cmFlash, setCmFlash] = useState<string | null>(null);
  const flashCm = (id: string) => {
    setCmFlash(id);
    window.setTimeout(() => setCmFlash((f) => (f === id ? null : f)), 2400);
  };
  const addComment_ = (s: Pick<Picked, 'text' | 'page' | 'rects' | 'area'>) => {
    const c = newPdfComment({ text: s.area ? `Area on page ${s.page}` : s.text, page: s.page, rects: s.rects });
    update((d) => addComment(d, S.current.cur.id, c));
    if (!shown(ui)) setUi(SHOW_KEY, '1');
    if (ui[RESOLVED_KEY] === '1') setUi(RESOLVED_KEY, '0');
    setCmFresh(c.id);
    setCmActive(c.id);
    clearPick();
  };
  /** the comment opened or written in the last minutes (selecting words closes it): it can be put on more passages */
  const lastCm = useRef({ id: '', at: 0 });
  useEffect(() => {
    const id = cmActive ?? cmHover;
    if (id) lastCm.current = { id, at: Date.now() };
    return () => void (id && (lastCm.current.at = Date.now()));
  }, [cmActive, cmHover]);
  const openCm = !cmFresh && Date.now() - lastCm.current.at < 180_000 ? cur.comments?.find((c) => c.id === lastCm.current.id && c.text && !c.resolved && !c.pic) : undefined;
  const addSpot = (c: NoteComment, s: Picked) => {
    update((d) => patchComment(d, cur.id, c.id, { spots: [...(c.spots ?? []), { page: s.page, rects: s.rects, quote: s.area ? `Area on page ${s.page}` : tidyQuote(s.text) }] }));
    clearPick();
    toast('The comment is on this passage too');
  };
  // ⌘K "Comment on the selection" after the search box took the focus (and the selection)
  useEffect(() => {
    if (!sel) return;
    const kept = sel;
    rememberCommentPick(
      () => (addComment_(kept), true),
      () => !!scroller.current?.isConnected,
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sel]);
  const cmQuiet = (id: string) => !shown(ui) || !!cur.comments?.find((c) => c.id === id)?.hoverOnly;
  const cmLit = cmHover ?? (cmActive && !cmQuiet(cmActive) ? cmActive : null);
  const cmOn = shown(ui);

  const jumpTo = (e: Excerpt) => {
    if (e.page) goTo({ doc: e.doc, page: e.page, y: e.rects?.[0]?.[1] ?? 0, rects: e.rects, color: e.color === '#ffffff' ? undefined : e.color });
  };
  const goEnd = (n: LinkEnd) => ('card' in n ? showCard(n.card) : goTo(n));

  /* ---------------------------------------------------------------- squeezing: folding a part of the PDF away */
  /** keep the place at `g` where it is on screen while the folds change */
  const refold = (next: Fold[], g?: number) => {
    const el = scroller.current;
    if (!el) return;
    const at = g ?? placeAt(el, el.getBoundingClientRect().top + el.clientHeight / 3);
    const y0 = spotY(el, Math.floor(at) + 1, at % 1);
    flushSync(() => setFolds(cleanFolds(next, S.current.sizes.length)));
    const y1 = spotY(el, Math.floor(at) + 1, at % 1);
    if (y0 !== null && y1 !== null) el.scrollTop += y1 - y0;
  };
  const showOnly = (keep: Fold[], none: string) => {
    if (!keep.length) return toast(none);
    refold(foldsAround(keep, sizes.length));
  };
  const onlyAnnotations = () => {
    const spots = [
      ...(home.excerpts ?? []).filter((e) => e.page && (e.doc ?? home.id) === cur.id).map((e) => ({ page: e.page!, rects: e.rects })),
      ...(home.wsLinks ?? []).flatMap((l) => [l.a, l.b]).flatMap((n) => ('card' in n || (n.doc ?? home.id) !== cur.id ? [] : [{ page: n.page, rects: n.rects, y: n.y }])),
    ];
    showOnly(annotatedRanges(cur, spots), 'Nothing is marked in this PDF yet');
  };
  const onlySearch = async (q: string) => doc && showOnly(await searchRanges(doc, q), `“${q}” isn’t in this PDF`);

  const squeeze = useRef<{ range: Fold; H: number; k: number } | null>(null);
  const setK = (k: number) => {
    const s = squeeze.current, el = scroller.current;
    if (!s || !el) return;
    s.k = k;
    pagesEl.current?.style.setProperty('--k', String(k));
    lines.current?.update();
  };
  const holdTop = (y: number) => {
    const el = scroller.current;
    const first = el?.querySelector('.pdf-slice.sq');
    if (el && first) el.scrollTop += first.getBoundingClientRect().top - y;
  };
  const endSqueeze = () => runSqueeze((squeeze.current?.k ?? 1) < 0.6);
  const runSqueeze = (shut: boolean, ms = 170) => {
    const s = squeeze.current, el = scroller.current;
    if (!s || !el) return;
    const from = s.k, t0 = performance.now();
    const top = el.querySelector('.pdf-slice.sq')?.getBoundingClientRect().top ?? 0;
    const run = () => {
      const t = Math.min(1, (performance.now() - t0) / ms);
      const e = 1 - (1 - t) ** 3;
      setK(from + ((shut ? 0 : 1) - from) * e);
      holdTop(top);
      if (t < 1) return requestAnimationFrame(run);
      squeeze.current = null;
      flushSync(() => {
        setSq(null);
        if (shut) setFolds((f) => cleanFolds([...f, s.range], S.current.sizes.length));
      });
      pagesEl.current?.style.removeProperty('--k');
    };
    requestAnimationFrame(run);
  };
  /** fold a part away, or open a crease, so that one sees the paper move; the crease stays where it is */
  const foldAway = (range: Fold) => {
    const top = spotY(scroller.current!, Math.floor(range[0]) + 1, range[0] % 1);
    const view = scroller.current!.getBoundingClientRect();
    if (squeeze.current || calm() || top === null || top < view.top) return refold([...S.current.folds, range], range[0] - 0.001 > 0 ? range[0] - 0.001 : range[1] + 0.001);
    flushSync(() => setSq(range));
    squeeze.current = { range, H: 1, k: 1 };
    runSqueeze(true, 260);
  };
  const openFold = (range: Fold, crease: Element) => {
    const rest = S.current.folds.filter(([a]) => Math.abs(a - range[0]) > 0.001);
    if (squeeze.current || calm()) return refold(rest, range[0] > 0 ? range[0] : range[1]);
    const y = crease.getBoundingClientRect().top;
    pagesEl.current?.style.setProperty('--k', '0');
    flushSync(() => (setFolds(rest), setSq(range)));
    holdTop(y);
    squeeze.current = { range, H: 1, k: 0 };
    runSqueeze(false, 260);
  };
  const zoomBy = (d: number) => {
    const z = Math.max(0.5, Math.min(4, +(zoom + d).toFixed(2)));
    if (scroller.current && pagesEl.current) zoomAtCentre(scroller.current, pagesEl.current, zoom, z, setZoom, () => lines.current?.update());
  };
  usePinchZoom(scroller, pagesEl, zoom, setZoom, [doc], 0.5, 4, {
    onLive: () => lines.current?.update(),
    squeeze:
      ui[PINCH_FOLD] === '0'
        ? undefined
        : {
            start: (a, b) => {
              const el = scroller.current;
              if (!el || squeeze.current) return false;
              const range: Fold = [placeAt(el, a), placeAt(el, b)];
              if (range[1] - range[0] < 0.08) return false;
              flushSync(() => setSq(range));
              const H = Array.from(el.querySelectorAll('.pdf-slice.sq')).reduce((n, s) => n + s.getBoundingClientRect().height, 0);
              squeeze.current = { range, H: Math.max(1, H), k: 1 };
              return true;
            },
            move: (a, b) => {
              const s = squeeze.current;
              if (!s) return;
              setK(Math.max(0, Math.min(1, (b - a) / s.H)));
              holdTop(a);
            },
            end: endSqueeze,
          },
  });

  /* ---------------------------------------------------------------- links */
  const lineColor = LINK_COLORS[0];
  /** what lies at a point: a card, a passage or spot in the PDF, or an empty place on the canvas */
  const endAt = useCallback((x: number, y: number, quick = false): LinkEnd | { canvas: { x: number; y: number } } | null => {
    const under = document.elementsFromPoint(x, y);
    const hit = <T extends HTMLElement>(q: string) => under.map((e) => e.closest<T>(q)).find((e) => e && bodyEl.current?.contains(e)) ?? null;
    const card = hit('.ws-card[data-x]');
    if (card) return { card: card.dataset.x! };
    const { cur, docRef, home } = S.current;
    const cm = hit('[data-cm]');
    const c = cm && cur.comments?.find((k) => k.id === cm.dataset.cm);
    if (c?.page) return { doc: docRef, page: c.page, x: c.rects?.[0]?.[0] ?? 0.5, y: c.rects?.[0]?.[1] ?? 0, rects: c.rects, text: c.text || c.quote };
    if (hit('.ws-scroll')) return wsApi.current ? { canvas: wsApi.current.toWorld(x, y) } : null;
    const pageEl = hit('.pdf-page');
    if (!pageEl) return null;
    const n = Number(pageEl.dataset.page);
    const [px, py] = inPage(pageEl, x, y);
    const on = [...(cur.marks ?? []), ...(home.excerpts ?? []).filter((e) => (e.doc ?? home.id) === cur.id), ...(cur.comments ?? []).map((k) => ({ ...k, text: k.quote }))].find((k) => k.page === n && inRects(k.rects, px, py));
    const r4 = (v: number) => Math.round(v * 1e4) / 1e4;
    if (on) return { doc: docRef, page: n, x: r4(px), y: r4(on.rects![0][1]), rects: on.rects, text: on.text || undefined };
    return { doc: docRef, page: n, x: r4(px), y: r4(py), text: (!quick && new TextPicker(pageEl).lineAt(x, y)) || undefined };
  }, []);
  /** the string's free end goes to a point; a card, highlight or passage there pulls it in */
  const aim = (from: LinkEnd | null, x: number, y: number) => {
    const to = endAt(x, y, true);
    const self = from && to && 'card' in from && 'card' in to && from.card === to.card;
    lines.current?.aim(x, y, !to || self ? null : 'canvas' in to ? 'note' : 'card' in to || to.rects?.length ? to : null);
  };
  /** make the link; false = there is nothing to link to */
  const join = (a: LinkEnd, to: LinkEnd | { canvas: { x: number; y: number } } | null): boolean => {
    if (!to) return false;
    const id = uid('l');
    if ('canvas' in to) {
      // let go on the empty canvas: a new note at the end of the line (a mind map grows this way)
      const c = newCard({ kind: 'note' }, { x: to.canvas.x - (('card' in a) ? CARD_W / 2 : 10), y: to.canvas.y - 12 });
      putCard(c, (b) => addLink(b, { id, a, b: { card: c.id }, color: lineColor }));
      return true;
    }
    const link: WsLink = { id, a, b: to, color: lineColor };
    if (!addLink({ excerpts: [], groups: [], links: [] }, link).links.length) return false;
    editBoard((b) => addLink(b, link));
    return true;
  };
  /** the string is let go at a point. The link tool goes back to its place after one link (⇧ keeps it in hand) */
  const land = (from: LinkEnd, x: number, y: number, back: PdfTool, keep: boolean) => {
    const ok = join(from, endAt(x, y));
    lines.current?.drop(ok ? 'land' : 'back');
    setPending(null);
    setTool(back === 'link' ? (keep ? 'link' : 'select') : back);
    // the click that follows must not press what lies under the end
    const eat = (ev: Event) => (ev.stopPropagation(), ev.preventDefault());
    window.addEventListener('click', eat, { capture: true, once: true });
    window.setTimeout(() => window.removeEventListener('click', eat, true), 60);
  };
  /** drag a string from `from`; after a tap it stays on the cursor until the next one */
  const startLink = (from: LinkEnd, e: PointerEvent, back: PdfTool = S.current.tool) => {
    const id = e.pointerId, sx = e.clientX, sy = e.clientY;
    const knob = (e.target as Element).closest?.('.wc-knob');
    let moved = false;
    const mv = (ev: PointerEvent) => {
      if (ev.pointerId !== id) return;
      if (!moved && Math.hypot(ev.clientX - sx, ev.clientY - sy) < 8) return;
      if (!moved) lines.current?.hold({ from, color: lineColor, x: sx, y: sy });
      moved = true;
      aim(from, ev.clientX, ev.clientY);
    };
    const end = (ev: PointerEvent) => {
      if (ev.pointerId !== id) return;
      window.removeEventListener('pointermove', mv);
      window.removeEventListener('pointerup', end);
      window.removeEventListener('pointercancel', end);
      if (ev.type === 'pointercancel') return lines.current?.drop('back');
      if (moved) return land(from, ev.clientX, ev.clientY, back, ev.shiftKey);
      implode(knob);
      lines.current?.hold({ from, color: lineColor, x: sx, y: sy, loose: ev.pointerType === 'touch' });
      setPending({ end: from, back });
      setTool('link');
    };
    window.addEventListener('pointermove', mv);
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
  };
  /** "Link" in a menu: the button pops, and the string from this passage hangs on the cursor until the next click */
  const linkFrom = (p: { page: number; rects: PageRect[]; text: string }, btn: Element) => {
    const end: LinkEnd = { doc: docRef, page: p.page, x: p.rects[0]?.[0] ?? 0.5, y: p.rects[0]?.[1] ?? 0, rects: p.rects, text: p.text || undefined };
    const at = implode(btn) ?? hand.current;
    lines.current?.hold({ from: end, color: lineColor, x: at.x, y: at.y, loose: hand.current.type === 'touch' });
    setPending({ end, back: tool === 'link' ? 'select' : tool });
    setTool('link');
    setMarkMenu(null);
    clearPick();
    if (!S.current.wsOpen) setWsOpen(true);
  };
  /** where the pointer is: a carried string hangs there */
  const hand = useRef({ x: 0, y: 0, type: 'touch' });
  useEffect(() => {
    if (!active) return;
    const f = (e: PointerEvent) => {
      hand.current = { x: e.clientX, y: e.clientY, type: e.pointerType };
      if (e.type === 'pointermove' && e.pointerType !== 'touch' && S.current.tool === 'link' && !e.buttons) aimRef.current(S.current.pending?.end ?? null, e.clientX, e.clientY);
    };
    window.addEventListener('pointermove', f);
    window.addEventListener('pointerdown', f, true);
    return () => {
      window.removeEventListener('pointermove', f);
      window.removeEventListener('pointerdown', f, true);
    };
  }, [active]);
  const aimRef = useRef(aim);
  aimRef.current = aim;
  // the link tool without a start yet: a loose end on the cursor. Leaving the tool lets the string spring back
  const linkBtn = useRef<HTMLButtonElement>(null);
  const wasLink = useRef(false);
  useEffect(() => {
    const on = tool === 'link';
    if (on && !pending && hand.current.type !== 'touch') lines.current?.hold({ from: null, color: lineColor, x: hand.current.x, y: hand.current.y });
    if (!on) lines.current?.drop('back');
    if (!on && wasLink.current && !calm()) linkBtn.current?.firstElementChild?.animate([{ transform: 'scale(0)' }, { transform: 'scale(1.25)', offset: 0.6 }, { transform: 'scale(1)' }], { duration: 260, easing: 'ease-out' });
    wasLink.current = on;
  }, [tool, pending, lineColor]);

  /* ---------------------------------------------------------------- tools on the pages (mouse, finger and Pencil alike) */
  /** a tap on a page: what is there? */
  const tapPage = (pageEl: HTMLElement, x: number, y: number) => {
    const n = Number(pageEl.dataset.page);
    const [px, py] = inPage(pageEl, x, y);
    const m = [...(cur.marks ?? [])].reverse().find((k) => k.page === n && inRects(k.rects, px, py));
    if (m) return setMarkMenu({ id: m.id, at: new DOMRect(x, y - 8, 1, 16) });
    const e = (home.excerpts ?? []).find((k) => (k.doc ?? home.id) === cur.id && k.page === n && inRects(k.rects, px, py));
    if (e) return showCard(e.id);
    const c = (cur.comments ?? []).find((k) => !k.resolved && [{ page: k.page, rects: k.rects }, ...(k.spots ?? [])].some((s) => s.page === n && inRects(s.rects, px, py)));
    if (c) setCmActive(c.id);
  };

  /** a double click on a card or a marked passage takes a link string from it */
  const firstTap = useRef({ key: '', t: 0, x: 0, y: 0 });
  const doubleTap = (e: PointerEvent, target: Element): LinkEnd | null => {
    const was = firstTap.current, t = performance.now();
    firstTap.current = { key: '', t: 0, x: 0, y: 0 };
    if (tool !== 'select' || e.altKey || e.shiftKey || e.metaKey || e.ctrlKey || e.pointerType === 'pen') return null;
    const field = !!target.closest('textarea');
    if (target.closest('button, input, a, audio, video, iframe, .lnk-layer, .cm-block, .cm-side, .ws-head, .pdf-dock, .wc-bar')) return null;
    const end = endAt(e.clientX, e.clientY, true);
    const key = !end || 'canvas' in end ? '' : 'card' in end ? end.card : end.rects?.length ? `${end.page}:${end.rects[0]}` : '';
    if (!key) return null;
    if (key === was.key && t - was.t < 420 && Math.hypot(e.clientX - was.x, e.clientY - was.y) < (e.pointerType === 'touch' ? 28 : 10)) return end as LinkEnd;
    // in a note that is being written on, a double click picks a word
    if (!field) firstTap.current = { key, t, x: e.clientX, y: e.clientY };
    return null;
  };
  /** the scissors: a box, or a line drawn around it */
  const drawCut = ui[CUT_MODE] === 'draw';
  const morph = useRef(0);
  const cutReady = (pageEl: HTMLElement, n: number, r: PageRect) => {
    const b = pageEl.getBoundingClientRect();
    setOvers({ [n]: { kind: 'area', rects: [r] } });
    setSel({ text: '', page: n, rects: [r], area: true, at: new DOMRect(b.left + r[0] * b.width, b.top + r[1] * b.height, r[2] * b.width, r[3] * b.height) });
  };
  const gesture = useRef<(e: PointerEvent) => void>(() => undefined);
  gesture.current = (e) => {
    front = me.current;
    const target = e.target as Element;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const twice = doubleTap(e, target);
    if (twice) {
      e.preventDefault();
      e.stopPropagation();
      (document.activeElement as HTMLElement | null)?.closest('textarea')?.blur();
      window.getSelection()?.removeAllRanges();
      setMarkMenu(null);
      setCards([]);
      return startLink(twice, e, 'select');
    }
    // with a string in hand a click always lands it, also on the buttons of a card
    if (!(pending && target.closest('.ws-card, .pdf-page')) && target.closest('button, input, textarea, a, .lnk-layer, .cm-block, .excerpt-pop, .cm-side, .ws-head, .pdf-dock')) return;
    setMarkMenu(null);
    setLinkSel(null);
    if (!cmFresh) setCmActive(null);
    if (sel?.area) clearPick();
    const inWs = !!target.closest('.ws-scroll');
    const pageEl = target.closest<HTMLElement>('.pdf-page');
    const t: PdfTool = tool === 'select' && e.altKey && e.pointerType === 'mouse' && pageEl ? 'fold' : tool;
    const { clientX: x0, clientY: y0, pointerId: id } = e;

    /** take the gesture over from the page: no ink, no selecting, no scrolling */
    const own = (move: (x: number, y: number) => void, done: (moved: boolean, x: number, y: number, cancelled: boolean) => void) => {
      e.preventDefault();
      e.stopPropagation();
      let moved = false;
      const stop = () => {
        window.removeEventListener('pointermove', mv);
        window.removeEventListener('pointerup', up);
        window.removeEventListener('pointercancel', cancel);
        window.removeEventListener('pointerdown', second, true);
      };
      const mv = (ev: PointerEvent) => {
        if (ev.pointerId !== id) return;
        if (!moved && Math.hypot(ev.clientX - x0, ev.clientY - y0) < (ev.pointerType === 'mouse' ? 3 : 7)) return;
        moved = true;
        move(ev.clientX, ev.clientY);
      };
      const up = (ev: PointerEvent) => ev.pointerId === id && (stop(), done(moved, ev.clientX, ev.clientY, false));
      const cancel = (ev: PointerEvent) => ev.pointerId === id && (stop(), done(moved, ev.clientX, ev.clientY, true));
      // a second finger means pinching
      const second = (ev: PointerEvent) => ev.pointerId !== id && e.pointerType === 'touch' && ev.pointerType === 'touch' && (stop(), done(moved, x0, y0, true));
      window.addEventListener('pointermove', mv);
      window.addEventListener('pointerup', up);
      window.addEventListener('pointercancel', cancel);
      window.setTimeout(() => window.addEventListener('pointerdown', second, true));
    };

    if (t === 'link') {
      const from = endAt(x0, y0);
      if (!from) return;
      if (pending) {
        const p = pending;
        // a finger may scroll to the place first: the browser then cancels the tap and the string stays in hand
        return own((x, y) => aim(p.end, x, y), (_m, x, y, cancelled) => {
          if (!cancelled) land(p.end, x, y, p.back, e.shiftKey);
        });
      }
      if ('canvas' in from) return;
      e.preventDefault();
      e.stopPropagation();
      return startLink(from, e, 'link');
    }

    // a pen line from the PDF to a card (or from card to card) becomes a link
    if (t === 'pen' || (t === 'select' && e.pointerType === 'pen')) {
      const a = endAt(x0, y0);
      inkLink.current = null;
      if (!a || 'canvas' in a || (inWs && t === 'select')) return;
      if (e.pointerType === 'touch' && pencilWasSeen()) return;
      const side = (x: number, y: number) => !!document.elementFromPoint(x, y)?.closest('.ws-scroll');
      let across = false;
      const mv = (ev: PointerEvent) => {
        if (ev.pointerId !== id) return;
        const now = side(ev.clientX, ev.clientY) !== inWs;
        if (now && !across) lines.current?.hold({ from: a, color: penColor, x: ev.clientX, y: ev.clientY });
        if (!now && across) lines.current?.drop('back');
        across = now;
        if (now) aim(a, ev.clientX, ev.clientY);
      };
      const up = (ev: PointerEvent) => {
        if (ev.pointerId !== id) return;
        window.removeEventListener('pointermove', mv, true);
        window.removeEventListener('pointerup', up, true);
        window.removeEventListener('pointercancel', up, true);
        lines.current?.drop(ev.type === 'pointercancel' ? 'back' : 'land');
        if (ev.type === 'pointercancel') return;
        const b = endAt(ev.clientX, ev.clientY);
        const crossed = side(ev.clientX, ev.clientY) !== inWs;
        const cards2 = inWs && b && 'card' in b && 'card' in a && b.card !== a.card;
        if (!b || !(crossed || cards2)) return;
        inkLink.current = { a, b: 'canvas' in b ? a : b };
        // after the ink surface had its turn (it asks inkLink whether to keep the stroke)
        window.setTimeout(() => {
          inkLink.current = null;
          join(a, b);
        });
      };
      window.addEventListener('pointermove', mv, true);
      window.addEventListener('pointerup', up, true);
      window.addEventListener('pointercancel', up, true);
      return;
    }
    if (!pageEl) return;
    const n = Number(pageEl.dataset.page);

    if (t === 'marker') {
      if (e.pointerType === 'touch' && pencilWasSeen()) return;
      const text = new TextPicker(pageEl);
      if (!text.on(x0, y0)) return; // beside the text it draws (InkSurface)
      const from = text.at(x0, y0) as TextPos;
      let got: ReturnType<TextPicker['between']> | null = null;
      return own(
        (x, y) => {
          const to = text.at(x, y);
          if (!to) return;
          got = text.between(from, to);
          setOvers({ [n]: { kind: 'mark', rects: got.rects, color: markerColor } });
        },
        (moved, x, y, cancelled) => {
          setOvers({});
          if (cancelled) return;
          if (!moved) return tapPage(pageEl, x, y);
          if (got?.text) addMark({ text: got.text, page: n, rects: got.rects, at: new DOMRect() }, markerColor);
        },
      );
    }
    // the eraser also takes highlights away (strokes: InkSurface)
    if (t === 'eraser') {
      if (e.pointerType === 'touch' && pencilWasSeen()) return;
      const rubbed = new Set<string>();
      const rub = (ev: PointerEvent) => {
        if (ev.pointerId !== id) return;
        const over = document.elementFromPoint(ev.clientX, ev.clientY)?.closest<HTMLElement>('.pdf-page');
        if (!over) return;
        const [px, py] = inPage(over, ev.clientX, ev.clientY);
        for (const m of cur.marks ?? [])
          if (m.page === Number(over.dataset.page) && !rubbed.has(m.id) && inRects(m.rects, px, py)) {
            rubbed.add(m.id);
            over.querySelectorAll(`[data-m="${m.id}"]`).forEach((s) => s.classList.add('rub'));
          }
      };
      const up = (ev: PointerEvent) => {
        if (ev.pointerId !== id) return;
        window.removeEventListener('pointermove', rub);
        window.removeEventListener('pointerup', up);
        window.removeEventListener('pointercancel', up);
        if (!rubbed.size) return;
        if (ev.type === 'pointercancel') return bodyEl.current?.querySelectorAll('.pmark.rub').forEach((s) => s.classList.remove('rub'));
        change({ id: cur.id, fn: (i) => ({ marks: i.marks?.filter((m) => !rubbed.has(m.id)) }) });
      };
      rub(e);
      window.addEventListener('pointermove', rub);
      window.addEventListener('pointerup', up);
      window.addEventListener('pointercancel', up);
      return;
    }
    if (t === 'area' && drawCut) {
      const line = [inPage(pageEl, x0, y0) as [number, number]];
      return own(
        (x, y) => {
          const [px, py] = inPage(pageEl, x, y);
          line.push([Math.max(0, Math.min(1, px)), Math.max(0, Math.min(1, py))]);
          setOvers({ [n]: { kind: 'area', rects: [], line: [...line] } });
        },
        (moved, _x, _y, cancelled) => {
          const s = moved && !cancelled ? cutShape(line) : null;
          if (!s) return setOvers({});
          // the line settles into its shape
          const t0 = performance.now(), run = ++morph.current;
          const stepTo = () => {
            if (run !== morph.current) return;
            const k = calm() ? 1 : Math.min(1, (performance.now() - t0) / 260);
            const q = 1 + 2.2 * (k - 1) ** 3 + 1.2 * (k - 1) ** 2;
            if (k < 1) {
              setOvers({ [n]: { kind: 'area', rects: [], line: s.from.map((p, i) => [p[0] + (s.to[i][0] - p[0]) * q, p[1] + (s.to[i][1] - p[1]) * q]) } });
              return void requestAnimationFrame(stepTo);
            }
            cutReady(pageEl, n, s.rect);
          };
          stepTo();
        },
      );
    }
    if (t === 'area') {
      const [ax, ay] = inPage(pageEl, x0, y0);
      const rect = (x: number, y: number): PageRect => {
        const [bx, by] = inPage(pageEl, x, y);
        return [Math.min(ax, bx), Math.min(ay, by), Math.abs(ax - bx), Math.abs(ay - by)];
      };
      return own(
        (x, y) => setOvers({ [n]: { kind: 'area', rects: [rect(x, y)] } }),
        (moved, x, y, cancelled) => {
          const r = rect(x, y).map((v) => Math.round(v * 1e4) / 1e4) as PageRect;
          if (!moved || cancelled || r[2] < 0.015 || r[3] < 0.008) return setOvers({});
          cutReady(pageEl, n, r);
        },
      );
    }
    if (t === 'fold') {
      const el = scroller.current!;
      const from = placeAt(el, y0);
      const range = (y: number): Fold => {
        const to = placeAt(el, y);
        return from < to ? [from, to] : [to, from];
      };
      let y = y0, raf = 0;
      const paint = () => {
        const [a, b] = range(y);
        const o: Record<number, PageOver> = {};
        for (let p = Math.floor(a); p < b; p++) o[p + 1] = { kind: 'fold', rects: [[0, Math.max(0, a - p), 1, Math.min(1, b - p) - Math.max(0, a - p)]] };
        setOvers(o);
      };
      // at the edge of the pane the PDF scrolls on
      const loop = () => {
        const r = el.getBoundingClientRect();
        const d = y > r.bottom - 50 ? Math.min(16, (y - r.bottom + 50) / 3) : y < r.top + 50 ? -Math.min(16, (r.top + 50 - y) / 3) : 0;
        if (d) (el.scrollTop += d), paint();
        raf = requestAnimationFrame(loop);
      };
      return own(
        (_x, ny) => {
          y = ny;
          if (!raf) raf = requestAnimationFrame(loop);
          paint();
        },
        (moved, _x, ny, cancelled) => {
          cancelAnimationFrame(raf);
          setOvers({});
          if (!moved || cancelled) return;
          const f = range(ny);
          if (f[1] - f[0] > 0.02) foldAway(f);
        },
      );
    }
  };
  useEffect(() => {
    const el = bodyEl.current;
    if (!el) return;
    const f = (e: PointerEvent) => gesture.current(e);
    el.addEventListener('pointerdown', f, true);
    return () => el.removeEventListener('pointerdown', f, true);
  }, [home.fileId]);

  /** drag the "Excerpt" button (or a cut-out) onto the workspace: follows mouse, finger and Pencil */
  const [ghost, setGhost] = useState<{ x: number; y: number; text: string; tilt: number } | null>(null);
  const ghostEl = useRef<HTMLDivElement>(null);
  const dragOut = (e: RPointerEvent, p: Picked, extra: Partial<Excerpt> = {}) => {
    e.preventDefault();
    const id = e.pointerId, x0 = e.clientX, y0 = e.clientY;
    const btn = e.currentTarget as HTMLElement;
    let moved = false, px = x0, tilt = 0;
    const mv = (ev: PointerEvent) => {
      if (ev.pointerId !== id || (!moved && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 6)) return;
      // the button pops and the card is in your hand; it leans into the movement
      if (!moved) setWsOpen(true), implode(btn);
      moved = true;
      tilt = tilt * 0.7 + Math.max(-7, Math.min(7, (ev.clientX - px) * 0.5)) * 0.3;
      px = ev.clientX;
      setGhost({ x: ev.clientX, y: ev.clientY, text: p.text || 'Cut-out', tilt });
    };
    const end = (ev: PointerEvent) => {
      if (ev.pointerId !== id) return;
      window.removeEventListener('pointermove', mv);
      window.removeEventListener('pointerup', end);
      window.removeEventListener('pointercancel', end);
      const held = ghostEl.current?.getBoundingClientRect() ?? null;
      if (ev.type === 'pointercancel') return setGhost(null);
      if (!moved) return implode(btn), setMarkMenu(null), void addExcerpt(p, undefined, extra);
      const over = document.elementFromPoint(ev.clientX, ev.clientY)?.closest('.ws-scroll');
      if (over && wsApi.current) {
        const w = wsApi.current.toWorld(ev.clientX, ev.clientY);
        void addExcerpt(p, { x: w.x - CARD_W / 2, y: w.y - 16 }, extra, held);
      } else vanish(ghostEl.current);
      setGhost(null);
      setMarkMenu(null);
    };
    window.addEventListener('pointermove', mv);
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
  };

  /* ---------------------------------------------------------------- the tour and the ? */
  const [help, setHelp] = useState(false);
  /** how much there was to undo when the tour began */
  const [tour, setTour] = useState<{ depth: number; n: number } | null>(null);
  const startTour = () => {
    setHelp(false);
    setWsOpen(true);
    pick('select');
    setTour({ depth: undoStack.current.length, n: Date.now() });
  };
  const endTour = (undoIt: boolean) => {
    const from = tour?.depth ?? 0;
    setTour(null);
    setUi(TOUR, 'done');
    if (!undoIt) return;
    pick('select');
    setFolds([]);
    while (undoStack.current.length > from) undo();
    redoStack.current = [];
  };
  const firstTime = ui[TOUR] !== 'done';
  useEffect(() => {
    if (!firstTime || !active || !doc || tour) return;
    const t = window.setTimeout(() => isFront() && startTour(), 900);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [firstTime, active, doc]);

  /* ---------------------------------------------------------------- keys, Pencil, ⌘K */
  const pick = (t: PdfTool) => {
    morph.current++;
    setTool(t);
    setPending(null);
    clearPick();
  };
  const act = useRef({ key: (_e: KeyboardEvent) => undefined as void, cmd: (_c: PdfCommand) => undefined as void, copy: (_e: ClipboardEvent) => undefined as void, paste: (_e: ClipboardEvent) => undefined as void, pencil: (_a: string) => undefined as void });
  const lastTool = useRef<PdfTool>('select');
  act.current = {
    key: (e) => {
      if (!isFront()) return;
      if (isCommentKey(e) && sel) return e.preventDefault(), addComment_(sel);
      if ((e.target as HTMLElement).closest('input,textarea,select,[contenteditable]')) return;
      const k = e.key.toLowerCase();
      if ((e.metaKey || e.ctrlKey) && k === 'z') return e.preventDefault(), e.shiftKey ? redo() : undo();
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && 'cxd'.includes(k)) {
        const words = readSelection();
        if (words) return void (k === 'c' && (copied = { text: words.text, pick: { ...words, doc: S.current.cur.id } }));
        if (!(window.getSelection()?.isCollapsed ?? true)) return;
        if (k === 'c' && sel?.area) return e.preventDefault(), void copyArea(sel);
        const c = pickedClip();
        if (!c) return;
        if (k === 'd') {
          e.preventDefault();
          return pasteClip(c);
        }
        asked.current = takeClip(c);
        if (k === 'x') removePicked();
        // the copy event follows at once; where none comes, the clipboard is written directly
        window.setTimeout(() => {
          const a = asked.current;
          asked.current = null;
          if (a) void writeClipboard(a.text, a.picture);
        }, 60);
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey || document.querySelector('.fp-pop, [role="dialog"][aria-modal="true"]')) return;
      const t = ({ v: 'select', m: 'marker', p: 'pen', e: 'eraser', x: 'area', l: 'link' } as Record<string, PdfTool>)[k];
      if (t) return e.preventDefault(), pick(t);
      if (e.key === 'Escape' && (tool !== 'select' || pending || sel || linkSel || cards.length)) return e.preventDefault(), pick('select'), setLinkSel(null), setCards([]);
      if (e.key === 'Backspace' || e.key === 'Delete') {
        if (linkSel) return e.preventDefault(), editBoard((b) => ({ ...b, links: b.links.filter((l) => l.id !== linkSel) })), setLinkSel(null);
        if (cards.length || wsApi.current?.pickedInk().length) return e.preventDefault(), removePicked();
      }
    },
    cmd: (c) => {
      if (!isFront()) return;
      if (c.cmd === 'tool') c.cut && setUi(CUT_MODE, c.cut), pick(c.tool);
      else if (c.cmd === 'tour') startTour();
      else if (c.cmd === 'help') setHelp(true);
      else if (c.cmd === 'workspace') setWsOpen((o) => !o);
      else if (c.cmd === 'annotations') onlyAnnotations();
      else if (c.cmd === 'unfold') refold([]);
      else if (c.cmd === 'add') add(c.what);
      else if (c.cmd === 'addDoc') add('pdf');
      else if (c.cmd === 'toNote') toNote();
      else if (c.cmd === 'copy') copyPicked() || toast('Tap a card first, then copy it');
      else if (c.cmd === 'dark') toggleDarkPages(update, cur.id);
      else if (c.cmd === 'dock') setUi(DOCK_OFF, ui[DOCK_OFF] === '1' ? '0' : '1');
    },
    copy: (e) => {
      const a = asked.current;
      asked.current = null;
      if (!a) return;
      e.preventDefault();
      if (a.picture) return void writeClipboard(a.text, a.picture);
      e.clipboardData?.setData('text/plain', a.text);
    },
    paste: (e) => {
      if (!isFront() || document.querySelector('[role="dialog"][aria-modal="true"]')) return;
      const d = { text: e.clipboardData?.getData('text/plain') ?? '', html: e.clipboardData?.getData('text/html') ?? '', files: Array.from(e.clipboardData?.files ?? []) };
      if (!d.files.length && !d.text.trim() && !d.html) return;
      const field = (e.target as HTMLElement).closest?.('input,textarea,[contenteditable]');
      // a picture can't go into a note's text: it becomes a card
      if (field && !(field.matches('.wc-input') && d.files.length && !d.text.trim())) return;
      e.preventDefault();
      paste(d);
    },
    pencil: (a) => {
      if (!isFront() || a === 'ignore') return;
      const back = lastTool.current;
      lastTool.current = tool;
      pick(tool === 'eraser' ? (back === 'eraser' ? 'pen' : back) : a === 'switchPrevious' ? back : 'eraser');
    },
  };
  useEffect(() => {
    if (!active) return;
    const key = (e: KeyboardEvent) => act.current.key(e);
    const cmd = (e: Event) => act.current.cmd((e as CustomEvent<PdfCommand>).detail);
    const paste = (e: ClipboardEvent) => act.current.paste(e);
    const copy = (e: ClipboardEvent) => act.current.copy(e);
    const off = onPencil((e) => act.current.pencil(e.action));
    window.addEventListener('keydown', key);
    window.addEventListener(PDF_EVENT, cmd);
    window.addEventListener('paste', paste);
    window.addEventListener('copy', copy);
    window.addEventListener('cut', copy);
    return () => {
      off();
      window.removeEventListener('keydown', key);
      window.removeEventListener(PDF_EVENT, cmd);
      window.removeEventListener('paste', paste);
      window.removeEventListener('copy', copy);
      window.removeEventListener('cut', copy);
    };
  }, [active]);

  /* ---------------------------------------------------------------- the split between PDF and workspace */
  const [narrow, setNarrow] = useState(false);
  useEffect(() => {
    const el = bodyEl.current;
    if (!el) return;
    const ro = new ResizeObserver(() => el.clientWidth && setNarrow(el.clientWidth < 640));
    ro.observe(el);
    return () => ro.disconnect();
  }, [home.fileId]);
  const [share, setShare] = useState<number | null>(null);
  const wsShare = share ?? Math.max(0.2, Math.min(0.8, Number(ui[WS_SIZE]) || 0.42));
  const dragSplit = (e: RPointerEvent) => {
    e.preventDefault();
    const box = bodyEl.current!.getBoundingClientRect();
    let v = wsShare;
    const mv = (ev: PointerEvent) => setShare((v = Math.max(0.2, Math.min(0.8, narrow ? (box.bottom - ev.clientY) / box.height : (box.right - ev.clientX) / box.width))));
    const up = () => {
      window.removeEventListener('pointermove', mv);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      setShare(null);
      setUi(WS_SIZE, v.toFixed(3));
    };
    window.addEventListener('pointermove', mv);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  };

  /* ---------------------------------------------------------------- what each page shows */
  const { excerpts, groups, links } = useMemo(() => boardOf(home), [home]);
  const marksOn = useMemo(() => byPage(cur.marks ?? [], (m) => m.page), [cur.marks]);
  const excerptsOn = useMemo(() => byPage(excerpts.filter((e) => (e.doc ?? home.id) === cur.id), (e) => e.page), [excerpts, home.id, cur.id]);
  const commentsOn = useMemo(() => {
    const list = [...(cur.comments ?? []), ...(cur.deletedComments ?? []).filter((c) => c.id === cmFlash)].filter((c) => c.id === cmFlash || c.id === cmLit || (cmOn && !c.resolved && !c.hoverOnly));
    return byPage(
      list.flatMap((c) => [{ c, page: c.page, rects: c.rects ?? [], first: true }, ...(c.spots ?? []).map((s) => ({ c, page: s.page as number | undefined, rects: s.rects, first: false }))]),
      (x) => x.page,
    );
  }, [cur.comments, cur.deletedComments, cmFlash, cmLit, cmOn]);
  const inkTool: InkTool = tool === 'pen' || tool === 'marker' || tool === 'eraser' ? tool : 'none';
  const inkOpts = useMemo<InkOptions>(() => ({ penDraws: tool === 'select' }), [tool]);
  const flashOver = useMemo<PageOver | null>(() => (flash ? { kind: 'flash', rects: flash.rects, color: flash.color, n: flash.n } : null), [flash]);
  const threads = ui[THREADS] === 'all' ? excerpts : ui[THREADS] === 'off' ? NONE : excerpts.filter((e) => cards.includes(e.id));

  if (!home.fileId) return <div className="view-empty">This PDF has no file.</div>;

  const mark = markMenu && cur.marks?.find((m) => m.id === markMenu.id);
  const popAt = (r: DOMRect, w = 190): CSSProperties => ({ left: Math.max(w, Math.min(r.left + r.width / 2, window.innerWidth - w)), top: r.bottom + 62 > window.innerHeight ? Math.max(8, r.top - 52) : r.bottom + 10 });
  const cursor = toolCursor(tool, tool === 'marker' ? markerColor : penColor);
  const TOOLS: [PdfTool, string, string][] = [
    ['select', 'hand', 'Read and select text (V) — the Apple Pencil still draws'],
    ['marker', 'marker', 'Highlighter: marks the words you drag over (M)'],
    ['pen', 'pen', 'Pen (P) — a line from the PDF to a card links them'],
    ['eraser', 'eraser', 'Eraser: drag over strokes and highlights (E)'],
    ['area', drawCut ? 'cutLoop' : 'scissors', `Cut out: ${drawCut ? 'draw around a figure' : 'drag a box'} (X). Click again to switch`],
    ['link', 'link', 'Link: click one thing, then the other (L). ⇧ keeps the string in hand'],
  ];

  const dock = ui[DOCK_OFF] !== '1';
  const touchy = pencil || matchMedia('(pointer: coarse)').matches;
  const toolBtn = (id: PdfTool) => {
    const [t, icon, label] = TOOLS.find((x) => x[0] === id)!;
    return (
      <button
      key={t}
      ref={t === 'link' ? linkBtn : undefined}
      className={`tb-btn ${tool === t ? 'on' : ''} ${t === 'link' && tool === t ? 'taken' : ''}`}
      title={label}
      aria-label={label.split(/[:(—]/)[0].trim()}
      aria-pressed={tool === t}
      onClick={(e) => {
        if (t === 'area' && tool === 'area') {
          setUi(CUT_MODE, drawCut ? 'box' : 'draw');
          return clearPick();
        }
        if (t !== 'link') return pick(t);
        // the link tool is taken out of the bar; a click on its empty place puts it back
        if (tool === 'link') return pick(pending && pending.back !== 'link' ? pending.back : 'select');
        implode(e.currentTarget);
        pick('link');
      }}
    >
      <Icon name={icon} size={16} />
</button>
    );
  };
  const swatches = (tool === 'pen' || tool === 'marker' || (tool === 'select' && pencil)) && (
    <span className="tb-swatches">
              {(tool === 'marker' ? MARK_COLORS : PEN_COLORS).map((c) => (
                <button
                  key={c}
                  className={`swatch ${(tool === 'marker' ? markerColor : penColor) === c ? 'on' : ''}`}
                  style={{ background: c }}
                  aria-label={`Colour ${c}`}
                  onClick={() => (tool === 'marker' ? setMarkerColor(c) : setPenColor(c))}
                />
              ))}
    </span>
  );
  const cutModes = tool === 'area' && (
    <span className="cut-modes" role="radiogroup" aria-label="How to cut out">
      {([['box', 'boxDash', 'Box'], ['draw', 'loop', 'Draw']] as const).map(([m, icon, label]) => (
        <button key={m} role="radio" aria-checked={drawCut === (m === 'draw')} className={drawCut === (m === 'draw') ? 'on' : ''} title={m === 'box' ? 'Drag a box around a figure' : 'Draw a line around it: it becomes a rectangle'} onClick={() => (setUi(CUT_MODE, m), clearPick())}>
          <Icon name={icon} size={15} /> {label}
        </button>
      ))}
    </span>
  );
  const undoBtn = (
    <button className="tb-btn" title="Undo (⌘Z)" aria-label="Undo" onClick={undo}>
            <Icon name="undo" size={16} />
          </button>
  );
  const redoBtn = (
    <button className="tb-btn" title="Redo (⇧⌘Z)" aria-label="Redo" onClick={redo}>
      <Icon name="redo" size={16} />
    </button>
  );
  const squeezeBtn = (
    <button data-pop-toggle className={`tb-btn ${folds.length || tool === 'fold' ? 'on' : ''}`} title="Squeeze the PDF: fold parts away, show only what you marked" aria-label="Squeeze the PDF" onClick={(e) => setMenu(menu?.kind === 'fold' ? null : { kind: 'fold', at: e.currentTarget.getBoundingClientRect() })}>
            <Icon name="squeeze" size={16} />
          </button>
  );

  return (
    <div data-ask-item={cur.id} ref={viewEl} className={`pdf-view tool-${tool} ${wsOpen ? 'with-ws' : ''} ${pending ? 'carrying' : ''}`} style={{ ['--cur' as string]: cursor } as CSSProperties}>
        <ViewBar
          kind="pdf"
          leadId={dock ? undefined : 'tools'}
          mark={review.mark}
          lead={
            <div className="tb-group">
              {!dock && (
                <>
                  {TOOLS.map((t) => toolBtn(t[0]))}
                  {swatches}
                  {cutModes}
                  {undoBtn}
                  {redoBtn}
                </>
              )}
            </div>
          }
          items={[
            { id: 'squeeze', node: !dock && squeezeBtn },
            {
              id: 'zoom',
              node: (
                <>
                  <button className="tb-btn" aria-label="Zoom out" onClick={() => zoomBy(-0.15)}>
                    <Icon name="zoomOut" size={16} />
                  </button>
                  <span className="tb-text">{Math.round(zoom * 100)}%</span>
                  <button className="tb-btn" aria-label="Zoom in" onClick={() => zoomBy(0.15)}>
                    <Icon name="zoomIn" size={16} />
                  </button>
                </>
              ),
            },
            {
              id: 'page',
              node: (
                <span className="tb-text">
                  <input
                    className="page-input"
                    inputMode="numeric"
                    value={page}
                    onChange={(e) => {
                      const n = Number(e.target.value);
                      if (n >= 1 && n <= sizes.length) {
                        setPage(n);
                        scrollToPage(n);
                      }
                    }}
                  />{' '}
                  / {sizes.length || '…'}
                </span>
              ),
            },
            { id: 'ask', node: <AskButton target={{ kind: 'item', id: cur.id }} page={page} label="Ask Claude about this PDF" /> },
            { id: 'comments', node: <CommentsToggle item={cur} /> },
            { id: 'history', node: <HistoryToggle /> },
            {
              id: 'help',
              node: (
                <button className={`tb-btn pdf-help ${help ? 'on' : ''}`} title="What you can do here, in short clips" aria-label="What you can do here" onClick={() => setHelp(true)}>
                  <Icon name="help" size={16} />
                </button>
              ),
            },
            {
              id: 'workspace',
              node: (
                <button className={`tb-btn ws-toggle ${wsOpen ? 'on' : ''}`} title="Workspace: excerpts, notes and links beside the PDF" aria-label="Workspace" onClick={() => setWsOpen((o) => !o)}>
                  <Icon name="columns" size={16} />
                  {excerpts.length > 0 && <span className="ws-count">{excerpts.length}</span>}
                </button>
              ),
            },
            review.item,
            ...docButtons,
          ]}
        />
      <AskRow target={{ kind: 'item', id: cur.id }} />
      <div className={`pdf-body ${narrow ? 'narrow' : ''} ${dock ? 'has-dock' : ''}`} ref={bodyEl}>
        <div className="pdf-col">
          {docs.length > 1 && (
            <div className="ws-docs" role="tablist" aria-label="PDFs on this workspace">
              {docs.map((d) => (
                <span key={d.id} data-doctab={d.id} className={d.id === cur.id ? 'on' : ''}>
                  <button role="tab" aria-selected={d.id === cur.id} onClick={() => setCurId(d.id)}>
                    {d.title.replace(/\.pdf$/i, '')}
                  </button>
                  {d.id !== home.id && (
                    <button aria-label={`Take ${d.title} off this workspace`} title="Take it off this workspace (its excerpts stay)" onClick={() => (d.id === cur.id && setCurId(home.id), change({ id: home.id, fn: (i) => ({ wsDocs: i.wsDocs?.filter((x) => x !== d.id) }) }))}>
                      <Icon name="x" size={11} stroke={2.4} />
                    </button>
                  )}
                </span>
              ))}
              <button className="add" data-pop-toggle aria-label="Read another PDF alongside" title="Read another PDF alongside" onClick={(e) => setMenu({ kind: 'pdf', at: e.currentTarget.getBoundingClientRect() })}>
                <Icon name="plus" size={13} stroke={2.2} />
              </button>
            </div>
          )}
          <DocScroll pane=".pdf-scroll" />
          <div className="pdf-scroll" ref={scrollPane} onScroll={onScroll}>
            {error && <div className="view-empty">Couldn't open this PDF: {error}</div>}
            {/* a folded PDF has no reliable place to remember */}
            <LeftOff key={cur.id} item={cur} pane={doc && sizes.length && !folds.length && !sq ? scrollEl : null} mode={{ kind: 'pages', sel: '.pdf-page' }} active={active} landed={cur.id === home.id && !!anchor} />
            <div
              className={`pdf-pages ${cur.darkPages ? 'darkpg' : ''}`}
              ref={pagesEl}
              onClick={(e) => {
                const p = (e.target as Element).closest<HTMLElement>('.pdf-page');
                if (p && tool === 'select' && !e.altKey && (window.getSelection()?.isCollapsed ?? true)) tapPage(p, e.clientX, e.clientY);
              }}
            >
              {doc &&
                rows.map((r) =>
                  r.kind === 'fold' ? (
                    <button key={r.key} className="pdf-fold" data-from={r.from} data-to={r.to} style={{ width: (sizes[Math.min(sizes.length - 1, Math.floor(r.from))]?.w ?? baseW) * scale }} onClick={(e) => openFold([r.from, r.to], e.currentTarget)} title="Show this part again">
                      <span>{foldLabel([r.from, r.to])}</span>
                    </button>
                  ) : (
                    <PdfPage
                      key={r.key}
                      doc={doc}
                      n={r.page}
                      y0={r.y0}
                      y1={r.y1}
                      sq={r.sq}
                      w={sizes[r.page - 1].w * scale}
                      h={sizes[r.page - 1].h * scale}
                      scale={scale}
                      dark={cur.darkPages}
                      ink={cur.ink?.[r.page] ?? NONE}
                      tool={inkTool}
                      inkOpts={inkOpts}
                      color={tool === 'marker' ? markerColor : penColor}
                      marks={marksOn.get(r.page) ?? NONE}
                      excerpts={excerptsOn.get(r.page) ?? NONE}
                      comments={commentsOn.get(r.page) ?? NONE}
                      cmLit={cmLit}
                      cmFlash={cmFlash}
                      over={overs[r.page] ?? (flash?.page === r.page ? flashOver : null)}
                      onStroke={onStroke}
                      onErase={onErase}
                      onExcerpt={showCard}
                      onComment={setCmActive}
                      onDest={onDest}
                    />
                  ),
                )}
            </div>
            <PageComments key={`c${cur.id}`} item={cur} host={scrollEl} active={cmActive} fresh={cmFresh} onActive={setCmActive} onHover={setCmHover} onFresh={setCmFresh} onFlash={flashCm} onReveal={scrollToSpot} />
          </div>
        </div>
        {ui['comments.side'] === '1' && <CommentSidebar item={cur} />}
        {wsOpen && (
          <>
            <div className="ws-split" role="separator" aria-label="Width of the workspace" onPointerDown={dragSplit} onDoubleClick={() => setUi(WS_SIZE, '')} />
            <Workspace
              style={{ [narrow ? 'height' : 'width']: `${wsShare * 100}%` }}
              api={wsApi}
              excerpts={excerpts}
              groups={groups}
              ink={home.wsInk ?? NONE}
              tool={inkTool}
              carrying={!!pending}
              inkColor={tool === 'marker' ? markerColor : penColor}
              selected={cards}
              focus={focusCard}
              recording={rec}
              sourceOf={(e) => `${e.doc ? `${(titleOf(e.doc) ?? 'Deleted PDF').replace(/\.pdf$/i, '')} · ` : ''}p. ${e.page}`}
              onSelect={(ids) => (setCards(ids), setLinkSel(null))}
              onEdit={editBoard}
              onPatch={(id, p) => editBoard((b) => ({ ...b, excerpts: b.excerpts.map((e) => (e.id === id ? { ...e, ...p } : e)) }))}
              onPatchGroup={(id, p) => editBoard((b) => ({ ...b, groups: b.groups.map((g) => (g.id === id ? { ...g, ...p } : g)) }))}
              onJump={jumpTo}
              onLinkStart={startLink}
              onOpenItem={(id) => nav.openItem(id, undefined, 'right')}
              onDropFiles={(f, at) => void addFiles(f, at)}
              onDropText={addText}
              onDropHtml={(h, t, at) => void addHtml(h, t, at)}
              onCopy={copyPicked}
              onDropItem={(id, at) => {
                const i = data.items.find((x) => x.id === id);
                if (i && id !== home.id) putCard(newCard({ kind: 'link', itemId: id, text: i.title }, at));
              }}
              onTap={(at) => {
                let id = '';
                flushSync(() => (id = addNote({ x: at.x - 12, y: at.y - 14 })));
                return id;
              }}
              onEmpty={dropEmpty}
              onMenu={(at, pos) => {
                if (tool === 'link' && pos) return pick('select');
                setMenu(menu?.kind === 'add' && !pos ? null : { kind: 'add', at, pos });
              }}
              onStopRecording={() => void stopRecording()}
              onInk={(next) => {
                if (inkLink.current && next.length > (S.current.home.wsInk?.length ?? 0)) return;
                change({ id: home.id, fn: () => ({ wsInk: next }) });
              }}
              onLive={() => lines.current?.update()}
              onClose={() => setWsOpen(false)}
            />
          </>
        )}
        <LinkLayer
          root={bodyEl}
          api={lines}
          links={links}
          threads={threads}
          docId={cur.id}
          homeId={home.id}
          selected={linkSel}
          canPick={tool === 'select'}
          onSelect={(id) => (setLinkSel(id), setCards([]))}
          onGo={goEnd}
          onPatch={(id, p) => editBoard((b) => ({ ...b, links: b.links.map((l) => (l.id === id ? { ...l, ...p } : l)) }))}
          onDelete={(id) => (setLinkSel(null), editBoard((b) => ({ ...b, links: b.links.filter((l) => l.id !== id) })))}
          labelOf={(n) => endLabel(n, excerpts, titleOf)}
        />
        {dock && (
          <Dock
            host={bodyEl}
            at={ui[DOCK_AT]}
            middle={wsOpen && !narrow ? (1 - wsShare) / 2 : 0.5}
            onMove={(at) => setUi(DOCK_AT, at)}
            keepOpen={tool === 'eraser' || tool === 'area' || tool === 'fold' || menu?.kind === 'fold'}
            main={
              <>
                {toolBtn('select')}
                {toolBtn('marker')}
                {toolBtn('pen')}
                {toolBtn('link')}
                <button className="tb-btn" data-pop-toggle title="Add a note, picture, recording, link or document" aria-label="Add something" onClick={(e) => setMenu(menu?.kind === 'add' ? null : { kind: 'add', at: e.currentTarget.getBoundingClientRect() })}>
                  <Icon name="plus" size={16} />
                </button>
              </>
            }
            extra={
              <>
                {toolBtn('eraser')}
                {toolBtn('area')}
                {squeezeBtn}
                {undoBtn}
                {redoBtn}
              </>
            }
            colors={swatches || cutModes}
          />
        )}
        {(pending || tool === 'fold' || tool === 'area' || tool === 'link') && !sel && (
          <div className={`pdf-hint ${tool === 'link' || (tool === 'area' && dock) ? 'for-link' : ''}`} role="status">
            {pending ? `From ${'card' in pending.end ? `“${cardTitle(excerpts.find((e) => 'card' in pending.end && e.id === pending.end.card) ?? newCard({ kind: 'note' }, { x: 0, y: 0 }), titleOf)}”` : `page ${pending.end.page}`}: now tap where the link leads` : tool === 'fold' ? 'Drag over the part to fold away' : tool === 'link' ? 'Tap what the link starts from' : drawCut ? 'Draw a line around a figure' : 'Drag a box around a figure'}
            <button onClick={() => pick(pending ? (pending.back === 'link' ? 'select' : pending.back) : 'select')}>{pending ? 'Cancel' : 'Done'}</button>
          </div>
        )}
      </div>
      {tour && active && (
        <Tour
          key={tour.n}
          host={viewEl}
          touch={touchy}
          dock={dock}
          tried={undoStack.current.length > tour.depth}
          now={{ marks: cur.marks?.length ?? 0, excerpts: excerpts.filter((e) => e.kind === 'excerpt').length, notes: excerpts.filter((e) => e.kind === 'note').length, links: links.length, cuts: excerpts.filter((e) => e.page && e.fileId).length + (sel?.area ? 1 : 0), folds: folds.length, dock: ui[DOCK_AT] ?? '' }}
          onEnd={endTour}
        />
      )}
      {help && active && <Help touch={touchy} onTour={startTour} onClose={() => setHelp(false)} />}
      {sel &&
        active &&
        createPortal(
          <div className={`excerpt-pop ${ghost ? 'held' : ''}`} style={popAt(sel.at, 310)} role="toolbar" aria-label={sel.area ? 'Cut-out' : 'Selected words'}>
            {!sel.area && (
              <span className="dots">
                {MARK_COLORS.map((c) => (
                  <button key={c} className="dot" style={{ background: c }} title="Highlight" aria-label={`Highlight ${c}`} onPointerDown={(e) => e.preventDefault()} onClick={(e) => (implode(e.currentTarget), setMarkerColor(c), addMark(sel, c, true))} />
                ))}
              </span>
            )}
            <button className="btn small primary drag" title="Put it on the workspace — tap, or drag it to its place" onPointerDown={(e) => dragOut(e, sel)}>
              <Icon name="columns" size={14} /> Excerpt
            </button>
            <button className="btn small" onPointerDown={(e) => e.preventDefault()} onClick={(e) => (implode(e.currentTarget), addComment_(sel))} title={`Comment  ${COMMENT_KEY}`}>
              <CommentGlyph size={14} /> <span className="lb">Comment</span>
            </button>
            {!sel.area && (
              <button className="btn small" onPointerDown={(e) => e.preventDefault()} onClick={(e) => openCardFromSelection() && implode(e.currentTarget)} title="Card from the selected text">
                <Icon name="cards" size={14} /> <span className="lb">Card</span>
              </button>
            )}
            {openCm && (
              <button className="btn small" onPointerDown={(e) => e.preventDefault()} onClick={(e) => (implode(e.currentTarget), addSpot(openCm, sel))} title={`Put the comment “${openCm.text.slice(0, 60)}” on this passage too`}>
                + Same comment
              </button>
            )}
            <button className="btn small" onPointerDown={(e) => e.preventDefault()} onClick={(e) => linkFrom(sel, e.currentTarget)} title="Link this to a card or another passage">
              <Icon name="link" size={14} /> <span className="lb">Link</span>
            </button>
            {sel.area && (
              <button className="btn small" title="Make cards: hide parts of this picture" onClick={() => void hideArea(sel)}>
                <Icon name="cards" size={14} /> <span className="lb">Hide parts</span>
              </button>
            )}
            {sel.area && (
              <button className="btn small" title="Copy as a picture (⌘C)" aria-label="Copy as a picture" onClick={() => void copyArea(sel)}>
                <Icon name="copy" size={14} />
              </button>
            )}
            {!sel.area && (
              <button
                className="btn small ask-sel"
                onPointerDown={(e) => e.preventDefault()}
                onClick={() => askAboutSelection({ text: sel.text, rect: sel.at, page: sel.page, itemId: cur.id, cm: { quote: tidyQuote(sel.text), page: sel.page, rects: sel.rects } })}
                title="Ask Claude about the selected words"
              >
                <ClaudeMark size={14} /> <span className="lb">Ask Claude</span>
              </button>
            )}
          </div>,
          document.body,
        )}
      {mark &&
        active &&
        createPortal(
          <div className={`excerpt-pop ${ghost ? 'held' : ''}`} style={popAt(markMenu!.at, 200)} role="toolbar" aria-label="Highlight">
            <span className="dots">
              {MARK_COLORS.map((c) => (
                <button key={c} className={`dot ${mark.color === c ? 'on' : ''}`} style={{ background: c }} aria-label={`Colour ${c}`} onClick={() => change({ id: cur.id, fn: (i) => ({ marks: i.marks?.map((m) => (m.id === mark.id ? { ...m, color: c } : m)) }) })} />
              ))}
            </span>
            {excerpts.some((e) => e.markId === mark.id) ? (
              <button className="btn small" onClick={() => (setMarkMenu(null), showCard(excerpts.find((e) => e.markId === mark.id)!.id))}>
                <Icon name="columns" size={14} /> Show its card
              </button>
            ) : (
              <button className="btn small primary drag" title="Put it on the workspace — tap, or drag it to its place" onPointerDown={(e) => dragOut(e, { ...mark, at: markMenu!.at }, { markId: mark.id, color: cardColorOf(mark.color) })}>
                <Icon name="columns" size={14} /> Excerpt
              </button>
            )}
            <button className="btn small" onClick={(e) => (implode(e.currentTarget), setMarkMenu(null), addComment_(mark))}>
              <CommentGlyph size={14} /> <span className="lb">Comment</span>
            </button>
            <button className="btn small" onClick={(e) => linkFrom(mark, e.currentTarget)}>
              <Icon name="link" size={14} /> <span className="lb">Link</span>
            </button>
            <button className="btn small" aria-label="Remove the highlight" title="Remove the highlight" onClick={(e) => (implode(e.currentTarget), setMarkMenu(null), change({ id: cur.id, fn: (i) => ({ marks: i.marks?.filter((m) => m.id !== mark.id) }) }))}>
              <Icon name="trash" size={14} />
            </button>
          </div>,
          document.body,
        )}
      {ghost &&
        createPortal(
          <div className="ws-ghost" ref={ghostEl} style={{ left: ghost.x, top: ghost.y, ['--tilt' as string]: `${ghost.tilt.toFixed(1)}deg`, ['--xc' as string]: cardColorOf(markerColor) } as CSSProperties}>
            {ghost.text.length > 120 ? `${ghost.text.slice(0, 120)}…` : ghost.text}
          </div>,
          document.body,
        )}
      {menu?.kind === 'add' && <AddMenu at={menu.at} hasCards={excerpts.length > 0} onClose={closeMenu} onPick={(w) => add(w, menu.at, menu.pos)} />}
      {menu?.kind === 'fold' && <FoldMenu at={menu.at} touch={touchy} folded={folds.length > 0} onClose={closeMenu} onAnnotations={onlyAnnotations} onSearch={(q) => void onlySearch(q)} onTool={() => pick('fold')} onUnfold={() => refold([])} />}
      {menu?.kind === 'web' && <WebPop at={menu.at} onClose={closeMenu} onPick={(url, title) => putCard(newCard({ kind: 'link', url, text: title }, menu.pos))} />}
      {menu?.kind === 'item' && <ItemPicker at={menu.at} title="Link to a document" filter={(i) => i.id !== home.id} onClose={closeMenu} onPick={(i) => putCard(newCard({ kind: 'link', itemId: i.id, text: i.title }, menu.pos))} />}
      {menu?.kind === 'pdf' && <ItemPicker at={menu.at} title="Read another PDF alongside" filter={(i) => i.kind === 'pdf' && !docs.some((d) => d.id === i.id)} onClose={closeMenu} onPick={(i) => addDoc(i.id)} />}
    </div>
  );
}
