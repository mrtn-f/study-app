/*
 * A document as it really looks, filling a tile (Home, Recent in the Library): the PDF page you stopped on, the top of a note, a
 * notebook page with its handwriting, a picture. Notes and notebook pages are laid out at a fixed width and scaled, so
 * they look like small pages and not like small windows.
 */
import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import type { Item, Sheet } from '../types';
import { previewSrc } from '../lib/api';
import { loadPdf } from '../lib/notebook';
import { textColor } from '../lib/nbExport';
import { ImgThumb, PdfThumb } from '../pages/Bin';
import { Md } from './CardView';
import { InkPaths } from './InkSurface';
import { Icon, itemIcon } from './Icon';

function useWidth() {
  const ref = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setW(el.clientWidth));
    ro.observe(el);
    setW(el.clientWidth);
    return () => ro.disconnect();
  }, []);
  return [ref, w] as const;
}

/** `first`: the first page instead of the one you stopped on. `onRatio`: told a PDF page's width / height once it is known, so Home can give it a tile of that shape */
export function PagePreview({ item, onRatio, first }: { item: Item; onRatio?: (ratio: number) => void; first?: boolean }) {
  const [ref, w] = useWidth();
  return (
    <div className={`pv k-${item.kind}`} ref={ref} aria-hidden="true">
      {w > 0 && <Inside item={item} w={w} onRatio={onRatio} first={first} />}
    </div>
  );
}

function Inside({ item: i, w, onRatio, first }: { item: Item; w: number; onRatio?: (ratio: number) => void; first?: boolean }) {
  if (i.kind === 'note') return <NotePage item={i} w={w} />;
  if (i.kind === 'pdf' && i.fileId) return previewSrc(i.fileId) ? <PdfPage fileId={i.fileId} page={first ? 1 : (i.page ?? 1)} w={w} onRatio={onRatio} /> : <PdfThumb fileId={i.fileId} />;
  if (i.kind === 'image' && i.fileId) return <ImgThumb fileId={i.fileId} mime={i.mime} className="pv-img" />;
  const sheet = i.kind === 'notebook' ? ((first ? undefined : i.sheets?.[(i.leftOff?.page ?? 1) - 1]) ?? i.sheets?.[0]) : undefined;
  if (sheet) return <SheetPage sheet={sheet} w={w} />;
  return (
    <span className="pv-file">
      <Icon name={itemIcon(i.kind)} size={44} stroke={1.2} />
    </span>
  );
}

function NotePage({ item, w }: { item: Item; w: number }) {
  const page = w > 420 ? 760 : 430;
  const src = useMemo(() => {
    const body = (item.content ?? '').slice(0, 2400);
    return /^\s*# /.test(body) ? body : `# ${item.title}\n\n${body}`;
  }, [item.content, item.title]);
  return (
    <div className="pv-paper" style={{ width: page, transform: `scale(${w / page})` }}>
      <Md src={src} />
    </div>
  );
}

export function PdfPage({ fileId, page, w, onRatio }: { fileId: string; page: number; w: number; onRatio?: (ratio: number) => void }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [state, setState] = useState<'wait' | 'ok' | 'fail'>('wait');
  // higher than the tile: its top shows; lower: it stands on the title below
  const [tall, setTall] = useState(true);
  const wide = Math.ceil(w / 80) * 80; // not drawn again for every pixel of a window resize
  useEffect(() => {
    let live = true;
    let task: { cancel: () => void } | undefined;
    (async () => {
      const doc = await loadPdf(fileId);
      const p = await doc.getPage(Math.min(Math.max(1, page), doc.numPages));
      const el = ref.current;
      if (!live || !el) return;
      const vp = p.getViewport({ scale: (wide / p.getViewport({ scale: 1 }).width) * Math.min(2, window.devicePixelRatio || 1) });
      onRatio?.(vp.width / vp.height);
      setTall((vp.height / vp.width) * w >= (el.parentElement?.clientHeight ?? 0));
      el.width = vp.width;
      el.height = vp.height;
      const t = p.render({ canvasContext: el.getContext('2d')!, viewport: vp, canvas: el } as Parameters<typeof p.render>[0]);
      task = t;
      await t.promise;
      if (live) setState('ok');
    })().catch(() => live && setState('fail'));
    return () => {
      live = false;
      task?.cancel();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fileId, page, wide]);
  if (state === 'fail') return <PdfThumb fileId={fileId} />;
  return <canvas ref={ref} className={`pv-pdf ${state} ${tall ? 'tall' : ''}`} />;
}

export function SheetPage({ sheet: s, w }: { sheet: Sheet; w: number }) {
  const h = w * s.ratio;
  return (
    <div className={`nb-sheet pv-sheet paper-${s.bg ? 'none' : s.template} ${s.dark ? 'dark' : ''}`} style={{ width: w, height: h, '--u': `${w / 1000}px` } as CSSProperties}>
      {s.bg && (s.bg.kind === 'pdf' ? <PdfPage fileId={s.bg.fileId} page={s.bg.page ?? 1} w={w} /> : <ImgThumb fileId={s.bg.fileId} className="pv-img" />)}
      {s.images?.map((m) => (
        <div key={m.id} className="pv-obj" style={{ left: `${m.x * 100}%`, top: `${m.y * 100}%`, width: `${m.w * 100}%`, height: `${m.h * 100}%` }}>
          <ImgThumb fileId={m.fileId} className="pv-img" />
        </div>
      ))}
      {s.texts?.map((t) => (
        <div key={t.id} className="pv-obj pv-text" style={{ left: `${t.x * 100}%`, top: `${t.y * 100}%`, width: `${(t.w ?? 0.5) * 100}%`, fontSize: (t.size ?? 1) * w * 0.022, color: textColor(t, s) }}>
          {t.text}
        </div>
      ))}
      <svg className="ink-layer" viewBox={`0 0 1000 ${1000 * s.ratio}`} preserveAspectRatio="none">
        {s.ink.map((k, n) => (
          <InkPaths key={n} s={k} ratio={s.ratio} />
        ))}
      </svg>
    </div>
  );
}

/** pages are only drawn once they come near the visible part */
export function WhenSeen({ children, className, style }: { children: ReactNode; className: string; style?: CSSProperties }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    if (!ref.current || seen) return;
    const io = new IntersectionObserver((e) => e.some((x) => x.isIntersecting) && setSeen(true), { rootMargin: '200px' });
    io.observe(ref.current);
    return () => io.disconnect();
  }, [seen]);
  return (
    <span className={className} style={style} ref={ref}>
      {seen && children}
    </span>
  );
}
