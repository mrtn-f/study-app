/*
 * Gallery pictures, large (lib/gallery.ts). A click on a gallery picture opens it full size (← / → walk through the
 * gallery, Esc or a click closes). A double click in the editor opens it with the tile's cutout drawn as a dashed
 * rectangle: drag it to the spot you want, zoom (wheel / pinch, the slider, the corners, + / −) to take in more or
 * less; Done writes the crop (`"crop:x,y,z"` on the picture's line) and the tile shows exactly that part.
 * Opened imperatively (`openGalleryViewer`), rendered into its own root on <body>.
 */
import { byTouch, installGalleryHold } from '../native/galleryHold';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { showPictureBar } from './PictureMenu';
import { cropStyle, FREE_MAX, normCrop, Z_MAX, type GalleryCrop, type GalleryPic } from '../lib/gallery';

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

/** a held picture in an editor, which opens it itself */
export const GALLERY_HOLD = 'mystudy:gallery-hold';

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

/** the biggest rectangle of the tile's shape inside the picture (what a tile shows unzoomed) */
const baseRect = (W: number, H: number, A: number) => (W / H > A ? { w: H * A, h: H } : { w: W, h: W / A });

/** the cutout while it is edited: centre in fractions of the picture, s = its size against the base rectangle */
interface Frame {
  cx: number;
  cy: number;
  s: number;
}
function frameOf(c: GalleryCrop, W: number, H: number, A: number): Frame {
  if (c.free) return { cx: (c.l + c.w / 2) / 100, cy: (c.t + c.h / 2) / 100, s: ((c.w / 100) * W) / baseRect(W, H, A).w };
  const r0 = baseRect(W, H, A);
  const w = r0.w / c.z;
  const h = r0.h / c.z;
  return { cx: (((W - w) * c.x) / 100 + w / 2) / W, cy: (((H - h) * c.y) / 100 + h / 2) / H, s: 1 / c.z };
}
/** the size of the smallest frame that holds the whole picture */
const wholeS = (W: number, H: number, A: number) => {
  const r0 = baseRect(W, H, A);
  return Math.max(W / r0.w, H / r0.h);
};
/** the frame kept to what is allowed: inside the picture, or (free) its centre on the picture */
function fit(f: Frame, W: number, H: number, A: number, free: boolean): Frame {
  const r0 = baseRect(W, H, A);
  const s = clamp(f.s, 1 / Z_MAX, free ? Math.max(FREE_MAX, wholeS(W, H, A)) : 1);
  if (free) return { s, cx: clamp(f.cx, 0, 1), cy: clamp(f.cy, 0, 1) };
  const w = r0.w * s;
  const h = r0.h * s;
  return { s, cx: clamp(f.cx * W, w / 2, W - w / 2) / W, cy: clamp(f.cy * H, h / 2, H - h / 2) / H };
}
function rectPx(f: Frame, W: number, H: number, A: number) {
  const r0 = baseRect(W, H, A);
  const w = r0.w * f.s;
  const h = r0.h * f.s;
  return { w, h, left: f.cx * W - w / 2, top: f.cy * H - h / 2 };
}
function cropOf(f: Frame, W: number, H: number, A: number, free: boolean): GalleryCrop {
  const r = rectPx(f, W, H, A);
  if (free) return { free: true, l: (r.left / W) * 100, t: (r.top / H) * 100, w: (r.w / W) * 100, h: (r.h / H) * 100 };
  return { z: 1 / f.s, x: W - r.w > 0.5 ? (r.left / (W - r.w)) * 100 : 50, y: H - r.h > 0.5 ? (r.top / (H - r.h)) * 100 : 50 };
}

