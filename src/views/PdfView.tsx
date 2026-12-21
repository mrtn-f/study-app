/*
 * PDF reader (pdf.js): continuous pages fitted to the window width, selectable text, and ink on top — pen and marker
 * (pressure-aware; the Apple Pencil always draws, fingers scroll once a Pencil was used: components/InkSurface.tsx),
 * an eraser you drag over strokes, undo. Ink is stored per page in item.ink in page coordinates (0..1), so it stays in
 * place at any zoom. The reading position (item.page) is saved for "Continue". Pinch (two fingers, or ⌃ / trackpad
 * pinch on the Mac) zooms.
 *
 * Workspace (LiquidText-style, item.excerpts): select text → "Excerpt" (or drag the selection onto the workspace)
 * pulls it out as a card on a free canvas beside the PDF; the passage stays marked in the PDF. Tapping a card jumps to
 * its passage (it flashes), tapping the mark in the PDF shows its card. Cards can be moved freely, get your own note,
 * and free notes can be added between them.
 */
import { LeftOff } from '../components/LeftOff';
import { forwardRef, useCallback, useEffect, useRef, useState, type CSSProperties, type PointerEvent as RPointerEvent } from 'react';
import { pdfjs } from '../lib/pdfjs';
import type { PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist';
import 'pdfjs-dist/web/pdf_viewer.css';
import type { Excerpt, InkStroke, Item, NoteComment } from '../types';
import { useStore, useUi } from '../store';
import { ensureFile, fileUrl } from '../lib/api';
import { uid } from '../lib/ids';
import { Icon } from '../components/Icon';
import { InkSurface, type InkTool } from '../components/InkSurface';
import { usePinchZoom } from '../lib/pinch';
import { COMMENT_KEY, CommentGlyph, CommentSidebar, CommentsToggle, isCommentKey, newPdfComment, PageComments, rememberCommentPick } from '../components/Comments';
import { AskButton, AskRow, ClaudeMark, askAboutSelection } from '../components/AskClaude';
import { addComment, shown, SHOW_KEY, RESOLVED_KEY, tidyQuote } from '../lib/comments';
import { findMatches, registerFindProvider, type ProviderMatch } from '../lib/find';


type Tool = 'select' | 'pen' | 'marker' | 'eraser';
const PEN_COLORS = ['#1f2340', '#d6453d', '#2f6fdb', '#2b9a66'];
const MARKER_COLORS = ['#ffe14d', '#7ef0a8', '#7cc8ff', '#ff9ccf'];
const EXCERPT_COLORS = ['#ffe9a8', '#c9f2d6', '#cfe6ff', '#ffd6e8', '#e4dcff'];
const WS_W = 1400;
const WS_H = 2400;

type Snapshot = Pick<Item, 'ink' | 'excerpts'>;

export function PdfView({ item, anchor, nonce, active }: { item: Item; anchor?: string; nonce?: number; active: boolean }) {
  const { update } = useStore();
  const { ui, setUi } = useUi();
  const [doc, setDoc] = useState<PDFDocumentProxy | null>(null);
  const [error, setError] = useState('');
  const [sizes, setSizes] = useState<{ w: number; h: number }[]>([]);
  const [width, setWidth] = useState(800);
  const [zoom, setZoom] = useState(1);
  const [tool, setTool] = useState<Tool>('select');
  const [penColor, setPenColor] = useState(PEN_COLORS[0]);
  const [markerColor, setMarkerColor] = useState(MARKER_COLORS[0]);
  const [page, setPage] = useState(item.page ?? 1);
  const [wsOpen, setWsOpen] = useState(() => (item.excerpts?.length ?? 0) > 0);
  const [flash, setFlash] = useState<{ id: string; n: number } | null>(null);
  const [focusCard, setFocusCard] = useState<{ id: string; n: number } | null>(null);
  const [sel, setSel] = useState<{ text: string; page: number; rects: Excerpt['rects']; at: DOMRect } | null>(null);
  const scroller = useRef<HTMLDivElement | null>(null);
  const [scrollEl, setScrollEl] = useState<HTMLDivElement | null>(null);
  const scrollPane = useCallback((el: HTMLDivElement | null) => {
    scroller.current = el;
    setScrollEl(el);
  }, []);
  const pagesEl = useRef<HTMLDivElement>(null);
  const undoStack = useRef<Snapshot[]>([]);
  const itemRef = useRef(item);
  itemRef.current = item;

  useEffect(() => {
    if (!item.fileId) return;
    let cancelled = false;
    let task: ReturnType<typeof pdfjs.getDocument> | null = null;
    void ensureFile(item.fileId).then((here) => {
      if (cancelled) return;
      if (!here) return setError('the file is only in the cloud and couldn’t be downloaded (no connection?). It opens as soon as the connection is back.');
      task = pdfjs.getDocument({ url: fileUrl(item.fileId!) });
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
          if (item.pages !== d.numPages) update((x) => ({ ...x, items: x.items.map((i) => (i.id === item.id ? { ...i, pages: d.numPages } : i)) }));
        })
        .catch((e: Error) => !cancelled && setError(e.message));
    });
    return () => {
      cancelled = true;
      void task?.destroy();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [item.fileId]);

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

  const scrollToPage = useCallback((n: number, smooth = true, y = 0) => {
    const el = scroller.current?.querySelector<HTMLElement>(`[data-page="${n}"]`);
    if (el && scroller.current) scroller.current.scrollTo({ top: el.offsetTop - 16 + y * el.offsetHeight - (y ? scroller.current.clientHeight / 3 : 0), behavior: smooth ? 'smooth' : 'auto' });
  }, []);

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
      pageEl: (n) => el.querySelector<HTMLElement>(`[data-page="${n}"]`),
      reveal: (n) => scrollToPage(n, false),
    });
  }, [doc, scrollToPage]);

  // open at the saved page, or at the asked one (card source "p12")
  useEffect(() => {
    if (!doc) return;
    const m = /^p(\d+)$/.exec(anchor ?? '');
    const target = m ? Number(m[1]) : item.page ?? 1;
    requestAnimationFrame(() => scrollToPage(target, false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc, nonce]);

  // current page from the scroll position → saved (debounced)
  const onScroll = () => {
    const el = scroller.current;
    if (!el) return;
    setSel(null);
    const mid = el.scrollTop + el.clientHeight / 3;
    const pages = Array.from(el.querySelectorAll<HTMLElement>('[data-page]'));
    const cur = pages.find((p) => p.offsetTop + p.offsetHeight > mid);
    const n = Number(cur?.dataset.page ?? 1);
    if (n !== page) setPage(n);
  };
  useEffect(() => {
    if (!doc || page === item.page) return;
    const t = window.setTimeout(() => update((x) => ({ ...x, items: x.items.map((i) => (i.id === item.id ? { ...i, page, lastOpenedAt: Date.now() } : i)) })), 800);
    return () => window.clearTimeout(t);
  }, [page, doc, item.id, item.page, update]);

  /* ---------------------------------------------------------------- changes (all undoable) */
  const change = (fn: (i: Item) => Snapshot) => {
    const cur = itemRef.current;
    undoStack.current.push({ ink: cur.ink, excerpts: cur.excerpts });
    if (undoStack.current.length > 100) undoStack.current.shift();
    update((x) => ({ ...x, items: x.items.map((i) => (i.id === item.id ? { ...i, ...fn(i), updatedAt: Date.now() } : i)) }));
  };
  const addStroke = (pageNo: number, stroke: InkStroke) => change((i) => ({ ink: { ...(i.ink ?? {}), [pageNo]: [...(i.ink?.[pageNo] ?? []), stroke] } }));
  const eraseStrokes = (pageNo: number, idx: number[]) => change((i) => ({ ink: { ...(i.ink ?? {}), [pageNo]: (i.ink?.[pageNo] ?? []).filter((_, j) => !idx.includes(j)) } }));
  const setExcerpts = (fn: (list: Excerpt[]) => Excerpt[]) => change((i) => ({ excerpts: fn(i.excerpts ?? []) }));
  /** moving a card or typing in it is not worth an undo step of its own */
  const editExcerpt = (id: string, patch: Partial<Excerpt>) =>
    update((d) => ({ ...d, items: d.items.map((i) => (i.id === item.id ? { ...i, excerpts: (i.excerpts ?? []).map((e) => (e.id === id ? { ...e, ...patch } : e)) } : i)) }));
  const moveExcerpt = (id: string, x: number, y: number) => editExcerpt(id, { x, y });
  const undo = () => {
    const last = undoStack.current.pop();
    if (!last) return;
    update((x) => ({ ...x, items: x.items.map((i) => (i.id === item.id ? { ...i, ink: last.ink, excerpts: last.excerpts } : i)) }));
  };

  useEffect(() => {
    if (!active) return;
    const key = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest('input,textarea,[contenteditable]')) return;
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && e.key === 'z') {
        e.preventDefault();
        undo();
      }
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  });

  /* ---------------------------------------------------------------- text selection → excerpt */
  const readSelection = useCallback(() => {
    const s = window.getSelection();
    if (!s || s.isCollapsed || !s.rangeCount) return null;
    const range = s.getRangeAt(0);
    const host = (range.commonAncestorContainer instanceof Element ? range.commonAncestorContainer : range.commonAncestorContainer.parentElement)?.closest<HTMLElement>('.pdf-page');
    if (!host || !scroller.current?.contains(host)) return null;
    const text = s.toString().replace(/\s+/g, ' ').trim();
    if (!text) return null;
    const box = host.getBoundingClientRect();
    const rects = Array.from(range.getClientRects())
      .filter((r) => r.width > 1 && r.height > 1)
      .map((r) => [(r.left - box.left) / box.width, (r.top - box.top) / box.height, r.width / box.width, r.height / box.height] as [number, number, number, number])
      .slice(0, 40);
    return { text, page: Number(host.dataset.page), rects, at: range.getBoundingClientRect() };
  }, []);
  useEffect(() => {
    const f = () => setSel(tool === 'select' ? readSelection() : null);
    document.addEventListener('selectionchange', f);
    return () => document.removeEventListener('selectionchange', f);
  }, [tool, readSelection]);

  const wsRef = useRef<HTMLDivElement>(null);
  const addExcerpt = (s: { text: string; page?: number; rects?: Excerpt['rects'] }, at?: { x: number; y: number }) => {
    const list = itemRef.current.excerpts ?? [];
    const ws = wsRef.current;
    // without a drop point: below the lowest card in the visible part of the canvas
    const x = at?.x ?? (ws ? ws.scrollLeft + 24 : 24);
    const visible = list.filter((e) => !ws || (e.y >= ws.scrollTop - 40 && e.y < ws.scrollTop + ws.clientHeight));
    const y = at?.y ?? Math.max(ws ? ws.scrollTop + 24 : 24, ...visible.map((e) => e.y + 120));
    const e: Excerpt = { id: uid('x'), kind: 'excerpt', text: s.text, page: s.page, rects: s.rects, x, y: Math.min(y, WS_H - 140), color: EXCERPT_COLORS[list.length % EXCERPT_COLORS.length], createdAt: Date.now() };
    setExcerpts((l) => [...l, e]);
    setWsOpen(true);
    setSel(null);
    window.getSelection()?.removeAllRanges();
    setFocusCard({ id: e.id, n: Date.now() });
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
  const addComment_ = (s: { text: string; page: number; rects: Excerpt['rects'] }) => {
    const c = newPdfComment({ ...s, rects: s.rects ?? [] });
    update((d) => addComment(d, itemRef.current.id, c));
    if (!shown(ui)) setUi(SHOW_KEY, '1');
    if (ui[RESOLVED_KEY] === '1') setUi(RESOLVED_KEY, '0');
    setCmFresh(c.id);
    setCmActive(c.id);
    setSel(null);
    window.getSelection()?.removeAllRanges();
  };
  // ⌥⌘C: comment on the selected text
  const selRef = useRef(sel);
  selRef.current = sel;
  useEffect(() => {
    if (!active) return;
    const key = (e: KeyboardEvent) => {
      if (!isCommentKey(e) || !selRef.current) return;
      e.preventDefault();
      addComment_(selRef.current);
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  });
  // ⌘K "Comment on the selection" after the search box took the focus (and the selection)
  useEffect(() => {
    if (!sel) return;
    const snap = sel;
    rememberCommentPick(
      () => (addComment_(snap), true),
      () => !!scroller.current?.isConnected,
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sel]);
  const cmQuiet = (id: string) => !shown(ui) || !!item.comments?.find((c) => c.id === id)?.hoverOnly;
  const cmLit = cmHover ?? (cmActive && !cmQuiet(cmActive) ? cmActive : null);
  const cmOn = shown(ui);

  const jumpTo = (e: Excerpt) => {
    if (!e.page) return;
    scrollToPage(e.page, true, e.rects?.[0]?.[1] ?? 0);
    setFlash({ id: e.id, n: Date.now() });
  };

  /* ---------------------------------------------------------------- pinch zoom */
  usePinchZoom(scroller, pagesEl, zoom, setZoom, [doc]);

  if (!item.fileId) return <div className="view-empty">This PDF has no file.</div>;

  const inkTool: InkTool = tool === 'select' ? 'none' : tool;
  const excerpts = item.excerpts ?? [];

  return (
    <div data-ask-item={item.id} className={`pdf-view tool-${tool} ${wsOpen ? 'with-ws' : ''}`}>
      <div className="view-toolbar">
        <div className="tb-group">
          {(
            [
              ['select', 'hand', 'Select text (the Apple Pencil still draws)'],
              ['pen', 'pen', 'Pen'],
              ['marker', 'marker', 'Marker'],
              ['eraser', 'eraser', 'Eraser (drag over strokes)'],
            ] as const
          ).map(([t, icon, label]) => (
            <button key={t} className={`tb-btn ${tool === t ? 'on' : ''}`} title={label} aria-label={label} onClick={() => setTool(t)}>
              <Icon name={icon} size={16} />
            </button>
          ))}
          {(tool === 'pen' || tool === 'marker' || tool === 'select') && (
            <span className="tb-swatches">
              {(tool === 'marker' ? MARKER_COLORS : PEN_COLORS).map((c) => (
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
          <AskButton target={{ kind: 'item', id: item.id }} page={page} label="Ask Claude about this PDF" />
          <CommentsToggle item={item} />
          <button className={`tb-btn ws-toggle ${wsOpen ? 'on' : ''}`} title="Workspace: excerpts and notes beside the PDF" aria-label="Workspace" onClick={() => setWsOpen((o) => !o)}>
            <Icon name="columns" size={16} />
            {excerpts.length > 0 && <span className="ws-count">{excerpts.length}</span>}
          </button>
        </div>
      </div>
      <AskRow target={{ kind: 'item', id: item.id }} />
      <div className="pdf-body">
        <div
          className="pdf-scroll"
          ref={scrollPane}
          onScroll={onScroll}
        >
          {error && <div className="view-empty">Couldn't open this PDF: {error}</div>}
          <LeftOff item={item} pane={doc && sizes.length ? scrollEl : null} mode={{ kind: 'pages', sel: '.pdf-page' }} active={active} />
          <div className="pdf-pages" ref={pagesEl}>
            {doc &&
              sizes.map((s, i) => (
                <PdfPage
                  key={i}
                  doc={doc}
                  n={i + 1}
                  w={s.w * scale}
                  h={s.h * scale}
                  scale={scale}
                  ink={item.ink?.[i + 1] ?? []}
                  tool={inkTool}
                  color={tool === 'marker' ? markerColor : penColor}
                  marks={excerpts.filter((e) => e.page === i + 1)}
                  cmarks={[...(item.comments ?? []), ...(item.deletedComments ?? []).filter((c) => c.id === cmFlash)].filter((c) => c.page === i + 1 && (c.id === cmFlash || c.id === cmLit || (cmOn && !c.resolved && !c.hoverOnly)))}
                  cmFlash={cmFlash}
                  cmLit={cmLit}
                  onCmark={(id) => setCmActive(id)}
                  flash={flash}
                  onStroke={(st) => addStroke(i + 1, st)}
                  onErase={(idx) => eraseStrokes(i + 1, idx)}
                  onMark={(e) => {
                    setWsOpen(true);
                    setFocusCard({ id: e.id, n: Date.now() });
                  }}
                />
              ))}
          </div>
          <PageComments item={item} host={scrollEl} active={cmActive} fresh={cmFresh} onActive={setCmActive} onHover={setCmHover} onFresh={setCmFresh} onFlash={flashCm} />
        </div>
        {sel && (
          <div className="excerpt-pop" style={{ left: Math.min(sel.at.left + sel.at.width / 2, window.innerWidth - 80), top: Math.min(sel.at.bottom + 10, window.innerHeight - 60) }}>
            <button
              className="btn small primary"
              onPointerDown={(e) => e.preventDefault()}
              onClick={() => addExcerpt(sel)}
              draggable
              onDragStart={(e) => e.dataTransfer.setData('text/plain', sel.text)}
            >
              <Icon name="columns" size={14} /> Excerpt
            </button>
            <button className="btn small" onPointerDown={(e) => e.preventDefault()} onClick={() => addComment_(sel)} title={`Comment  ${COMMENT_KEY}`}>
              <CommentGlyph size={14} /> Comment
            </button>
            <button
              className="btn small ask-sel"
              onPointerDown={(e) => e.preventDefault()}
              onClick={() => askAboutSelection({ text: sel.text, rect: sel.at, page: sel.page, itemId: item.id, cm: { quote: tidyQuote(sel.text), page: sel.page, rects: sel.rects ?? [] } })}
              title="Ask Claude about the selected words"
            >
              <ClaudeMark size={14} /> Ask Claude
            </button>
          </div>
        )}
        {ui['comments.side'] === '1' && <CommentSidebar item={item} />}
        {wsOpen && (
          <Workspace
            ref={wsRef}
            excerpts={excerpts}
            focus={focusCard}
            onDropText={(text, x, y) => {
              const s = readSelection();
              addExcerpt(s && s.text === text.replace(/\s+/g, ' ').trim() ? s : { text }, { x, y });
            }}
            onAddNote={(x, y) => setExcerpts((l) => [...l, { id: uid('x'), kind: 'note', text: '', x, y, color: '#ffffff', createdAt: Date.now() }])}
            onMove={moveExcerpt}
            onChange={editExcerpt}
            onDelete={(id) => setExcerpts((l) => l.filter((e) => e.id !== id))}
            onJump={jumpTo}
            onClose={() => setWsOpen(false)}
          />
        )}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ one page */
function PdfPage({
  doc,
  n,
  w,
  h,
  scale,
  ink,
  tool,
  color,
  marks,
  flash,
  onStroke,
  onErase,
  onMark,
  cmarks,
  cmLit,
  cmFlash,
  onCmark,
}: {
  cmFlash: string | null;
  cmarks: NoteComment[];
  cmLit: string | null;
  onCmark: (id: string) => void;
  doc: PDFDocumentProxy;
  n: number;
  w: number;
  h: number;
  scale: number;
  ink: InkStroke[];
  tool: InkTool;
  color: string;
  marks: Excerpt[];
  flash: { id: string; n: number } | null;
  onStroke: (s: InkStroke) => void;
  onErase: (idx: number[]) => void;
  onMark: (e: Excerpt) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const textLayer = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const io = new IntersectionObserver(([e]) => setVisible(e.isIntersecting), { rootMargin: '600px 0px' });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    if (!visible || !canvas.current) return;
    let cancelled = false;
    let task: ReturnType<PDFPageProxy['render']> | null = null;
    let text: pdfjs.TextLayer | null = null;
    void doc.getPage(n).then((page) => {
      if (cancelled || !canvas.current) return;
      // iPad / iPhone: cap the canvas size (Safari refuses canvases above ~16 million pixels)
      const vp = page.getViewport({ scale });
      const dpr = Math.min(window.devicePixelRatio || 1, Math.sqrt(16e6 / (vp.width * vp.height)));
      const c = canvas.current;
      c.width = Math.floor(vp.width * dpr);
      c.height = Math.floor(vp.height * dpr);
      c.style.width = `${vp.width}px`;
      c.style.height = `${vp.height}px`;
      task = page.render({ canvas: c, viewport: vp, transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined });
      task.promise.catch(() => undefined);
      if (textLayer.current) {
        textLayer.current.innerHTML = '';
        text = new pdfjs.TextLayer({ textContentSource: page.streamTextContent(), container: textLayer.current, viewport: vp });
        void text.render().catch(() => undefined);
      }
    });
    return () => {
      cancelled = true;
      task?.cancel();
      text?.cancel();
    };
  }, [visible, doc, n, scale]);

  return (
    <div className="pdf-page" data-page={n} data-zoom-anchor ref={box} style={{ width: w, height: h, ['--scale-factor' as string]: scale, ['--user-unit' as string]: 1 }}>
      <canvas ref={canvas} />
      <div className="xmarks" aria-hidden>
        {marks.map((m) =>
          (m.rects ?? []).map((r, i) => (
            <span
              key={m.id + i}
              className={`xmark ${flash?.id === m.id ? 'flash' : ''}`}
              data-n={flash?.id === m.id ? flash.n : undefined}
              style={{ left: `${r[0] * 100}%`, top: `${r[1] * 100}%`, width: `${r[2] * 100}%`, height: `${r[3] * 100}%`, ['--xc' as string]: m.color } as CSSProperties}
            />
          )),
        )}
      </div>
      <div className="cmarks" aria-hidden>
        {cmarks.map((m) =>
          (m.rects ?? []).map((r, i) => (
            <span key={m.id + i} className={`cmark ${cmLit === m.id ? 'on' : ''} ${cmFlash === m.id ? 'flash' : ''}`} style={{ left: `${r[0] * 100}%`, top: `${r[1] * 100}%`, width: `${r[2] * 100}%`, height: `${r[3] * 100}%` }} />
          )),
        )}
      </div>
      <div className="textLayer" ref={textLayer} />
      <InkSurface strokes={ink} ratio={h / w} tool={tool} color={color} onStroke={onStroke} onErase={onErase} />
      {marks.map((m) =>
        m.rects?.[0] ? (
          <button key={m.id} className="xmark-tab" style={{ top: `${m.rects[0][1] * 100}%`, ['--xc' as string]: m.color } as CSSProperties} onClick={() => onMark(m)} title="Show the excerpt" aria-label="Show the excerpt" />
        ) : null,
      )}
      {cmarks.map((m) =>
        m.rects?.[0] ? (
          <button key={m.id} className={`cmark-tab ${cmLit === m.id ? 'on' : ''}`} style={{ top: `${m.rects[0][1] * 100}%` }} onClick={() => onCmark(m.id)} title="Show the comment" aria-label="Show the comment" />
        ) : null,
      )}
      {!visible && <span className="pdf-page-no">{n}</span>}
    </div>
  );
}

/* ------------------------------------------------------------------ workspace */

const Workspace = forwardRef<
  HTMLDivElement,
  {
    excerpts: Excerpt[];
    focus: { id: string; n: number } | null;
    onDropText: (text: string, x: number, y: number) => void;
    onAddNote: (x: number, y: number) => void;
    onMove: (id: string, x: number, y: number) => void;
    onChange: (id: string, patch: Partial<Excerpt>) => void;
    onDelete: (id: string) => void;
    onJump: (e: Excerpt) => void;
    onClose: () => void;
  }
>(function Workspace({ excerpts, focus, onDropText, onAddNote, onMove, onChange, onDelete, onJump, onClose }, ref) {
  const canvasRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const [over, setOver] = useState(false);
  const [drag, setDrag] = useState<{ id: string; x: number; y: number } | null>(null);

  // show the card asked for (a mark in the PDF was tapped, or a new excerpt)
  useEffect(() => {
    if (!focus) return;
    const el = canvasRef.current?.querySelector<HTMLElement>(`[data-x="${focus.id}"]`);
    el?.scrollIntoView({ block: 'center', inline: 'center', behavior: 'smooth' });
    el?.classList.remove('pulse');
    void el?.offsetWidth;
    el?.classList.add('pulse');
  }, [focus]);

  const local = (cx: number, cy: number) => {
    const r = canvasRef.current!.getBoundingClientRect();
    return { x: Math.max(0, Math.min(WS_W - 220, cx - r.left)), y: Math.max(0, Math.min(WS_H - 80, cy - r.top)) };
  };
  const startDrag = (e: RPointerEvent, x: Excerpt) => {
    if ((e.target as HTMLElement).closest('textarea,button')) return;
    e.preventDefault();
    const sx = e.clientX, sy = e.clientY;
    let moved = false;
    const mv = (ev: PointerEvent) => {
      if (!moved && Math.hypot(ev.clientX - sx, ev.clientY - sy) < 6) return;
      moved = true;
      setDrag({ id: x.id, x: Math.max(0, Math.min(WS_W - 220, x.x + ev.clientX - sx)), y: Math.max(0, Math.min(WS_H - 80, x.y + ev.clientY - sy)) });
    };
    const upH = (ev: PointerEvent) => {
      window.removeEventListener('pointermove', mv);
      window.removeEventListener('pointerup', upH);
      window.removeEventListener('pointercancel', upH);
      setDrag(null);
      if (moved) onMove(x.id, Math.max(0, Math.min(WS_W - 220, x.x + ev.clientX - sx)), Math.max(0, Math.min(WS_H - 80, x.y + ev.clientY - sy)));
      else if (x.kind === 'excerpt') onJump(x);
    };
    window.addEventListener('pointermove', mv);
    window.addEventListener('pointerup', upH);
    window.addEventListener('pointercancel', upH);
  };

  return (
    <aside className="pdf-ws" aria-label="Workspace">
      <div className="ws-head">
        <b>Workspace</b>
        <span className="muted">{excerpts.length ? `${excerpts.filter((e) => e.kind === 'excerpt').length} excerpts` : 'Select text in the PDF → Excerpt'}</span>
        <span className="flex1" />
        <button
          className="tb-btn"
          title="Add a note"
          aria-label="Add a note"
          onClick={() => {
            const s = scrollRef.current;
            onAddNote((s?.scrollLeft ?? 0) + 30, (s?.scrollTop ?? 0) + 30);
          }}
        >
          <Icon name="plus" size={15} />
        </button>
        <button className="tb-btn" title="Close the workspace" aria-label="Close the workspace" onClick={onClose}>
          <Icon name="x" size={15} />
        </button>
      </div>
      <div
        className={`ws-scroll ${over ? 'over' : ''}`}
        ref={(el) => {
          scrollRef.current = el;
          if (typeof ref === 'function') ref(el);
          else if (ref) ref.current = el;
        }}
        onDragOver={(e) => {
          if (e.dataTransfer.types.includes('text/plain')) {
            e.preventDefault();
            setOver(true);
          }
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          setOver(false);
          const t = e.dataTransfer.getData('text/plain');
          if (!t.trim()) return;
          e.preventDefault();
          const p = local(e.clientX, e.clientY);
          onDropText(t, p.x, p.y);
        }}
        onDoubleClick={(e) => {
          if (e.target !== canvasRef.current) return;
          const p = local(e.clientX, e.clientY);
          onAddNote(p.x, p.y);
        }}
      >
        <div className="ws-canvas" ref={canvasRef} style={{ width: WS_W, height: WS_H }}>
          {excerpts.map((x) => {
            const pos = drag?.id === x.id ? drag : x;
            return (
              <div
                key={x.id}
                data-x={x.id}
                className={`ws-card ${x.kind} ${drag?.id === x.id ? 'dragging' : ''}`}
                style={{ left: pos.x, top: pos.y, ['--xc' as string]: x.color } as CSSProperties}
                onPointerDown={(e) => startDrag(e, x)}
              >
                {x.kind === 'excerpt' ? (
                  <>
                    <p className="ws-quote">{x.text}</p>
                    <textarea className="ws-note" placeholder="Your note…" value={x.note ?? ''} rows={x.note ? 2 : 1} onChange={(e) => onChange(x.id, { note: e.target.value })} />
                    <div className="ws-foot">
                      {x.page ? <span>p. {x.page} · tap to jump</span> : <span>dropped text</span>}
                      <button aria-label="Remove excerpt" onClick={() => onDelete(x.id)}>
                        <Icon name="x" size={12} />
                      </button>
                    </div>
                  </>
                ) : (
                  <>
                    <textarea className="ws-note free" autoFocus={!x.text} placeholder="Note…" value={x.text} rows={3} onChange={(e) => onChange(x.id, { text: e.target.value })} />
                    <div className="ws-foot">
                      <span>note</span>
                      <button aria-label="Remove note" onClick={() => onDelete(x.id)}>
                        <Icon name="x" size={12} />
                      </button>
                    </div>
                  </>
                )}
              </div>
            );
          })}
          {!excerpts.length && (
            <div className="ws-empty">
              <Icon name="columns" size={28} />
              <p>Select a passage in the PDF and tap <b>Excerpt</b> — or drag it here. Double-click / tap + for a note.</p>
            </div>
          )}
        </div>
      </div>
    </aside>
  );
});
