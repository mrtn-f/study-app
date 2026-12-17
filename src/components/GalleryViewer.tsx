/*
 * Gallery pictures, large (lib/gallery.ts). A click on a gallery picture opens it full size (← / → walk through the
 * gallery, Esc or a click closes). A double click in the editor opens it with the tile's cutout drawn as a dashed
 * rectangle: drag it to the spot you want, zoom (wheel / pinch, the slider, the corners, + / −) to take in more or
 * less; Done writes the crop (`"crop:x,y,z"` on the picture's line) and the tile shows exactly that part.
 * Opened imperatively (`openGalleryViewer`), rendered into its own root on <body>.
 */
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { cropStyle, normCrop, Z_MAX, type GalleryCrop, type GalleryPic } from '../lib/gallery';

export interface ViewerOpts {
  pics: GalleryPic[];
  index: number;
  /** the picture's display URL from its Markdown source */
  resolve?: (src: string) => string;
  /** the tile's width / height (4 / 3, or 1 for small galleries) */
  aspect: number;
  /** start in the cutout editor */
  crop?: boolean;
  /** set when the cutout can be changed (in the editor) */
  onCrop?: (index: number, crop: GalleryCrop | undefined) => void;
}

let open: (() => void) | null = null;

export function openGalleryViewer(o: ViewerOpts) {
  open?.();
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  const close = () => {
    if (open !== close) return;
    open = null;
    root.unmount();
    host.remove();
  };
  open = close;
  root.render(<Viewer {...o} close={close} />);
}
export const galleryViewerOpen = () => !!open;

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const DEF: GalleryCrop = { x: 50, y: 50, z: 1 };

function Viewer({ pics, index, resolve = (s) => s, aspect, crop: startCrop, onCrop, close }: ViewerOpts & { close: () => void }) {
  const [i, setI] = useState(index);
  const [mode, setMode] = useState<'view' | 'crop'>(startCrop && onCrop ? 'crop' : 'view');
  const pic = pics[i];
  const [crop, setCrop] = useState<GalleryCrop>(pic?.crop ?? DEF);
  useEffect(() => setCrop(pics[i]?.crop ?? DEF), [i, pics]);

  const dlg = useRef<HTMLDivElement>(null);
  // the keyboard away from the note behind (typing must not land in it)
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    dlg.current?.focus({ preventScroll: true });
    return () => prev?.focus?.({ preventScroll: true });
  }, []);
  const done = () => {
    onCrop?.(i, normCrop(crop));
    close();
  };
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (!e.metaKey && !e.ctrlKey) e.stopPropagation();
      if (e.key === 'Escape') {
        e.preventDefault();
        if (mode === 'crop' && !startCrop) setMode('view');
        else close();
      } else if (mode === 'view' && pics.length > 1 && (e.key === 'ArrowRight' || e.key === 'ArrowLeft')) {
        e.preventDefault();
        setI((n) => (n + (e.key === 'ArrowRight' ? 1 : -1) + pics.length) % pics.length);
      } else if (mode === 'crop' && e.key === 'Enter') {
        e.preventDefault();
        done();
      } else if (mode === 'crop' && (e.key === '+' || e.key === '=' || e.key === '-')) {
        e.preventDefault();
        setCrop((c) => zoomBy(c, e.key === '-' ? 1 / 1.2 : 1.2));
      }
    };
    window.addEventListener('keydown', k, true);
    return () => window.removeEventListener('keydown', k, true);
  });

  if (!pic) return null;
  const src = resolve(pic.src);
  return (
    <div ref={dlg} tabIndex={-1} className={`gv gv-${mode}`} role="dialog" aria-modal="true" aria-label={mode === 'crop' ? 'Choose the cutout' : 'Picture'} onPointerDown={(e) => e.target === e.currentTarget && mode === 'view' && close()}>
      {mode === 'view' ? (
        <>
          <figure className="gv-fig" onClick={close}>
            <BigImg key={src} src={src} alt={pic.head} lines={pic.head || pic.cap ? 1 : 0} />
            {(pic.head || pic.cap) && (
              <figcaption>
                {pic.head && <b>{pic.head}</b>}
                {pic.cap && <span>{pic.cap}</span>}
              </figcaption>
            )}
          </figure>
          {pics.length > 1 && (
            <>
              <button className="gv-nav prev" aria-label="Previous picture" onClick={() => setI((i - 1 + pics.length) % pics.length)}>‹</button>
              <button className="gv-nav next" aria-label="Next picture" onClick={() => setI((i + 1) % pics.length)}>›</button>
              <span className="gv-count">{i + 1} / {pics.length}</span>
            </>
          )}
          <div className="gv-top">
            {onCrop && (
              <button className="gv-btn" onClick={() => setMode('crop')} title="Double-click a gallery picture to come here at once">
                Adjust cutout
              </button>
            )}
            <button className="gv-btn gv-x" aria-label="Close" onClick={close}>×</button>
          </div>
        </>
      ) : (
        <Cropper src={src} aspect={aspect} crop={crop} setCrop={setCrop} cancel={() => (startCrop ? close() : setMode('view'))} done={done} />
      )}
    </div>
  );
}

