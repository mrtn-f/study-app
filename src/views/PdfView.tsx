/*
 * PDF reader (pdf.js): continuous pages fitted to the window width, selectable text, and ink on top — pen and marker
 * (pressure-aware, works with Apple Pencil / pen tablets), eraser, undo. Ink is stored per page in item.ink in page
 * coordinates (0..1), so it stays in place at any zoom. The reading position (item.page) is saved for "Continue".
 */
import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as RPointerEvent } from 'react';
import * as pdfjs from 'pdfjs-dist';
import type { PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import 'pdfjs-dist/web/pdf_viewer.css';
import type { InkStroke, Item } from '../types';
import { useStore } from '../store';
import { fileUrl } from '../lib/api';
import { Icon } from '../components/Icon';

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

type Tool = 'select' | 'pen' | 'marker' | 'eraser';
const PEN_COLORS = ['#1f2340', '#d6453d', '#2f6fdb', '#2b9a66'];
const MARKER_COLORS = ['#ffe14d', '#7ef0a8', '#7cc8ff', '#ff9ccf'];

export function PdfView({ item, anchor, nonce, active }: { item: Item; anchor?: string; nonce?: number; active: boolean }) {
  const { update } = useStore();
  const [doc, setDoc] = useState<PDFDocumentProxy | null>(null);
  const [error, setError] = useState('');
  const [sizes, setSizes] = useState<{ w: number; h: number }[]>([]);
  const [width, setWidth] = useState(800);
  const [zoom, setZoom] = useState(1);
  const [tool, setTool] = useState<Tool>('select');
  const [penColor, setPenColor] = useState(PEN_COLORS[0]);
  const [markerColor, setMarkerColor] = useState(MARKER_COLORS[0]);
  const [page, setPage] = useState(item.page ?? 1);
  const scroller = useRef<HTMLDivElement>(null);
  const history = useRef<{ page: string; stroke: InkStroke }[]>([]);

  useEffect(() => {
    if (!item.fileId) return;
    let cancelled = false;
    const task = pdfjs.getDocument({ url: fileUrl(item.fileId) });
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
    return () => {
      cancelled = true;
      void task.destroy();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [item.fileId]);

  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    // debounced: the hover navigator pushes this view aside frame by frame; re-render the pages once it settles
    let t = 0;
    const ro = new ResizeObserver(() => {
      window.clearTimeout(t);
      t = window.setTimeout(() => setWidth(el.clientWidth), 140);
    });
    ro.observe(el);
    setWidth(el.clientWidth);
    return () => {
      ro.disconnect();
      window.clearTimeout(t);
    };
  }, []);

  const baseW = sizes[0]?.w ?? 600;
  const scale = (Math.max(240, Math.min(width - 48, 1100)) / baseW) * zoom;

  const scrollToPage = useCallback((n: number, smooth = true) => {
    const el = scroller.current?.querySelector<HTMLElement>(`[data-page="${n}"]`);
    if (el && scroller.current) scroller.current.scrollTo({ top: el.offsetTop - 16, behavior: smooth ? 'smooth' : 'auto' });
  }, []);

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

  const addStroke = (pageNo: number, stroke: InkStroke) => {
    history.current.push({ page: String(pageNo), stroke });
    update((x) => ({
      ...x,
      items: x.items.map((i) => (i.id === item.id ? { ...i, ink: { ...(i.ink ?? {}), [pageNo]: [...(i.ink?.[pageNo] ?? []), stroke] } } : i)),
    }));
  };
  const removeStroke = (pageNo: number, idx: number) =>
    update((x) => ({
      ...x,
      items: x.items.map((i) => (i.id === item.id ? { ...i, ink: { ...(i.ink ?? {}), [pageNo]: (i.ink?.[pageNo] ?? []).filter((_, j) => j !== idx) } } : i)),
    }));
  const undo = () => {
    const last = history.current.pop();
    if (!last) return;
    update((x) => ({
      ...x,
      items: x.items.map((i) => (i.id === item.id ? { ...i, ink: { ...(i.ink ?? {}), [last.page]: (i.ink?.[last.page] ?? []).filter((s) => s !== last.stroke) } } : i)),
    }));
  };

  useEffect(() => {
    if (!active) return;
    const key = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest('input,textarea')) return;
      if ((e.metaKey || e.ctrlKey) && e.key === 'z') {
        e.preventDefault();
        undo();
      }
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  });

  if (!item.fileId) return <div className="view-empty">This PDF has no file.</div>;

  return (
    <div className={`pdf-view tool-${tool}`}>
      <div className="view-toolbar">
        <div className="tb-group">
          {(
            [
              ['select', 'hand', 'Select text'],
              ['pen', 'pen', 'Pen'],
              ['marker', 'marker', 'Marker'],
              ['eraser', 'eraser', 'Eraser (click a stroke)'],
            ] as const
          ).map(([t, icon, label]) => (
            <button key={t} className={`tb-btn ${tool === t ? 'on' : ''}`} title={label} aria-label={label} onClick={() => setTool(t)}>
              <Icon name={icon} size={16} />
            </button>
          ))}
          {(tool === 'pen' || tool === 'marker') && (
            <span className="tb-swatches">
              {(tool === 'pen' ? PEN_COLORS : MARKER_COLORS).map((c) => (
                <button
                  key={c}
                  className={`swatch ${(tool === 'pen' ? penColor : markerColor) === c ? 'on' : ''}`}
                  style={{ background: c }}
                  aria-label={`Colour ${c}`}
                  onClick={() => (tool === 'pen' ? setPenColor(c) : setMarkerColor(c))}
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
          <button className="tb-btn" aria-label="Zoom in" onClick={() => setZoom((z) => Math.min(3, +(z + 0.15).toFixed(2)))}>
            <Icon name="zoomIn" size={16} />
          </button>
          <span className="tb-text">
            <input
              className="page-input"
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
        </div>
      </div>
      <div className="pdf-scroll" ref={scroller} onScroll={onScroll}>
        {error && <div className="view-empty">Couldn't open this PDF: {error}</div>}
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
              tool={tool}
              color={tool === 'marker' ? markerColor : penColor}
              onStroke={(st) => addStroke(i + 1, st)}
              onErase={(idx) => removeStroke(i + 1, idx)}
            />
          ))}
      </div>
    </div>
  );
}

function PdfPage({
  doc,
  n,
  w,
  h,
  scale,
  ink,
  tool,
  color,
  onStroke,
  onErase,
}: {
  doc: PDFDocumentProxy;
  n: number;
  w: number;
  h: number;
  scale: number;
  ink: InkStroke[];
  tool: Tool;
  color: string;
  onStroke: (s: InkStroke) => void;
  onErase: (idx: number) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const textLayer = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  const [live, setLive] = useState<InkStroke | null>(null);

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
      const dpr = window.devicePixelRatio || 1;
      const vp = page.getViewport({ scale });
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

  const ratio = h / w;
  const pt = (e: RPointerEvent): [number, number, number] => {
    const r = box.current!.getBoundingClientRect();
    return [(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height, e.pointerType === 'pen' ? e.pressure || 0.5 : 0.5];
  };
  const down = (e: RPointerEvent<SVGSVGElement>) => {
    if (tool !== 'pen' && tool !== 'marker') return;
    e.preventDefault();
    (e.target as Element).setPointerCapture(e.pointerId);
    setLive({ tool, color, width: tool === 'marker' ? 0.018 : 0.0028, pts: [pt(e)] });
  };
  const move = (e: RPointerEvent<SVGSVGElement>) => {
    if (!live) return;
    const p = pt(e);
    const last = live.pts[live.pts.length - 1];
    if (Math.hypot(p[0] - last[0], p[1] - last[1]) < 0.0015) return;
    setLive({ ...live, pts: [...live.pts, p] });
  };
  const up = () => {
    if (live && live.pts.length > 1) onStroke(live);
    setLive(null);
  };

  const path = (s: InkStroke) =>
    s.pts.map(([x, y], i) => `${i ? 'L' : 'M'}${(x * 1000).toFixed(1)} ${(y * 1000 * ratio).toFixed(1)}`).join(' ');
  const strokeW = (s: InkStroke) => {
    const avg = s.pts.reduce((a, p) => a + p[2], 0) / s.pts.length;
    return s.width * 1000 * (s.tool === 'pen' ? 0.6 + avg * 0.8 : 1);
  };

  return (
    <div className="pdf-page" data-page={n} ref={box} style={{ width: w, height: h, ['--scale-factor' as string]: scale, ['--user-unit' as string]: 1 }}>
      <canvas ref={canvas} />
      <div className="textLayer" ref={textLayer} />
      <svg
        className="ink-layer"
        viewBox={`0 0 1000 ${1000 * ratio}`}
        preserveAspectRatio="none"
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={up}
      >
        {useMemo(
          () =>
            ink.map((s, i) => (
              <path
                key={i}
                d={path(s)}
                className={`stroke ${s.tool}`}
                stroke={s.color}
                strokeWidth={strokeW(s)}
                onClick={() => tool === 'eraser' && onErase(i)}
              />
            )),
          // eslint-disable-next-line react-hooks/exhaustive-deps
          [ink, tool, ratio],
        )}
        {live && <path d={path(live)} className={`stroke ${live.tool}`} stroke={live.color} strokeWidth={strokeW(live)} />}
      </svg>
      {!visible && <span className="pdf-page-no">{n}</span>}
    </div>
  );
}