function Cropper({ src, aspect: A, crop, setCrop, cancel, done }: { src: string; aspect: number; crop: GalleryCrop; setCrop: (c: GalleryCrop) => void; cancel: () => void; done: () => void }) {
  const stage = useRef<HTMLDivElement>(null);
  const [nat, setNat] = useState<{ w: number; h: number } | null>(null);
  const [room, setRoom] = useState({ w: window.innerWidth * 0.88, h: window.innerHeight - 200 });
  useLayoutEffect(() => {
    const r = () => setRoom({ w: window.innerWidth * 0.88, h: Math.max(160, window.innerHeight - 200) });
    window.addEventListener('resize', r);
    return () => window.removeEventListener('resize', r);
  }, []);
  const [free, setFree] = useState(!!crop.free);
  const [fr, setFr] = useState<Frame | null>(null);
  // the picture fitted into the room; with the frame allowed past its edges it gets some margin to go into
  const pad = free ? 0.62 : 1;
  // (the toolbar sits at the window's bottom then, so the height to share is nearly the whole window)
  const roomH = free ? room.h + 110 : room.h;
  const k = nat ? Math.min((room.w * pad) / nat.w, (roomH * pad) / nat.h) : 1;
  const W = nat ? nat.w * k : 0;
  const H = nat ? nat.h * k : 0;
  const frame = fr ?? (nat ? fit(frameOf(crop, W, H, A), W, H, A, free) : { cx: 0.5, cy: 0.5, s: 1 });
  const set = (f: Frame, fl = free) => {
    if (!W) return;
    const n = fit(f, W, H, A, fl);
    setFr(n);
    setCrop(cropOf(n, W, H, A, fl));
  };
  const r = rectPx(frame, W, H, A);

  /** drag the cutout (or, from outside it, centre it there first and drag on); a corner resizes it from that corner, the opposite one stays */
  const onDown = (e: React.PointerEvent) => {
    if (e.button !== 0 || !stage.current || !W) return;
    e.preventDefault();
    const s = stage.current.getBoundingClientRect();
    const corner = (e.target as HTMLElement).dataset.corner;
    let start = frame;
    if (!corner && !(e.target as HTMLElement).closest('.gv-rect')) {
      start = fit({ ...frame, cx: (e.clientX - s.left) / W, cy: (e.clientY - s.top) / H }, W, H, A, free);
      set(start);
    }
    const sx = e.clientX;
    const sy = e.clientY;
    const r0 = baseRect(W, H, A);
    const mv = (ev: PointerEvent) => {
      if (corner) {
        // the opposite corner stays where it is; the frame grows / shrinks from the dragged one (keeping its shape)
        const dx = corner.includes('e') ? 1 : -1;
        const dy = corner.includes('s') ? 1 : -1;
        const st = rectPx(start, W, H, A);
        const ax = dx > 0 ? st.left : st.left + st.w;
        const ay = dy > 0 ? st.top : st.top + st.h;
        const px = ev.clientX - s.left;
        const py = ev.clientY - s.top;
        let w = Math.max(dx * (px - ax), dy * (py - ay) * A, 0);
        // inside the picture: no bigger than the room from the fixed corner to the picture's edges
        if (!free) w = Math.min(w, dx > 0 ? W - ax : ax, (dy > 0 ? H - ay : ay) * A);
        const sz = clamp(w / r0.w, 1 / Z_MAX, free ? Math.max(FREE_MAX, wholeS(W, H, A)) : 1);
        set({ s: sz, cx: (ax + (dx * r0.w * sz) / 2) / W, cy: (ay + (dy * r0.h * sz) / 2) / H });
      } else set({ ...start, cx: start.cx + (ev.clientX - sx) / W, cy: start.cy + (ev.clientY - sy) / H });
    };
    const up = () => {
      window.removeEventListener('pointermove', mv);
      window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', mv);
    window.addEventListener('pointerup', up);
  };
  const zoom = (kz: number) => set({ ...frame, s: frame.s / kz });
  // wheel / trackpad pinch: zoom (a passive React wheel can't preventDefault); + / − keys
  useEffect(() => {
    const el = stage.current?.parentElement;
    if (!el) return;
    const w = (e: WheelEvent) => {
      e.preventDefault();
      zoom(Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.002)));
    };
    const key = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || !['+', '=', '-'].includes(e.key)) return;
      e.preventDefault();
      zoom(e.key === '-' ? 1 / 1.2 : 1.2);
    };
    el.addEventListener('wheel', w, { passive: false });
    window.addEventListener('keydown', key);
    return () => {
      el.removeEventListener('wheel', w);
      window.removeEventListener('keydown', key);
    };
  });
  const toggleFree = () => {
    const fl = !free;
    setFree(fl);
    // the picture is drawn at another size with the margin; the frame keeps its place on the picture
    set(frame, fl);
  };
  // after the toggle W / H change: write the crop again in the new size (same fractions, so only free matters)
  useEffect(() => {
    if (W && fr) setCrop(cropOf(fr, W, H, A, free));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [W, H]);

  const sMin = Math.log(1 / Z_MAX);
  const sMax = Math.log(free ? Math.max(FREE_MAX, wholeS(W || 1, H || 1, A)) : 1);
  const preview = normCrop(cropOf(frame, W || 1, H || 1, A, free));
  return (
    <>
      <div className={`gv-cropbox${free ? ' free' : ''}`}>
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
        <div className={`gv-preview${preview?.free ? ' g-free' : ''}`} style={{ aspectRatio: String(A) }} title="The tile">
          <img src={src} alt="" draggable={false} style={styleOf(cropStyle(preview))} />
        </div>
        <label className="gv-free" title="Let the frame go past the picture's edges; the tile fills the rest with a soft colour">
          <input type="checkbox" role="switch" checked={free} onChange={toggleFree} />
          <span className="gv-switch" aria-hidden="true" />
          Past the edges
        </label>
        <div className="gv-zoom">
          <button className="gv-btn" aria-label="Zoom out (take in more)" onClick={() => zoom(1 / 1.2)}>−</button>
          <input type="range" min={0} max={1} step={0.001} aria-label="Zoom" value={(sMax - Math.log(frame.s)) / (sMax - sMin)} onChange={(e) => set({ ...frame, s: Math.exp(sMax - +e.target.value * (sMax - sMin)) })} />
          <button className="gv-btn" aria-label="Zoom in (take in less)" onClick={() => zoom(1.2)}>+</button>
        </div>
        <button
          className="gv-btn"
          title="The whole picture in the tile, a soft colour around it"
          onClick={() => {
            setFree(true);
            set({ cx: 0.5, cy: 0.5, s: wholeS(W, H, A) }, true);
          }}
        >
          Whole picture
        </button>
        <button className="gv-btn" onClick={() => set({ cx: 0.5, cy: 0.5, s: 1 })}>Reset</button>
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

/** the gallery picture a click is on: the picture, or the filler beside it inside its tile ("Past the edges") */
export const galleryPicAt = (el: Element | null | undefined) =>
  (el?.closest?.('img.g-pic') ?? el?.closest?.('.gallery .g-frame')?.querySelector('img.g-pic') ?? null) as HTMLImageElement | null;

/** the tile shape of a gallery element (matches .g-frame in features.css) */
export const galleryAspect = (g: Element | null) => (g?.classList.contains('g-s') ? 1 : 4 / 3);

/** a picture of a read-only gallery, large */
function openReadOnly(img: HTMLImageElement) {
  const g = img.closest('.gallery');
  if (!g) return;
  const figs = Array.from(g.querySelectorAll('figure.g-item'));
  const pics = figs.map((f) => ({
    src: f.querySelector('img')?.getAttribute('src') ?? '',
    head: f.querySelector('.g-head')?.textContent ?? '',
    cap: f.querySelector('.g-cap')?.textContent ?? '',
  }));
  openGalleryViewer({ pics, index: Math.max(0, figs.indexOf(img.closest('figure')!)), aspect: galleryAspect(g) });
}
const editable = (img: HTMLImageElement) => !!img.closest('.gallery.g-edit, [contenteditable="true"]');

/**
 * Read-only galleries (Split's preview, other previews): a click opens the picture large. Installed once; editable
 * galleries are handled by the editor itself (RichEditor), which can also change the cutout. Fingers hold a picture
 * instead (native/galleryHold.ts), in both.
 */
if (typeof document !== 'undefined') {
  document.addEventListener('click', (e) => {
    const img = galleryPicAt(e.target as HTMLElement | null);
    if (!img || !img.closest('.gallery') || editable(img) || byTouch()) return;
    e.preventDefault();
    openReadOnly(img);
  });
  installGalleryHold(galleryPicAt, (img) => (editable(img) ? img.dispatchEvent(new CustomEvent(GALLERY_HOLD, { bubbles: true })) : openReadOnly(img)));
}

/** one picture, large */
export function openPictureViewer(img: HTMLImageElement) {
  openGalleryViewer({ pics: [{ src: img.currentSrc || img.src, head: '', cap: '' }], index: 0, aspect: 4 / 3 });
}

/**
 * A double click on a picture in a note or a document (text pictures in the editor and Split's preview, opened image files,
 * free pictures, workspace cards) shows it large. Gallery pictures have their own handling; flashcards flip on click.
 */
if (typeof document !== 'undefined')
  document.addEventListener('dblclick', (e) => {
    const img = (e.target as HTMLElement | null)?.closest?.('img') as HTMLImageElement | null;
    if (!img || img.classList.contains('g-pic') || img.closest('.cv-front, button, .vid-block')) return;
    if (!img.matches('img.note-img, .md img, .image-view img, .nf img, .wc-pic img')) return;
    e.preventDefault();
    window.getSelection()?.removeAllRanges();
    showPictureBar(null);
    openPictureViewer(img);
  });

/**
 * Scrolling galleries ("Scroll" in the gallery's bar, `::: gallery m scroll`): at most two rows high, the rest scrolls
 * inside. Row heights depend on the width and the captions, so the height is measured: every scrolling gallery on the
 * page is watched and its box limited to the bottom of its second row.
 */
const fitted = new WeakSet<Element>();
const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver((es) => es.forEach((e) => fitScroll(e.target.closest('.gallery')))) : null;
function fitScroll(g: Element | null) {
  if (!g || !g.classList.contains('g-scroll')) return;
  const box = (g.classList.contains('g-edit') ? g.querySelector('.g-grid') : g) as HTMLElement | null;
  if (!box) return;
  const cells = Array.from(box.children) as HTMLElement[];
  const tops = [...new Set(cells.map((c) => c.offsetTop))].sort((a, b) => a - b);
  let mh = '';
  if (tops.length > 2) {
    const bottom = Math.max(...cells.filter((c) => c.offsetTop <= tops[1]).map((c) => c.offsetTop + c.offsetHeight));
    mh = `${Math.ceil(bottom + 6)}px`;
  }
  if (box.style.maxHeight !== mh) box.style.maxHeight = mh;
}
function watchScrollGalleries() {
  document.querySelectorAll('.gallery.g-scroll').forEach((g) => {
    const box = g.classList.contains('g-edit') ? g.querySelector('.g-grid') : g;
    if (!box) return;
    for (const el of [box, ...Array.from(box.children)]) {
      if (fitted.has(el)) continue;
      fitted.add(el);
      ro?.observe(el);
    }
    fitScroll(g);
  });
}
if (typeof document !== 'undefined' && typeof MutationObserver !== 'undefined') {
  let raf = 0;
  const kick = () => {
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(watchScrollGalleries);
  };
  new MutationObserver(kick).observe(document.documentElement, { childList: true, subtree: true });
  kick();
}