/** the picture as large as the window allows, small pictures scaled up too */
function BigImg({ src, alt, lines }: { src: string; alt: string; lines: number }) {
  const [nat, setNat] = useState<{ w: number; h: number } | null>(null);
  const [, setTick] = useState(0);
  useEffect(() => {
    const r = () => setTick((t) => t + 1);
    window.addEventListener('resize', r);
    return () => window.removeEventListener('resize', r);
  }, []);
  const rw = window.innerWidth * 0.9;
  const rh = window.innerHeight - (lines ? 150 : 100);
  const k = nat ? Math.min(rw / nat.w, rh / nat.h) : 1;
  return (
    <img
      src={src}
      alt={alt}
      draggable={false}
      style={nat ? { width: nat.w * k, height: nat.h * k } : { visibility: 'hidden' }}
      onLoad={(e) => setNat({ w: e.currentTarget.naturalWidth || 400, h: e.currentTarget.naturalHeight || 300 })}
    />
  );
}

/** zoom around the cutout's own centre (kept inside the picture) */
function zoomBy(c: GalleryCrop, k: number, box?: { W: number; H: number; A: number }): GalleryCrop {
  const z = clamp(c.z * k, 1, Z_MAX);
  if (!box) return { ...c, z };
  const { W, H, A } = box;
  const r0 = baseRect(W, H, A);
  const before = rectOf(c, W, H, A);
  const cx = before.left + before.w / 2;
  const cy = before.top + before.h / 2;
  const w = r0.w / z;
  const h = r0.h / z;
  return { z, x: W - w > 0.5 ? (clamp(cx - w / 2, 0, W - w) / (W - w)) * 100 : c.x, y: H - h > 0.5 ? (clamp(cy - h / 2, 0, H - h) / (H - h)) * 100 : c.y };
}
/** the biggest rectangle of the tile's shape inside the picture (what a tile shows unzoomed) */
const baseRect = (W: number, H: number, A: number) => (W / H > A ? { w: H * A, h: H } : { w: W, h: W / A });
/** the cutout in displayed pixels: object-position x / y, scaled by z around that point */
function rectOf(c: GalleryCrop, W: number, H: number, A: number) {
  const r0 = baseRect(W, H, A);
  const w = r0.w / c.z;
  const h = r0.h / c.z;
  return { w, h, left: ((W - w) * c.x) / 100, top: ((H - h) * c.y) / 100 };
}

