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
import { LeftOff } from '../components/LeftOff';
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as RPointerEvent } from 'react';
import { createPortal, flushSync } from 'react-dom';
import { pdfjs } from '../lib/pdfjs';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import 'pdfjs-dist/web/pdf_viewer.css';
import type { Excerpt, InkStroke, Item, LinkEnd, NoteComment, PageRect, PdfMark, WsLink } from '../types';
import { useStore, useUi } from '../store';
import { ensureFile, fileUrl, uploadFile } from '../lib/api';
import { uid } from '../lib/ids';
import { Icon } from '../components/Icon';
import { pencilWasSeen, usePencilSeen, type InkOptions, type InkTool } from '../components/InkSurface';
import { usePinchZoom } from '../lib/pinch';
import { onPencil } from '../lib/pencil';
import { COMMENT_KEY, CommentGlyph, CommentSidebar, CommentsToggle, isCommentKey, newPdfComment, PageComments, rememberCommentPick } from '../components/Comments';
import { AskButton, AskRow, ClaudeMark, askAboutSelection } from '../components/AskClaude';
import { addComment, patchComment, shown, SHOW_KEY, RESOLVED_KEY, tidyQuote } from '../lib/comments';
import { findMatches, registerFindProvider, type ProviderMatch } from '../lib/find';
import {
  addLink,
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
  inRects,
  lineRects,
  LINK_COLORS,
  MARK_COLORS,
  removeCards,
  rowsOf,
  workspaceMarkdown,
  type Board,
  type Fold,
} from '../lib/pdfWorkspace';
import { cutOut, inPage, placeAt, searchRanges, spotY, TextPicker, type TextPos } from '../lib/pdfDom';
import { AUTO_EXCERPT, PDF_EVENT, PINCH_FOLD, THREADS, WS_SIZE, type PdfCommand, type PdfTool } from '../lib/pdfBus';
import { startRecording, tidyPicture, type Recording } from '../lib/recorder';
import { PdfPage, type PageOver } from '../components/pdf/PdfPage';
import { Workspace, type WsApi } from '../components/pdf/Workspace';
import { LinkLayer, type LiveLine } from '../components/pdf/LinkLayer';
import { AddMenu, FoldMenu, ItemPicker, WebPop, type AddWhat } from '../components/pdf/Menus';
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
/** the shared pdf.js worker can't open a PDF while it is still closing one */
let closing: Promise<unknown> = Promise.resolve();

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
  const [live, setLive] = useState<LiveLine | null>(null);
  /** the first end of a link, when it was tapped rather than dragged */
  const [pending, setPending] = useState<{ end: LinkEnd; back: PdfTool } | null>(null);
  const [menu, setMenu] = useState<{ kind: 'add' | 'item' | 'pdf' | 'web' | 'fold'; at: DOMRect } | null>(null);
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
  const lines = useRef<{ update: () => void } | null>(null);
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
      t = window.setTimeout(() => el.clientWidth > 0 && setWidth(avail()), 140);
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
  const addExcerpt = async (p: Picked, at?: { x: number; y: number }, extra: Partial<Excerpt> = {}): Promise<Excerpt | null> => {
    const from = S.current.docRef;
    clearPick();
    try {
      const pic: Partial<Excerpt> = p.area ? await cutFile(p) : {};
      const ratio = pic.ratio ?? 0;
      const c = newCard({ kind: 'excerpt', text: p.text, page: p.page, rects: p.rects, doc: from, color: cardColorOf(S.current.markerColor), ...pic, ...extra }, at, ratio ? CARD_W * ratio + 60 : 60 + Math.ceil(p.text.length / 34) * 18);
      putCard(c);
      return c;
    } catch (e) {
      toast(`Couldn’t cut that out: ${(e as Error).message}`);
      return null;
    }
  };
  const addNote = (at?: { x: number; y: number }, text = '') => putCard(newCard({ kind: 'note', text }, at));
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
    const same = (x: string) => x.replace(/\s+/g, '');
    if (s && same(s.text) === same(t)) return void addExcerpt(s, at);
    addNote(at, t.trim());
  };
  const addDoc = (id: string) => {
    if (id !== S.current.home.id && !S.current.home.wsDocs?.includes(id)) change({ id: S.current.home.id, fn: (i) => ({ wsDocs: [...(i.wsDocs ?? []).filter((x) => x !== id), id] }) });
    setCurId(id);
  };
  const record = async () => {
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
    if (r) await addFiles([await r.stop()]);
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
  const add = (w: AddWhat, at?: DOMRect) => {
    setWsOpen(true);
    const r = at ?? viewEl.current?.querySelector('.ws-toggle')?.getBoundingClientRect() ?? new DOMRect(200, 100);
    if (w === 'note') addNote();
    else if (w === 'file') void pickFiles('image/*,audio/*,video/*').then((f) => addFiles(f));
    else if (w === 'record') void record();
    else if (w === 'toNote') toNote();
    else setMenu({ kind: w, at: r });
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

  const addMark = (p: Picked, color: string) => {
    const m: PdfMark = { id: uid('m'), page: p.page, rects: p.rects, text: p.text, color, createdAt: Date.now() };
    const mark = { id: S.current.cur.id, fn: (i: Item) => ({ marks: [...(i.marks ?? []), m] }) };
    clearPick();
    if (S.current.ui[AUTO_EXCERPT] !== '1') return change(mark);
    const c = newCard({ kind: 'excerpt', text: p.text, page: p.page, rects: p.rects, doc: S.current.docRef, markId: m.id, color: cardColorOf(color) }, undefined, 60 + Math.ceil(p.text.length / 34) * 18);
    change(mark, board((b) => ({ ...b, excerpts: [...b.excerpts, c] })));
    showCard(c.id);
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
  const endSqueeze = () => {
    const s = squeeze.current, el = scroller.current;
    if (!s || !el) return;
    const shut = s.k < 0.6;
    const from = s.k, t0 = performance.now();
    const top = el.querySelector('.pdf-slice.sq')?.getBoundingClientRect().top ?? 0;
    const run = () => {
      const t = Math.min(1, (performance.now() - t0) / 170);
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
  const endAt = useCallback((x: number, y: number): LinkEnd | { canvas: { x: number; y: number } } | null => {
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
    return { doc: docRef, page: n, x: r4(px), y: r4(py), text: new TextPicker(pageEl).lineAt(x, y) || undefined };
  }, []);
  const join = (a: LinkEnd, to: LinkEnd | { canvas: { x: number; y: number } } | null) => {
    if (!to) return;
    const id = uid('l');
    if ('canvas' in to) {
      // let go on the empty canvas: a new note at the end of the line (a mind map grows this way)
      const c = newCard({ kind: 'note' }, { x: to.canvas.x - (('card' in a) ? CARD_W / 2 : 10), y: to.canvas.y - 12 });
      return putCard(c, (b) => addLink(b, { id, a, b: { card: c.id }, color: lineColor }));
    }
    const link: WsLink = { id, a, b: to, color: lineColor };
    if (addLink({ excerpts: [], groups: [], links: [] }, link).links.length) editBoard((b) => addLink(b, link));
  };
  /** drag a line from `from`; a tap instead remembers it and the next tap makes the link */
  const startLink = (from: LinkEnd, e: PointerEvent, back: PdfTool = S.current.tool) => {
    const id = e.pointerId, sx = e.clientX, sy = e.clientY;
    let moved = false;
    const mv = (ev: PointerEvent) => {
      if (ev.pointerId !== id) return;
      if (!moved && Math.hypot(ev.clientX - sx, ev.clientY - sy) < 8) return;
      moved = true;
      setLive({ from, to: [ev.clientX, ev.clientY], color: lineColor });
    };
    const end = (ev: PointerEvent) => {
      if (ev.pointerId !== id) return;
      window.removeEventListener('pointermove', mv);
      window.removeEventListener('pointerup', end);
      window.removeEventListener('pointercancel', end);
      setLive(null);
      if (ev.type === 'pointercancel') return;
      if (moved) return join(from, endAt(ev.clientX, ev.clientY));
      setPending({ end: from, back });
      setTool('link');
    };
    window.addEventListener('pointermove', mv);
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
  };
  /** "Link" in a menu: this passage is one end, the next tap the other */
  const linkFrom = (p: { page: number; rects: PageRect[]; text: string }) => {
    setPending({ end: { doc: docRef, page: p.page, x: p.rects[0]?.[0] ?? 0.5, y: p.rects[0]?.[1] ?? 0, rects: p.rects, text: p.text || undefined }, back: tool === 'link' ? 'select' : tool });
    setTool('link');
    setMarkMenu(null);
    clearPick();
    if (!S.current.wsOpen) setWsOpen(true);
  };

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

  const gesture = useRef<(e: PointerEvent) => void>(() => undefined);
  gesture.current = (e) => {
    front = me.current;
    const target = e.target as Element;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (target.closest('button, input, textarea, a, .lnk-layer, .cm-block, .excerpt-pop, .cm-side, .ws-head')) return;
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
        return own(() => undefined, (_m, x, y, cancelled) => {
          if (cancelled) return;
          setPending(null);
          setTool(p.back === 'link' ? 'link' : p.back);
          join(p.end, endAt(x, y));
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
      const mv = (ev: PointerEvent) => ev.pointerId === id && setLive(!inWs && side(ev.clientX, ev.clientY) ? { from: a, to: [ev.clientX, ev.clientY], color: penColor } : inWs && !side(ev.clientX, ev.clientY) ? { from: a, to: [ev.clientX, ev.clientY], color: penColor } : null);
      const up = (ev: PointerEvent) => {
        if (ev.pointerId !== id) return;
        window.removeEventListener('pointermove', mv, true);
        window.removeEventListener('pointerup', up, true);
        window.removeEventListener('pointercancel', up, true);
        setLive(null);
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
          const b = pageEl.getBoundingClientRect();
          setSel({ text: '', page: n, rects: [r], area: true, at: new DOMRect(b.left + r[0] * b.width, b.top + r[1] * b.height, r[2] * b.width, r[3] * b.height) });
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
          if (f[1] - f[0] > 0.02) refold([...S.current.folds, f], f[0] - 0.001 > 0 ? f[0] - 0.001 : f[1] + 0.001);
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
  const [ghost, setGhost] = useState<{ x: number; y: number; text: string } | null>(null);
  const dragOut = (e: RPointerEvent, p: Picked, extra: Partial<Excerpt> = {}) => {
    e.preventDefault();
    const id = e.pointerId, x0 = e.clientX, y0 = e.clientY;
    let moved = false;
    const mv = (ev: PointerEvent) => {
      if (ev.pointerId !== id || (!moved && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 6)) return;
      if (!moved) setWsOpen(true);
      moved = true;
      setGhost({ x: ev.clientX, y: ev.clientY, text: p.text || 'Cut-out' });
    };
    const end = (ev: PointerEvent) => {
      if (ev.pointerId !== id) return;
      window.removeEventListener('pointermove', mv);
      window.removeEventListener('pointerup', end);
      window.removeEventListener('pointercancel', end);
      setGhost(null);
      if (ev.type === 'pointercancel') return;
      setMarkMenu(null);
      if (!moved) return void addExcerpt(p, undefined, extra);
      const over = document.elementFromPoint(ev.clientX, ev.clientY)?.closest('.ws-scroll');
      if (over && wsApi.current) {
        const w = wsApi.current.toWorld(ev.clientX, ev.clientY);
        void addExcerpt(p, { x: w.x - CARD_W / 2, y: w.y - 16 }, extra);
      }
    };
    window.addEventListener('pointermove', mv);
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
  };

  /* ---------------------------------------------------------------- keys, Pencil, ⌘K */
  const pick = (t: PdfTool) => {
    setTool(t);
    setPending(null);
    clearPick();
  };
  const act = useRef({ key: (_e: KeyboardEvent) => undefined as void, cmd: (_c: PdfCommand) => undefined as void, paste: (_e: ClipboardEvent) => undefined as void, pencil: (_a: string) => undefined as void });
  const lastTool = useRef<PdfTool>('select');
  act.current = {
    key: (e) => {
      if (!isFront()) return;
      if (isCommentKey(e) && sel) return e.preventDefault(), addComment_(sel);
      if ((e.target as HTMLElement).closest('input,textarea,select,[contenteditable]')) return;
      const k = e.key.toLowerCase();
      if ((e.metaKey || e.ctrlKey) && k === 'z') return e.preventDefault(), e.shiftKey ? redo() : undo();
      if (e.metaKey || e.ctrlKey || e.altKey || document.querySelector('.fp-pop, [role="dialog"][aria-modal="true"]')) return;
      const t = ({ v: 'select', m: 'marker', p: 'pen', e: 'eraser', x: 'area', l: 'link' } as Record<string, PdfTool>)[k];
      if (t) return e.preventDefault(), pick(t);
      if (e.key === 'Escape' && (tool !== 'select' || pending || sel || linkSel || cards.length)) return e.preventDefault(), pick('select'), setLinkSel(null), setCards([]);
      if (e.key === 'Backspace' || e.key === 'Delete') {
        if (linkSel) return e.preventDefault(), editBoard((b) => ({ ...b, links: b.links.filter((l) => l.id !== linkSel) })), setLinkSel(null);
        if (cards.length) return e.preventDefault(), editBoard((b) => removeCards(b, cards)), setCards([]);
      }
    },
    cmd: (c) => {
      if (!isFront()) return;
      if (c.cmd === 'tool') pick(c.tool);
      else if (c.cmd === 'workspace') setWsOpen((o) => !o);
      else if (c.cmd === 'annotations') onlyAnnotations();
      else if (c.cmd === 'unfold') refold([]);
      else if (c.cmd === 'add') add(c.what);
      else if (c.cmd === 'addDoc') add('pdf');
      else if (c.cmd === 'toNote') toNote();
    },
    paste: (e) => {
      if (!isFront() || !wsOpen || (e.target as HTMLElement).closest?.('input,textarea,[contenteditable]')) return;
      const files = Array.from(e.clipboardData?.files ?? []);
      const t = e.clipboardData?.getData('text/plain') ?? '';
      if (!files.length && !t.trim()) return;
      e.preventDefault();
      if (files.length) void addFiles(files);
      else addText(t);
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
    const off = onPencil((e) => act.current.pencil(e.action));
    window.addEventListener('keydown', key);
    window.addEventListener(PDF_EVENT, cmd);
    window.addEventListener('paste', paste);
    return () => {
      off();
      window.removeEventListener('keydown', key);
      window.removeEventListener(PDF_EVENT, cmd);
      window.removeEventListener('paste', paste);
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
  const TOOLS: [PdfTool, string, string][] = [
    ['select', 'hand', 'Read and select text (V) — the Apple Pencil still draws'],
    ['marker', 'marker', 'Highlighter: marks the words you drag over (M)'],
    ['pen', 'pen', 'Pen (P) — a line from the PDF to a card links them'],
    ['eraser', 'eraser', 'Eraser: drag over strokes (E)'],
    ['area', 'scissors', 'Cut out a figure or area (X)'],
    ['link', 'link', 'Link: drag from anything to anything (L)'],
  ];

  return (
    <div data-ask-item={cur.id} ref={viewEl} className={`pdf-view tool-${tool} ${wsOpen ? 'with-ws' : ''}`}>
      <div className="view-toolbar">
        <div className="tb-group">
          {TOOLS.map(([t, icon, label]) => (
            <button key={t} className={`tb-btn ${tool === t ? 'on' : ''}`} title={label} aria-label={label.split(/[:(—]/)[0].trim()} aria-pressed={tool === t} onClick={() => pick(t)}>
              <Icon name={icon} size={16} />
            </button>
          ))}
          {(tool === 'pen' || tool === 'marker' || (tool === 'select' && pencil)) && (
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
          )}
          <button className="tb-btn" title="Undo (⌘Z)" aria-label="Undo" onClick={undo}>
            <Icon name="undo" size={16} />
          </button>
        </div>
        <div className="tb-group">
          <button data-pop-toggle className={`tb-btn ${folds.length || tool === 'fold' ? 'on' : ''}`} title="Squeeze the PDF: fold parts away, show only what you marked" aria-label="Squeeze the PDF" onClick={(e) => setMenu(menu?.kind === 'fold' ? null : { kind: 'fold', at: e.currentTarget.getBoundingClientRect() })}>
            <Icon name="squeeze" size={16} />
          </button>
          <button className="tb-btn" aria-label="Zoom out" onClick={() => setZoom((z) => Math.max(0.5, +(z - 0.15).toFixed(2)))}>
            <Icon name="zoomOut" size={16} />
          </button>
          <span className="tb-text">{Math.round(zoom * 100)}%</span>
          <button className="tb-btn" aria-label="Zoom in" onClick={() => setZoom((z) => Math.min(4, +(z + 0.15).toFixed(2)))}>
            <Icon name="zoomIn" size={16} />
          </button>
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
          <AskButton target={{ kind: 'item', id: cur.id }} page={page} label="Ask Claude about this PDF" />
          <CommentsToggle item={cur} />
          <button className={`tb-btn ws-toggle ${wsOpen ? 'on' : ''}`} title="Workspace: excerpts, notes and links beside the PDF" aria-label="Workspace" onClick={() => setWsOpen((o) => !o)}>
            <Icon name="columns" size={16} />
            {excerpts.length > 0 && <span className="ws-count">{excerpts.length}</span>}
          </button>
        </div>
      </div>
      <AskRow target={{ kind: 'item', id: cur.id }} />
      <div className={`pdf-body ${narrow ? 'narrow' : ''}`} ref={bodyEl}>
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
          <div className="pdf-scroll" ref={scrollPane} onScroll={onScroll}>
            {error && <div className="view-empty">Couldn't open this PDF: {error}</div>}
            {/* a folded PDF has no reliable place to remember */}
            <LeftOff key={cur.id} item={cur} pane={doc && sizes.length && !folds.length && !sq ? scrollEl : null} mode={{ kind: 'pages', sel: '.pdf-page' }} active={active} />
            <div
              className="pdf-pages"
              ref={pagesEl}
              onClick={(e) => {
                const p = (e.target as Element).closest<HTMLElement>('.pdf-page');
                if (p && tool === 'select' && !e.altKey && (window.getSelection()?.isCollapsed ?? true)) tapPage(p, e.clientX, e.clientY);
              }}
            >
              {doc &&
                rows.map((r) =>
                  r.kind === 'fold' ? (
                    <button key={r.key} className="pdf-fold" data-from={r.from} data-to={r.to} style={{ width: (sizes[Math.min(sizes.length - 1, Math.floor(r.from))]?.w ?? baseW) * scale }} onClick={() => refold(folds.filter(([a]) => Math.abs(a - r.from) > 0.001), r.from > 0 ? r.from : r.to)} title="Show this part again">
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
              onDropItem={(id, at) => {
                const i = data.items.find((x) => x.id === id);
                if (i && id !== home.id) putCard(newCard({ kind: 'link', itemId: id, text: i.title }, at));
              }}
              onAdd={(_, at) => addNote({ x: at.x - 12, y: at.y - 12 })}
              onMenu={(at) => setMenu(menu?.kind === 'add' ? null : { kind: 'add', at })}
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
          live={live}
          selected={linkSel}
          canPick={tool === 'select'}
          onSelect={(id) => (setLinkSel(id), setCards([]))}
          onGo={goEnd}
          onPatch={(id, p) => editBoard((b) => ({ ...b, links: b.links.map((l) => (l.id === id ? { ...l, ...p } : l)) }))}
          onDelete={(id) => (setLinkSel(null), editBoard((b) => ({ ...b, links: b.links.filter((l) => l.id !== id) })))}
          labelOf={(n) => endLabel(n, excerpts, titleOf)}
        />
        {(pending || tool === 'fold' || tool === 'area') && !sel && (
          <div className="pdf-hint" role="status">
            {pending ? `From ${'card' in pending.end ? `“${cardTitle(excerpts.find((e) => 'card' in pending.end && e.id === pending.end.card) ?? newCard({ kind: 'note' }, { x: 0, y: 0 }), titleOf)}”` : `page ${pending.end.page}`}: now tap where the link leads` : tool === 'fold' ? 'Drag over the part to fold away' : 'Drag a box around a figure'}
            <button onClick={() => pick(pending ? (pending.back === 'link' ? 'select' : pending.back) : 'select')}>{pending ? 'Cancel' : 'Done'}</button>
          </div>
        )}
      </div>
      {sel &&
        active &&
        createPortal(
          <div className="excerpt-pop" style={popAt(sel.at, 230)} role="toolbar" aria-label={sel.area ? 'Cut-out' : 'Selected words'}>
            {!sel.area && (
              <span className="dots">
                {MARK_COLORS.map((c) => (
                  <button key={c} className="dot" style={{ background: c }} title="Highlight" aria-label={`Highlight ${c}`} onPointerDown={(e) => e.preventDefault()} onClick={() => (setMarkerColor(c), addMark(sel, c))} />
                ))}
              </span>
            )}
            <button className="btn small primary drag" title="Put it on the workspace — tap, or drag it to its place" onPointerDown={(e) => dragOut(e, sel)}>
              <Icon name="columns" size={14} /> Excerpt
            </button>
            <button className="btn small" onPointerDown={(e) => e.preventDefault()} onClick={() => addComment_(sel)} title={`Comment  ${COMMENT_KEY}`}>
              <CommentGlyph size={14} /> <span className="lb">Comment</span>
            </button>
            {openCm && (
              <button className="btn small" onPointerDown={(e) => e.preventDefault()} onClick={() => addSpot(openCm, sel)} title={`Put the comment “${openCm.text.slice(0, 60)}” on this passage too`}>
                + Same comment
              </button>
            )}
            <button className="btn small" onPointerDown={(e) => e.preventDefault()} onClick={() => linkFrom(sel)} title="Link this to a card or another passage">
              <Icon name="link" size={14} /> <span className="lb">Link</span>
            </button>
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
          <div className="excerpt-pop" style={popAt(markMenu!.at, 200)} role="toolbar" aria-label="Highlight">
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
            <button className="btn small" onClick={() => (setMarkMenu(null), addComment_(mark))}>
              <CommentGlyph size={14} /> <span className="lb">Comment</span>
            </button>
            <button className="btn small" onClick={() => linkFrom(mark)}>
              <Icon name="link" size={14} /> <span className="lb">Link</span>
            </button>
            <button className="btn small" aria-label="Remove the highlight" title="Remove the highlight" onClick={() => (setMarkMenu(null), change({ id: cur.id, fn: (i) => ({ marks: i.marks?.filter((m) => m.id !== mark.id) }) }))}>
              <Icon name="trash" size={14} />
            </button>
          </div>,
          document.body,
        )}
      {ghost &&
        createPortal(
          <div className="ws-ghost" style={{ left: ghost.x, top: ghost.y, ['--xc' as string]: cardColorOf(markerColor) } as CSSProperties}>
            {ghost.text.length > 120 ? `${ghost.text.slice(0, 120)}…` : ghost.text}
          </div>,
          document.body,
        )}
      {menu?.kind === 'add' && <AddMenu at={menu.at} hasCards={excerpts.length > 0} onClose={() => setMenu(null)} onPick={(w) => add(w, menu.at)} />}
      {menu?.kind === 'fold' && <FoldMenu at={menu.at} touch={pencil || matchMedia('(pointer: coarse)').matches} folded={folds.length > 0} onClose={() => setMenu(null)} onAnnotations={onlyAnnotations} onSearch={(q) => void onlySearch(q)} onTool={() => pick('fold')} onUnfold={() => refold([])} />}
      {menu?.kind === 'web' && <WebPop at={menu.at} onClose={() => setMenu(null)} onPick={(url, title) => putCard(newCard({ kind: 'link', url, text: title }))} />}
      {menu?.kind === 'item' && <ItemPicker at={menu.at} title="Link to a document" filter={(i) => i.id !== home.id} onClose={() => setMenu(null)} onPick={(i) => putCard(newCard({ kind: 'link', itemId: i.id, text: i.title }))} />}
      {menu?.kind === 'pdf' && <ItemPicker at={menu.at} title="Read another PDF alongside" filter={(i) => i.kind === 'pdf' && !docs.some((d) => d.id === i.id)} onClose={() => setMenu(null)} onPick={(i) => addDoc(i.id)} />}
    </div>
  );
}
