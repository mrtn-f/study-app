/*
 * One page of a PDF, or a slice of it when the document is folded (lib/pdfWorkspace.ts rowsOf): the rendered page, its
 * highlights / excerpt / comment marks, the selectable text and the ink on top. The slice clips the full page, so
 * everything on it keeps its place. `sq` = it is being squeezed: `--k` (1 → 0) on the pages element flattens it.
 */
import { memo, useEffect, useRef, useState, type CSSProperties } from 'react';
import { pdfjs } from '../../lib/pdfjs';
import type { PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist';
import type { Excerpt, InkStroke, NoteComment, PageRect, PdfMark } from '../../types';
import { sweeping } from '../../lib/motion';
import { InkSurface, type InkOptions, type InkTool } from '../InkSurface';

/** what is drawn over a page while a tool is in use */
export interface PageOver {
  kind: 'mark' | 'area' | 'flash' | 'fold';
  rects: PageRect[];
  color?: string;
  n?: number;
  /** a cut-out that is a circle / ellipse */
  round?: boolean;
  /** the line being drawn around a cut-out (page fractions) */
  line?: [number, number][];
}

/** the last few rendered pages, so a page cut into slices (or put back together) shows at once */
const drawn = new Map<string, HTMLCanvasElement>();
const docIds = new WeakMap<PDFDocumentProxy, number>();
let nextDoc = 1;
const keyOf = (doc: PDFDocumentProxy, n: number, scale: number) => {
  if (!docIds.has(doc)) docIds.set(doc, nextDoc++);
  return `${docIds.get(doc)}:${n}:${scale.toFixed(4)}`;
};
const remember = (k: string, c: HTMLCanvasElement) => {
  drawn.delete(k);
  drawn.set(k, c);
  while (drawn.size > 3) drawn.delete(drawn.keys().next().value!);
};

const at = (r: PageRect): CSSProperties => ({ left: `${r[0] * 100}%`, top: `${r[1] * 100}%`, width: `${r[2] * 100}%`, height: `${r[3] * 100}%` });

export const PdfPage = memo(function PdfPage({
  doc,
  n,
  y0,
  y1,
  sq,
  w,
  h,
  scale,
  ink,
  tool,
  inkOpts,
  color,
  marks,
  excerpts,
  comments,
  cmLit,
  cmFlash,
  over,
  onStroke,
  onErase,
  onExcerpt,
  onComment,
}: {
  doc: PDFDocumentProxy;
  n: number;
  y0: number;
  y1: number;
  sq?: boolean;
  w: number;
  h: number;
  scale: number;
  ink: InkStroke[];
  tool: InkTool;
  inkOpts: InkOptions;
  color: string;
  marks: PdfMark[];
  excerpts: Excerpt[];
  /** the comments whose words are marked now, one entry per passage */
  comments: { c: NoteComment; rects: PageRect[]; first: boolean }[];
  cmLit: string | null;
  cmFlash: string | null;
  over: PageOver | null;
  onStroke: (page: number, s: InkStroke) => void;
  onErase: (page: number, idx: number[]) => void;
  onExcerpt: (id: string) => void;
  onComment: (id: string) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const textLayer = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const io = new IntersectionObserver(([e]) => setVisible(e.isIntersecting), { root: el.closest('.pdf-scroll'), rootMargin: '600px 0px' });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    if (!visible || !canvas.current) return;
    let cancelled = false;
    let task: ReturnType<PDFPageProxy['render']> | null = null;
    let text: pdfjs.TextLayer | null = null;
    const key = keyOf(doc, n, scale);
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
      const same = drawn.get(key);
      if (same && same !== c && same.width === c.width && same.height === c.height) {
        c.getContext('2d')?.drawImage(same, 0, 0);
        remember(key, c);
      } else {
        task = page.render({ canvas: c, viewport: vp, transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined });
        task.promise.then(() => !cancelled && remember(key, c)).catch(() => undefined);
      }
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

  const cut = y0 > 0 || y1 < 1;
  const H = (y1 - y0) * h;
  const spans = (rects: PageRect[] | undefined, key: string, cls: string, c?: string, extra?: CSSProperties) =>
    (rects ?? []).map((r, i) => <span key={key + i} className={cls} style={{ ...at(r), ...(c ? { ['--xc' as string]: c } : {}), ...extra }} />);

  return (
    <div className={`pdf-slice ${cut ? 'cut' : ''} ${sq ? 'sq' : ''}`} data-page={n} data-y0={y0} data-y1={y1} style={{ width: w, height: sq ? `calc(${H}px * var(--k, 1))` : H }}>
      <div
        className="pdf-page"
        data-page={n}
        data-zoom-anchor
        ref={box}
        style={{
          width: w,
          height: h,
          marginTop: y0 ? -y0 * h : undefined,
          ...(sq ? { transform: 'scaleY(var(--k, 1))', transformOrigin: `0 ${y0 * h}px` } : {}),
          // what pdf.js sizes the invisible text with: without it the words sit beside the picture of them
          ['--total-scale-factor' as string]: scale,
          ['--scale-round-x' as string]: '1px',
          ['--scale-round-y' as string]: '1px',
        }}
      >
        <canvas ref={canvas} />
        <div className="xmarks" aria-hidden>
          {marks.map((m) => m.rects.map((r, i) => <span key={m.id + i} data-m={m.id} className={`pmark ${sweeping.has(m.id) ? 'run' : ''}`} style={{ ...at(r), ['--xc' as string]: m.color, ['--i' as string]: i } as CSSProperties} />))}
          {excerpts.map((m) => !(m.markId && marks.some((k) => k.id === m.markId)) && spans(m.rects, m.id, `xmark ${m.fileId ? 'area' : ''} ${m.round ? 'round' : ''}`, m.color))}
          {over && spans(over.rects, `o${over.n ?? ''}`, `pover ${over.kind} ${over.round ? 'round' : ''}`, over.color)}
          {over?.line && (
            <svg className="pover-line" viewBox="0 0 1 1" preserveAspectRatio="none">
              <polygon points={over.line.map((p) => p.join()).join(' ')} vectorEffect="non-scaling-stroke" />
            </svg>
          )}
        </div>
        <div className="cmarks" aria-hidden>
          {comments.map(({ c, rects }, k) => spans(rects, c.id + k, `cmark ${cmLit === c.id ? 'on' : ''} ${cmFlash === c.id ? 'flash' : ''}`))}
        </div>
        <div className="textLayer" ref={textLayer} />
        <InkSurface strokes={ink} ratio={h / w} tool={tool} color={color} opts={inkOpts} onStroke={(s) => onStroke(n, s)} onErase={(idx) => onErase(n, idx)} />
        {excerpts.map((m) =>
          m.rects?.[0] ? (
            <button key={m.id} className="xmark-tab" data-xtab={m.id} style={{ top: `${m.rects[0][1] * 100}%`, ['--xc' as string]: m.color } as CSSProperties} onClick={(e) => (e.stopPropagation(), onExcerpt(m.id))} title="Show its card on the workspace" aria-label="Show its card on the workspace" />
          ) : null,
        )}
        {comments.map(({ c, rects }, k) =>
          rects[0] ? (
            <button key={c.id + k} className={`cmark-tab ${cmLit === c.id ? 'on' : ''}`} style={{ top: `${rects[0][1] * 100}%` }} onClick={(e) => (e.stopPropagation(), onComment(c.id))} title="Show the comment" aria-label="Show the comment" />
          ) : null,
        )}
        {!visible && <span className="pdf-page-no">{n}</span>}
      </div>
    </div>
  );
});