function Cropper({ src, aspect: A, crop, setCrop, cancel, done }: { src: string; aspect: number; crop: GalleryCrop; setCrop: (c: GalleryCrop | ((c: GalleryCrop) => GalleryCrop)) => void; cancel: () => void; done: () => void }) {
  const stage = useRef<HTMLDivElement>(null);
  const [nat, setNat] = useState<{ w: number; h: number } | null>(null);
  const [room, setRoom] = useState({ w: window.innerWidth * 0.88, h: window.innerHeight - 190 });
  useLayoutEffect(() => {
    const r = () => setRoom({ w: window.innerWidth * 0.88, h: Math.max(160, window.innerHeight - 190) });
    window.addEventListener('resize', r);
    return () => window.removeEventListener('resize', r);
  }, []);
  // the picture fitted into the room
  const k = nat ? Math.min(room.w / nat.w, room.h / nat.h) : 1;
  const W = nat ? nat.w * k : 0;
  const H = nat ? nat.h * k : 0;
  const box = { W, H, A };
  const r = rectOf(crop, W, H, A);
  const r0 = baseRect(W, H, A);

  const fromRect = (left: number, top: number, w: number, h: number): GalleryCrop => ({
    z: crop.z,
    x: W - w > 0.5 ? (clamp(left, 0, W - w) / (W - w)) * 100 : 50,
    y: H - h > 0.5 ? (clamp(top, 0, H - h) / (H - h)) * 100 : 50,
  });

  /** drag the cutout (or, from outside it, centre it there first and drag on) */
  const onDown = (e: React.PointerEvent) => {
    if (e.button !== 0 || !stage.current) return;
    e.preventDefault();
    const s = stage.current.getBoundingClientRect();
    const corner = (e.target as HTMLElement).dataset.corner;
    let start = r;
    if (!corner && !(e.target as HTMLElement).closest('.gv-rect')) {
      const c = fromRect(e.clientX - s.left - r.w / 2, e.clientY - s.top - r.h / 2, r.w, r.h);
      setCrop(c);
      start = rectOf(c, W, H, A);
    }
    const sx = e.clientX;
    const sy = e.clientY;
    const cx = start.left + start.w / 2;
    const cy = start.top + start.h / 2;
    const mv = (ev: PointerEvent) => {
      if (corner) {
        // a corner: the cutout grows / shrinks around its centre (= zoom)
        const px = ev.clientX - s.left;
        const py = ev.clientY - s.top;
        const w = clamp(Math.max(Math.abs(px - cx) * 2, Math.abs(py - cy) * 2 * A), r0.w / Z_MAX, r0.w);
        const z = r0.w / w;
        const h = r0.h / z;
        setCrop({ z, x: W - w > 0.5 ? (clamp(cx - w / 2, 0, W - w) / (W - w)) * 100 : 50, y: H - h > 0.5 ? (clamp(cy - h / 2, 0, H - h) / (H - h)) * 100 : 50 });
      } else setCrop((c) => ({ ...fromRect(start.left + ev.clientX - sx, start.top + ev.clientY - sy, start.w, start.h), z: c.z }));
    };
    const up = () => {
      window.removeEventListener('pointermove', mv);
      window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', mv);
    window.addEventListener('pointerup', up);
  };
  // wheel / trackpad pinch: zoom (a passive React wheel can't preventDefault)
  useEffect(() => {
    const el = stage.current?.parentElement;
    if (!el) return;
    const w = (e: WheelEvent) => {
      e.preventDefault();
      setCrop((c) => zoomBy(c, Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.002)), box));
    };
    el.addEventListener('wheel', w, { passive: false });
    return () => el.removeEventListener('wheel', w);
  });

  const zoomTo = (z: number) => setCrop((c) => zoomBy(c, z / c.z, box));
  return (
    <>
      <div className="gv-cropbox">
        <div ref={stage} className="gv-stage" style={{ width: W || undefined, height: H || undefined }} onPointerDown={onDown}>
          <img src={src} alt="" draggable={false} onLoad={(e) => setNat({ w: e.currentTarget.naturalWidth || 400, h: e.currentTarget.naturalHeight || 300 })} style={nat ? { width: W, height: H } : { maxWidth: room.w, maxHeight: room.h }} />
          {nat && (
            <div className="gv-rect" style={{ left: r.left, top: r.top, width: r.w, height: r.h }}>
              {['nw', 'ne', 'sw', 'se'].map((c) => (
                <span key={c} className={`gv-corner ${c}`} data-corner={c} />
              ))}
            </div>
          )}
        </div>
      </div>
      <div className="gv-tools" onPointerDown={(e) => e.stopPropagation()}>
        <div className="gv-preview" style={{ aspectRatio: String(A) }} title="The tile">
          <img src={src} alt="" draggable={false} style={styleOf(cropStyle(crop))} />
        </div>
        <span className="gv-hint">Drag the cutout · scroll or pull a corner to zoom</span>
        <div className="gv-zoom">
          <button className="gv-btn" aria-label="Zoom out (take in more)" onClick={() => zoomTo(crop.z / 1.2)}>−</button>
          <input type="range" min={0} max={1} step={0.001} aria-label="Zoom" value={Math.log(crop.z) / Math.log(Z_MAX)} onChange={(e) => zoomTo(Math.exp(+e.target.value * Math.log(Z_MAX)))} />
          <button className="gv-btn" aria-label="Zoom in (take in less)" onClick={() => zoomTo(crop.z * 1.2)}>+</button>
        </div>
        <button className="gv-btn" onClick={() => setCrop(DEF)}>Reset</button>
        <button className="gv-btn" onClick={cancel}>Cancel</button>
        <button className="gv-btn gv-done" onClick={done}>Done</button>
      </div>
    </>
  );
}

const styleOf = (css: string): React.CSSProperties =>
  Object.fromEntries(
    css
      .split(';')
      .filter(Boolean)
      .map((d) => {
        const [k, ...v] = d.split(':');
        return [k.trim().replace(/-([a-z])/g, (_, c: string) => c.toUpperCase()), v.join(':').trim()];
      }),
  );

/** the tile shape of a gallery element (matches .g-frame in features.css) */
export const galleryAspect = (g: Element | null) => (g?.classList.contains('g-s') ? 1 : 4 / 3);

/**
 * Read-only galleries (a page in Read mode, previews): a click opens the picture large. Installed once; editable
 * galleries are handled by the editor itself (RichEditor), which can also change the cutout.
 */
if (typeof document !== 'undefined')
  document.addEventListener('click', (e) => {
    const img = (e.target as HTMLElement | null)?.closest?.('img.g-pic') as HTMLImageElement | null;
    const g = img?.closest('.gallery');
    if (!img || !g || g.classList.contains('g-edit') || g.closest('[contenteditable="true"]')) return;
    const figs = Array.from(g.querySelectorAll('figure.g-item'));
    const pics = figs.map((f) => ({
      src: f.querySelector('img')?.getAttribute('src') ?? '',
      head: f.querySelector('.g-head')?.textContent ?? '',
      cap: f.querySelector('.g-cap')?.textContent ?? '',
    }));
    e.preventDefault();
    openGalleryViewer({ pics, index: Math.max(0, figs.indexOf(img.closest('figure')!)), aspect: galleryAspect(g) });
  });
