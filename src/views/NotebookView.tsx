/*
 * Notebook (GoodNotes-style, item.kind 'notebook', lib/notebook.ts): pages of paper in a scrolling column.
 *   Tools   hand, pen (5 tips), highlighter, eraser (whole strokes / segments), shapes, lasso, laser pointer, text box
 *           (components/notebook/InkToolbar.tsx; tap a picked tool again for its options). Quick colours + a colour
 *           window with your own colours; three widths per tool, tap the picked one again for a slider.
 *           Preferences: components/notebook/inkPrefs.ts. The Apple Pencil always draws, even with the hand tool;
 *           fingers only draw when "Draw with a finger" is on (off on the iPad).
 *   Lasso   element-wise: whatever the loop touches is picked whole (components/notebook/Selection.tsx): move, resize,
 *           rotate (ink), recolour, tidy, duplicate, copy / cut / paste (also onto other pages), delete.
 *   Pencil  double-tap (iPad app) does what the iPad's Apple Pencil setting says: eraser and back, previous tool, or
 *           the colour window (lib/pencil.ts).
 *   Touch   pinch zooms and pans with two fingers at once (lib/pinch.ts), two-finger double tap = undo, three-finger double tap = redo.
 *   Pages   + Page adds a page on the default paper (no question); the Paper menu picks that default (light, dark or an
 *           imported custom paper, settings.notebook) and puts the page in view on it too, and imports papers; each page's ⋯ menu: paper, duplicate,
 *           move, delete.
 *   Insert  an image or photo onto the page, an image as a new page, the pages of a PDF (from the device or from a
 *           PDF in the Library, all or a range like "1-3, 5") as pages you write on.
 *   Undo / redo (⌘Z / ⇧⌘Z) for everything.
 */
import { DocScroll } from '../components/DocScroll';
import { openPictureViewer } from '../components/GalleryViewer';
import { LeftOff } from '../components/LeftOff';
import { memo, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as RPointerEvent } from 'react';
import { createPortal } from 'react-dom';
import type { InkStroke, Item, PaperTemplate, PlacedImage, Sheet, SheetText } from '../types';
import { COMMIT, useStore } from '../store';
import { writing } from '../lib/penGuard';
import { useFileUrl } from '../lib/api';
import { uid } from '../lib/ids';
import { imageSize, loadPdf, NB_RENDER_ALL, newSheet, paperOf, parsePages, pdfSheets, pickFiles, sheetOf, storeFile, withPaper } from '../lib/notebook';
import { PaperPicker, usePapers } from '../components/PaperPicker';
import { usePinchZoom, zoomAtCentre } from '../lib/pinch';
import { Icon } from '../components/Icon';
import { BarSlot, ToolBar } from '../components/ToolBox';
import { inFocusedWindow } from '../lib/windowUi';
import { InkSurface, type InkOptions, type InkTool } from '../components/InkSurface';
import { toast } from '../components/Toast';
import { InkToolbar, fitInView } from '../components/notebook/InkToolbar';
import { useInkPrefs, type NbTool } from '../components/notebook/inkPrefs';
import { SelectionFrame, selEmpty, type LassoSel } from '../components/notebook/Selection';
import { lassoBox, lassoStrokes, ruledLines, tidyWords, transformStroke, type Mat, type Pt } from '../lib/inkGeom';
import { useDocButtons, useReviewItem } from '../components/DocButtons';
import { onPencil } from '../lib/pencil';
import { NATIVE } from '../native/platform';
import { NB_EVENT, type NbCommand } from '../lib/notebookBus';
import { PinLayer, usePins, type Pins } from '../components/Pins';
import { CommentSidebar, CommentsToggle, HistoryToggle } from '../components/Comments';

type Tool = NbTool;
type Sel = { sheet: string; kind: 'image' | 'text'; id: string } | null;

/** what the lasso copied: shared by every notebook while the app runs */
let clip: { strokes: InkStroke[]; images: PlacedImage[]; texts: SheetText[]; ratio: number; from: string } | null = null;

/** apply a selection matrix (page widths) to an image / text box (uniform scale + move, no rotation) */
const moveRect = <T extends { x: number; y: number; w: number; h?: number }>(o: T, m: Mat, ratio: number): T => {
  const s = Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2]));
  return { ...o, x: m[0] * o.x + m[2] * o.y * ratio + m[4], y: (m[1] * o.x + m[3] * o.y * ratio + m[5]) / ratio, w: o.w * s, ...(o.h !== undefined ? { h: o.h * s } : {}) };
};

/** how long after the last stroke the pages go to the app's data; until then only this view knows them */
const HAND_OVER = 1500;
/** pages far from the view: their strokes aren't on the screen, so they cost nothing */
const NO_INK: InkStroke[] = [];

export function NotebookView({ item, active }: { item: Item; active: boolean }) {
  const docButtons = useDocButtons();
  const review = useReviewItem();
  const slot = useContext(BarSlot);
  const { data, update } = useStore();
  // strokes just written: the whole app would render again after every one (and stutter), so they are handed over in a
  // pause. Leaving, hiding or closing hands them over at once (COMMIT, like the text editor)
  const [fresh, setFresh] = useState<Sheet[] | null>(null);
  const sheets = fresh ?? item.sheets ?? [];
  const freshRef = useRef<Sheet[] | null>(null);
  const handTimer = useRef(0);
  const ink = useInkPrefs();
  const { prefs, set: setPrefs, device, setDevice } = ink;
  const tool = device.tool;
  const setTool = useCallback(
    (t: Tool) => {
      if (t !== device.tool) setDevice({ tool: t, prev: device.tool });
    },
    [device.tool, setDevice],
  );
  const pp = usePapers();
  const [zoom, setZoom] = useState(1);
  const [width, setWidth] = useState(800);
  const [cur, setCur] = useState(0);
  const [sel, setSel] = useState<Sel>(null);
  const [lsel, setLsel] = useState<LassoSel | null>(null);
  const [preview, setPreview] = useState<Mat | null>(null);
  const [menu, setMenu] = useState<null | 'paper' | 'insert' | { sheet: string }>(null);
  const [pdfAsk, setPdfAsk] = useState<{ fileId: string; pages: number; title: string } | null>(null);
  const [libPick, setLibPick] = useState(false);
  const [signal, setSignal] = useState<{ pop: 'colors' | 'pen'; n: number } | null>(null);
  const [hasClip, setHasClip] = useState(!!clip);
  const viewBox = useRef<HTMLDivElement>(null);
  const scroller = useRef<HTMLDivElement | null>(null);
  const [scrollEl, setScrollEl] = useState<HTMLDivElement | null>(null);
  const scrollPane = useCallback((el: HTMLDivElement | null) => {
    scroller.current = el;
    setScrollEl(el);
  }, []);
  const pagesEl = useRef<HTMLDivElement>(null);
  const past = useRef<Sheet[][]>([]);
  const future = useRef<Sheet[][]>([]);
  const sheetsRef = useRef(sheets);
  sheetsRef.current = sheets;

  // on dark paper the pen starts white (once, when the notebook opens with the dark default)
  useEffect(() => {
    if (sheets[0]?.dark && prefs.penColor === '#1f2340') setPrefs({ penColor: '#f4f4f8' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    setWidth(el.clientWidth);
    return () => ro.disconnect();
  }, []);

  /* ---------------------------------------------------------------- zoom: pinch + pan, taps */
  usePinchZoom(scroller, pagesEl, zoom, setZoom, [], 0.5, 4, {
    onTaps: (n) => {
      if (!prefs.taps) return;
      // quietly, like the Pencil apps: the page changing is the feedback
      if (n === 2) undo();
      else redo();
    },
  });
  const zoomTo = (z: number) => {
    const el = scroller.current, pg = pagesEl.current;
    if (!el || !pg) return;
    const next = Math.max(0.5, Math.min(4, +z.toFixed(3)));
    zoomAtCentre(el, pg, zoom, next, setZoom);
  };
  // comments on spots of the pages; their column takes room on the right
  const pins = usePins(item, scrollEl);
  const stopPins = pins.stop;
  useEffect(() => stopPins(), [tool, stopPins]);
  const pageW = Math.max(260, Math.min(width - pins.space - 32, 900)) * zoom;

  /* ---------------------------------------------------------------- changes (undoable) */
  const handOver = useCallback(() => {
    window.clearTimeout(handTimer.current);
    const next = freshRef.current;
    if (!next) return;
    freshRef.current = null;
    setFresh(null);
    update((d) => ({ ...d, items: d.items.map((i) => (i.id === item.id ? { ...i, sheets: next, updatedAt: Date.now(), lastOpenedAt: Date.now() } : i)) }));
  }, [item.id, update]);
  useLayoutEffect(() => {
    window.addEventListener(COMMIT, handOver);
    return () => {
      window.removeEventListener(COMMIT, handOver);
      handOver();
    };
  }, [handOver]);
  const save = useCallback(
    (next: Sheet[], undoable = true, stroke = false) => {
      if (undoable) {
        past.current.push(sheetsRef.current);
        if (past.current.length > 100) past.current.shift();
        future.current = [];
      }
      sheetsRef.current = next;
      freshRef.current = next;
      if (!stroke) return handOver();
      setFresh(next);
      const wait = () => {
        window.clearTimeout(handTimer.current);
        handTimer.current = window.setTimeout(() => (writing(HAND_OVER - 50) ? wait() : handOver()), HAND_OVER);
      };
      wait();
    },
    [handOver],
  );
  const edit = (id: string, fn: (s: Sheet) => Sheet, undoable = true, stroke = false) => save(sheetsRef.current.map((s) => (s.id === id ? fn(s) : s)), undoable, stroke);
  const undo = () => {
    const prev = past.current.pop();
    if (!prev) return;
    future.current.push(sheetsRef.current);
    save(prev, false);
  };
  const redo = () => {
    const next = future.current.pop();
    if (!next) return;
    past.current.push(sheetsRef.current);
    save(next, false);
  };
  /** the Paper menu: the page in view takes the picked paper too (not a PDF page / image, which isn't paper) */
  const paperHere = (paper: string, papers: PaperTemplate[]) => {
    const s = sheetsRef.current[Math.min(cur, sheetsRef.current.length - 1)];
    if (!s || (s.bg && !s.bg.paper) || paperOf(s) === paper) return;
    edit(s.id, (x) => withPaper(x, paper, papers));
  };
  const insertAfter = (at: number, add: Sheet[]) => {
    const list = [...sheetsRef.current];
    list.splice(at + 1, 0, ...add);
    save(list);
    window.setTimeout(() => scrollTo(at + 1), 80);
  };

  /* ---------------------------------------------------------------- the lasso selection */
  const sheetOfSel = lsel ? sheets.find((s) => s.id === lsel.sheet) : undefined;
  // a page changed under the selection (undo, sync): drop it
  const liveSel = lsel && sheetOfSel && sheetOfSel.ink === lsel.ink ? lsel : null;
  useEffect(() => {
    if (lsel && !liveSel) setLsel(null);
  }, [lsel, liveSel]);
  useEffect(() => {
    if (tool !== 'lasso') setLsel(null);
    if (tool !== 'hand' && tool !== 'text') setSel(null);
  }, [tool]);

  const lassoOn = (s: Sheet, poly: Pt[]) => {
    if (!poly.length) return setLsel(null);
    const strokes = lassoStrokes(s.ink, poly);
    const images = (s.images ?? []).filter((m) => lassoBox(m, poly)).map((m) => m.id);
    const host = scroller.current?.querySelector<HTMLElement>(`[data-sheet-id="${s.id}"]`);
    const hr = host?.getBoundingClientRect();
    const texts = (s.texts ?? [])
      .filter((t) => {
        const el = host?.querySelector<HTMLElement>(`[data-obj="${t.id}"]`);
        const h = el && hr ? el.getBoundingClientRect().height / hr.height : 0.03;
        return lassoBox({ x: t.x, y: t.y, w: t.w, h }, poly);
      })
      .map((t) => t.id);
    const next: LassoSel = { sheet: s.id, strokes, images, texts, ink: s.ink };
    setLsel(selEmpty(next) ? null : next);
  };
  /** change the selected things on their page; the selection follows (same indices / ids) */
  const editSel = (fn: (s: Sheet, sel: LassoSel) => Sheet) => {
    if (!liveSel) return;
    const s = sheetsRef.current.find((x) => x.id === liveSel.sheet);
    if (!s) return;
    const n = fn(s, liveSel);
    edit(s.id, () => n);
    setLsel({ ...liveSel, ink: n.ink });
  };
  const applyMat = (m: Mat) =>
    editSel((s, l) => {
      const pick = new Set(l.strokes);
      const sc = Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2]));
      return {
        ...s,
        ink: s.ink.map((st, i) => (pick.has(i) ? transformStroke(st, m, s.ratio) : st)),
        images: s.images?.map((im) => (l.images.includes(im.id) ? moveRect(im, m, s.ratio) : im)),
        texts: s.texts?.map((t) => (l.texts.includes(t.id) ? { ...moveRect(t, m, s.ratio), size: (t.size ?? 1) * sc } : t)),
      };
    });
  const selected = (s: Sheet, l: LassoSel) => ({
    strokes: l.strokes.map((i) => s.ink[i]).filter(Boolean),
    images: (s.images ?? []).filter((m) => l.images.includes(m.id)),
    texts: (s.texts ?? []).filter((t) => l.texts.includes(t.id)),
  });
  const deleteSel = () => {
    if (!liveSel) return;
    const l = liveSel;
    edit(l.sheet, (s) => ({
      ...s,
      ink: s.ink.filter((_, i) => !l.strokes.includes(i)),
      images: s.images?.filter((m) => !l.images.includes(m.id)),
      texts: s.texts?.filter((t) => !l.texts.includes(t.id)),
    }));
    setLsel(null);
  };
  const copySel = () => {
    if (!liveSel) return;
    const s = sheetsRef.current.find((x) => x.id === liveSel.sheet);
    if (!s) return;
    clip = { ...selected(s, liveSel), ratio: s.ratio, from: s.id };
    setHasClip(true);
    toast('Copied');
  };
  /** add copies to a page (offset a little when they land where they came from) and select them */
  const placeCopies = (sheetId: string, c: NonNullable<typeof clip>, offset: number) => {
    const s = sheetsRef.current.find((x) => x.id === sheetId);
    if (!s) return;
    const m: Mat = [1, 0, 0, 1, offset, offset];
    const strokes = c.strokes.map((st) => transformStroke({ ...st, pts: st.pts.map(([x, y, p]) => [x, (y * c.ratio) / s.ratio, p] as [number, number, number]) }, m, s.ratio));
    const images = c.images.map((im) => moveRect({ ...im, id: uid('m'), y: (im.y * c.ratio) / s.ratio, h: (im.h * c.ratio) / s.ratio }, m, s.ratio));
    const texts = c.texts.map((t) => moveRect({ ...t, id: uid('t'), y: (t.y * c.ratio) / s.ratio }, m, s.ratio));
    const ink = [...s.ink, ...strokes];
    edit(s.id, (x) => ({ ...x, ink, images: [...(x.images ?? []), ...images], texts: [...(x.texts ?? []), ...texts] }));
    setTool('lasso');
    setLsel({ sheet: s.id, strokes: strokes.map((_, i) => s.ink.length + i), images: images.map((m) => m.id), texts: texts.map((t) => t.id), ink });
  };
  const duplicateSel = () => {
    if (!liveSel) return;
    const s = sheetsRef.current.find((x) => x.id === liveSel.sheet);
    if (s) placeCopies(s.id, { ...selected(s, liveSel), ratio: s.ratio, from: s.id }, 0.025);
  };
  const paste = () => {
    if (!clip) return;
    const target = liveSel?.sheet ?? sheetsRef.current[Math.min(cur, sheetsRef.current.length - 1)]?.id;
    if (target) placeCopies(target, clip, target === clip.from ? 0.025 : 0);
  };
  const recolorSel = (c: string) => editSel((s, l) => ({ ...s, ink: s.ink.map((st, i) => (l.strokes.includes(i) ? { ...st, color: c } : st)) }));
  const tidySel = () => {
    if (!liveSel) return;
    const s = sheetsRef.current.find((x) => x.id === liveSel.sheet);
    if (!s) return;
    const next = tidyWords(s.ink, liveSel.strokes, s.ratio, { lines: s.bg ? undefined : ruledLines(s.template, s.ratio) });
    if (!next) return toast('Nothing to tidy — tidying works on handwritten words');
    editSel((x) => ({ ...x, ink: next }));
  };

  /* ---------------------------------------------------------------- Pencil double-tap / squeeze, ⌘K commands */
  const pencilAct = (action: string) => {
    if (action === 'ignore') return;
    if (action === 'switchEraser') setTool(tool === 'eraser' ? (device.prev === 'eraser' ? 'pen' : device.prev) : 'eraser');
    else if (action === 'switchPrevious') setTool(device.prev === tool ? 'pen' : device.prev);
    else setSignal({ pop: 'colors', n: Date.now() });
  };
  const handlers = useRef({ pencilAct, paste, zoomTo, setTool });
  handlers.current = { pencilAct, paste, zoomTo, setTool };
  useEffect(() => {
    if (!active) return;
    const off = onPencil((e) => inFocusedWindow(viewBox.current) && handlers.current.pencilAct(e.action));
    const cmd = (e: Event) => {
      if (!inFocusedWindow(viewBox.current)) return;
      const c = (e as CustomEvent<NbCommand>).detail;
      const h = handlers.current;
      if (c.cmd === 'tool') h.setTool(c.tool);
      else if (c.cmd === 'colors') setSignal({ pop: 'colors', n: Date.now() });
      else if (c.cmd === 'penOptions') (h.setTool('pen'), setSignal({ pop: 'pen', n: Date.now() }));
      else if (c.cmd === 'zoom') h.zoomTo(c.to === 'reset' ? 1 : c.to === 'in' ? zoomRef.current * 1.25 : zoomRef.current / 1.25);
      else if (c.cmd === 'paste') h.paste();
      else if (c.cmd === 'laserMode') (h.setTool('laser'), setPrefs({ laserMode: c.mode }), toast(`Laser pointer: ${{ dot: 'dot', trail: 'trail', stay: 'stays, fades after you lift' }[c.mode]}`));
      else if (c.cmd === 'eraserMode') setPrefs({ eraserMode: prefs.eraserMode === 'stroke' ? 'segment' : 'stroke' });
      else if (c.cmd === 'tidyPage') {
        const s = sheetsRef.current[Math.min(cur, sheetsRef.current.length - 1)];
        const next = s && tidyWords(s.ink, s.ink.map((_, i) => i), s.ratio, { lines: s.bg ? undefined : ruledLines(s.template, s.ratio) });
        if (s && next) edit(s.id, (x) => ({ ...x, ink: next }));
        else toast('Nothing to tidy on this page');
      }
    };
    window.addEventListener(NB_EVENT, cmd);
    return () => {
      off();
      window.removeEventListener(NB_EVENT, cmd);
    };
  });
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;

  useEffect(() => {
    if (!active) return;
    const key = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest('input,textarea,[contenteditable]') || !inFocusedWindow(viewBox.current)) return;
      const mod = e.metaKey || e.ctrlKey;
      const k = e.key.toLowerCase();
      if (mod && k === 'z') {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
      } else if ((e.key === 'Backspace' || e.key === 'Delete') && (sel || liveSel)) {
        e.preventDefault();
        if (liveSel) deleteSel();
        else removeSel();
      } else if (mod && k === 'c' && liveSel) {
        e.preventDefault();
        copySel();
      } else if (mod && k === 'x' && liveSel) {
        e.preventDefault();
        copySel();
        deleteSel();
      } else if (mod && k === 'd' && liveSel) {
        e.preventDefault();
        duplicateSel();
      } else if (mod && k === 'v' && clip) {
        e.preventDefault();
        paste();
      } else if (e.key === 'Escape' && liveSel) setLsel(null);
      else if (!mod && !e.altKey) {
        // single letters pick tools, like GoodNotes / Procreate on a keyboard
        const t = ({ h: 'hand', p: 'pen', m: 'marker', e: 'eraser', s: 'shape', l: 'lasso', k: 'laser', t: 'text' } as Record<string, Tool>)[k];
        if (t) setTool(t);
      }
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  });

  /* ---------------------------------------------------------------- scrolling */
  const scrollTo = (i: number) => {
    const el = scroller.current?.querySelector<HTMLElement>(`[data-sheet="${i}"]`);
    if (el && scroller.current) scroller.current.scrollTo({ top: el.offsetTop - 16, behavior: 'smooth' });
  };
  const onScroll = () => {
    const el = scroller.current;
    if (!el) return;
    const mid = el.scrollTop + el.clientHeight / 3;
    const all = Array.from(el.querySelectorAll<HTMLElement>('[data-sheet]'));
    const at = all.findIndex((p) => p.offsetTop + p.offsetHeight > mid);
    if (at >= 0 && at !== cur) setCur(at);
  };
  /** the hand tool: a mouse drags the pages around */
  const handPan = (e: RPointerEvent) => {
    if (tool !== 'hand' || e.pointerType !== 'mouse' || e.button !== 0) return;
    if ((e.target as HTMLElement).closest('.nb-obj, .nb-pop, .nb-sheet-foot, .cm-col, .pin-place, button, textarea, input')) return;
    const el = scroller.current!;
    const sx = e.clientX, sy = e.clientY, top = el.scrollTop, left = el.scrollLeft;
    el.classList.add('panning');
    const mv = (ev: PointerEvent) => {
      el.scrollTop = top - (ev.clientY - sy);
      el.scrollLeft = left - (ev.clientX - sx);
    };
    const up = () => {
      el.classList.remove('panning');
      window.removeEventListener('pointermove', mv);
      window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', mv);
    window.addEventListener('pointerup', up);
  };

  /* ---------------------------------------------------------------- objects on a page */
  const removeSel = () => {
    if (!sel) return;
    edit(sel.sheet, (s) => (sel.kind === 'image' ? { ...s, images: (s.images ?? []).filter((m) => m.id !== sel.id) } : { ...s, texts: (s.texts ?? []).filter((t) => t.id !== sel.id) }));
    setSel(null);
  };
  const insertImages = async (asPages: boolean) => {
    const files = await pickFiles('image/*');
    if (!files.length) return;
    const at = Math.min(cur, sheetsRef.current.length - 1);
    const added: Sheet[] = [];
    for (const f of files) {
      const fileId = await storeFile(f);
      const { w, h } = await imageSize(f);
      if (asPages) added.push({ ...newSheet('blank', h / w), bg: { fileId, kind: 'image' } });
      else {
        const s = sheetsRef.current[at];
        if (!s) continue;
        const iw = 0.6;
        const ih = (iw * (h / w)) / s.ratio;
        const img: PlacedImage = { id: uid('m'), fileId, x: 0.2, y: Math.max(0.04, 0.5 - ih / 2), w: iw, h: Math.min(ih, 0.9) };
        edit(s.id, (x) => ({ ...x, images: [...(x.images ?? []), img] }));
        setSel({ sheet: s.id, kind: 'image', id: img.id });
        setTool('hand');
      }
    }
    if (added.length) insertAfter(at, added);
  };
  const askPdf = async (fileId: string, title: string) => {
    try {
      const doc = await loadPdf(fileId);
      setPdfAsk({ fileId, pages: doc.numPages, title });
    } catch (e) {
      toast(`Couldn't open the PDF: ${(e as Error).message}`);
    }
  };
  const insertPdfFromDevice = async () => {
    const [f] = await pickFiles('.pdf,application/pdf');
    if (!f) return;
    await askPdf(await storeFile(f), f.name);
  };

  /* ---------------------------------------------------------------- what a page can do (always the latest, so pages needn't render again) */
  const sheetApi = useRef<SheetApi>(null as unknown as SheetApi);
  sheetApi.current = {
    onSel: setSel,
    onPreview: setPreview,
    onLasso: lassoOn,
    onApplySel: applyMat,
    selActions: { recolor: recolorSel, tidy: tidySel, duplicate: duplicateSel, copy: copySel, cut: () => (copySel(), deleteSel()), del: deleteSel },
    onInk: (id, next) => edit(id, (x) => ({ ...x, ink: next }), true, true),
    onGestureEnd: (t) => t === 'eraser' && prefs.eraserAuto && tool === 'eraser' && setTool(device.prev === 'eraser' ? 'pen' : device.prev),
    onImage: (sheet, id, patch, undoable) => edit(sheet, (x) => ({ ...x, images: (x.images ?? []).map((m) => (m.id === id ? { ...m, ...patch } : m)) }), undoable),
    onText: (sheet, id, patch, undoable) => edit(sheet, (x) => ({ ...x, texts: (x.texts ?? []).map((t) => (t.id === id ? { ...t, ...patch } : t)) }), undoable),
    onAddText: (sheet, x, y) => {
      const t: SheetText = { id: uid('t'), x, y, w: 0.5, text: '', color: prefs.penColor, size: 1 };
      edit(sheet, (sh) => ({ ...sh, texts: [...(sh.texts ?? []), t] }));
      setSel({ sheet, kind: 'text', id: t.id });
    },
    onDropEmptyText: (sheet, id) => edit(sheet, (x) => ({ ...x, texts: (x.texts ?? []).filter((t) => t.id !== id) }), false),
    onRemoveSel: removeSel,
    onMenu: (sheet, open) => setMenu(open ? { sheet } : null),
    onPaper: (sheet, p) => edit(sheet, (x) => withPaper(x, p, pp.papers)),
    onDefaultPaper: (paper) => pp.setDefault(paper),
    onDuplicate: (sheet) => {
      const i = sheetsRef.current.findIndex((x) => x.id === sheet);
      const s = sheetsRef.current[i];
      if (s) insertAfter(i, [{ ...s, id: uid('s'), images: s.images?.map((m) => ({ ...m, id: uid('m') })), texts: s.texts?.map((t) => ({ ...t, id: uid('t') })) }]);
    },
    onMove: (sheet, d) => {
      const list = [...sheetsRef.current];
      const i = list.findIndex((x) => x.id === sheet), j = i + d;
      if (i < 0 || j < 0 || j >= list.length) return;
      [list[i], list[j]] = [list[j], list[i]];
      save(list);
    },
    onDelete: (sheet) => {
      const s = sheetsRef.current.find((x) => x.id === sheet);
      if (!s) return;
      if (sheetsRef.current.length === 1) return save([sheetOf(paperOf(s) || pp.paper, pp.papers)]);
      save(sheetsRef.current.filter((x) => x.id !== sheet));
      toast('Page deleted', { label: 'Undo', run: () => undo() });
    },
  };

  const inkTool: InkTool = tool === 'hand' || tool === 'text' ? 'none' : tool;
  const inkOpts = useMemo<InkOptions>(() => ({
    pen: prefs.pen,
    smoothing: prefs.smoothing,
    holdToShape: prefs.holdToShape,
    shape: prefs.shape,
    shapeFill: prefs.shapeFill,
    eraser: { mode: prefs.eraserMode, size: prefs.eraserSize, markerOnly: prefs.eraserMarkerOnly },
    laserColor: prefs.laserColor,
    laserMode: prefs.laserMode,
    fingerDraws: device.finger,
    tidy: prefs.tidy,
  }), [prefs, device.finger]);
  const inkColor = tool === 'marker' ? prefs.markerColor : prefs.penColor;
  const inkSize = tool === 'marker' ? prefs.markerSize : prefs.penSize;
  const libraryPdfs = data.items.filter((i) => i.kind === 'pdf' && i.fileId && !i.space);

  // on the iPhone they stand in the row of the tabs, so the pens have one row for themselves
  const buttons = (
        <ToolBar
          kind="notebook"
          row={!!slot}
          mark={review.mark}
          items={[
            { id: 'image', node: (
          <div className="nb-menu-wrap">
            <button
              className="btn small nb-icon-btn"
              onClick={() => setMenu(menu === 'insert' ? null : 'insert')}
              aria-expanded={menu === 'insert'}
              title="Insert an image, a photo or PDF pages"
              aria-label="Insert"
            >
              <Icon name="image" size={17} />
            </button>
            {menu === 'insert' && (
              <div className="nb-pop" role="menu" ref={fitInView}>
                <button role="menuitem" onClick={() => (setMenu(null), void insertImages(false))}>
                  <Icon name="image" size={15} /> Image or photo on this page
                </button>
                <button role="menuitem" onClick={() => (setMenu(null), void insertImages(true))}>
                  <Icon name="camera" size={15} /> Image as a new page
                </button>
                <button role="menuitem" onClick={() => (setMenu(null), void insertPdfFromDevice())}>
                  <Icon name="pdf" size={15} /> PDF pages…
                </button>
                <button role="menuitem" disabled={!libraryPdfs.length} onClick={() => (setMenu(null), setLibPick(true))}>
                  <Icon name="folder" size={15} /> Pages of a PDF in the Library…
                </button>
              </div>
            )}
          </div>
            ) },
            { id: 'paper', node: (
          <div className="nb-menu-wrap">
            <button
              className="btn small nb-icon-btn"
              onClick={() => setMenu(menu === 'paper' ? null : 'paper')}
              aria-expanded={menu === 'paper'}
              title="Paper for this page, new pages and new notebooks"
              aria-label="Paper"
            >
              <PaperIcon />
            </button>
            {menu === 'paper' && (
              <div className="nb-pop nb-paper-pop" role="dialog" aria-label="Paper for this page and new pages" ref={fitInView}>
                <p className="nb-pop-k">This page, new pages and notebooks use</p>
                <PaperPicker
                  value={pp.paper}
                  papers={pp.papers}
                  busy={pp.busy}
                  onPick={(id) => (pp.setDefault(id), paperHere(id, pp.papers), setMenu(null))}
                  onImport={() =>
                    void pp.importOne().then((r) => {
                      if (!r) return;
                      pp.setDefault(r.id);
                      paperHere(r.id, [...pp.papers, r.paper]);
                    })
                  }
                />
              </div>
            )}
          </div>
            ) },
            { id: 'add', node: (
          <button className="btn small primary" onClick={() => (setMenu(null), insertAfter(Math.min(cur, sheets.length - 1), [sheetOf(pp.paper, pp.papers)]))} title="Add a page after this one on the default paper" aria-label="Add a page">
            <Icon name="plus" size={14} /> <span>Page</span>
          </button>
            ) },
            { id: 'pages', node: (
          <span className="tb-text">
            {Math.min(cur + 1, sheets.length)} / {sheets.length}
          </span>
            ) },
            { id: 'spot', node: pins.button },
            { id: 'comments', node: <CommentsToggle item={item} /> },
            { id: 'history', node: <HistoryToggle /> },
            review.item,
            ...docButtons,
          ]}
        />
  );
  return (
    <div
      ref={viewBox}
      className={`nb-view nbt-${pins.placing ? 'comment' : tool}`}
      onPointerDown={(e) => {
        const t = e.target as HTMLElement;
        if (!t.closest('.nb-obj, .nb-objbar, .nb-pop, .view-toolbar')) setSel(null);
        // a press anywhere outside an open menu closes it
        if (menu && !t.closest('.nb-pop, .nb-menu-wrap')) setMenu(null);
      }}
    >
      <div className="view-toolbar nb-toolbar">
        <div className="tb-group">
          <button className="tb-btn" title="Undo (⌘Z, double tap with two fingers)" aria-label="Undo" onClick={() => undo()}>
            <Icon name="undo" size={16} />
          </button>
          <button className="tb-btn flip nb-redo" title="Redo (⇧⌘Z, double tap with three fingers)" aria-label="Redo" onClick={() => redo()}>
            <Icon name="undo" size={16} />
          </button>
          <InkToolbar
            tool={tool}
            onTool={(t) => (pins.stop(), setTool(t))}
            prefs={prefs}
            set={setPrefs}
            finger={device.finger}
            onFinger={(v) => setDevice({ finger: v })}
            pasteable={hasClip}
            onPaste={paste}
            signal={signal}
          />
        </div>
        {slot ? slot.el && createPortal(buttons, slot.el) : buttons}
      </div>

      <div className="pins-row">
      <div className="pins-stage">
      <DocScroll pane=".nb-scroll" />
      <div className="nb-scroll pins-host" ref={scrollPane} onScroll={onScroll} onPointerDown={handPan}>
        <LeftOff item={item} pane={scrollEl} mode={{ kind: 'pages', sel: '.nb-sheet-wrap' }} active={active} />
        <div className="nb-pages" ref={pagesEl}>
          {sheets.map((s, i) => (
            <SheetView
              key={s.id}
              pins={pins}
              index={i}
              sheet={s}
              width={pageW}
              tool={tool}
              inkTool={inkTool}
              inkOpts={inkOpts}
              color={inkColor}
              size={inkSize}
              sel={sel?.sheet === s.id ? sel : null}
              lsel={liveSel?.sheet === s.id ? liveSel : null}
              preview={liveSel?.sheet === s.id ? preview : null}
              selColors={prefs.penColors}
              menuOpen={typeof menu === 'object' && menu?.sheet === s.id}
              paper={paperOf(s)}
              papers={pp.papers}
              isDefault={paperOf(s) === pp.paper}
              api={sheetApi}
            />
          ))}
          <button className="nb-add-end" onClick={() => insertAfter(sheets.length - 1, [sheetOf(pp.paper, pp.papers)])}>
            <Icon name="plus" size={16} /> Add a page
          </button>
        </div>
        {pins.column}
      </div>
      {/* fingers zoom on the iPad, a mouse needs the buttons */}
      {!NATIVE && <div className="nb-zoom">
        <button aria-label="Zoom out" title="Zoom out" onClick={() => zoomTo(zoom / 1.25)}>
          <Icon name="zoomOut" size={15} />
        </button>
        <button className="nb-zoom-v" title="Back to 100 %" onClick={() => zoomTo(1)}>
          {Math.round(zoom * 100)} %
        </button>
        <button aria-label="Zoom in" title="Zoom in" onClick={() => zoomTo(zoom * 1.25)}>
          <Icon name="zoomIn" size={15} />
        </button>
      </div>}
      </div>
      {pins.side && <CommentSidebar item={item} />}
      </div>

      {pdfAsk && (
        <PdfPagesDialog
          info={pdfAsk}
          onClose={() => setPdfAsk(null)}
          onInsert={async (pages) => {
            const add = await pdfSheets(pdfAsk.fileId, pages);
            setPdfAsk(null);
            insertAfter(Math.min(cur, sheetsRef.current.length - 1), add);
            toast(`Added ${add.length} page${add.length === 1 ? '' : 's'} from ${pdfAsk.title}`);
          }}
        />
      )}
      {libPick && (
        <div className="nb-dialog-back" onClick={() => setLibPick(false)}>
          <div className="nb-dialog" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Pick a PDF">
            <h3>Pages from a PDF in your Library</h3>
            <div className="nb-liblist">
              {libraryPdfs.map((p) => (
                <button
                  key={p.id}
                  onClick={() => {
                    setLibPick(false);
                    void askPdf(p.fileId!, p.title);
                  }}
                >
                  <Icon name="pdf" size={16} /> <span>{p.title}</span>
                  {p.pages ? <small>{p.pages} pages</small> : null}
                </button>
              ))}
            </div>
            <div className="nb-dialog-acts">
              <button className="btn" onClick={() => setLibPick(false)}>
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ one page */
interface SheetApi {
  onSel: (s: Sel) => void;
  onPreview: (m: Mat | null) => void;
  onLasso: (s: Sheet, poly: Pt[]) => void;
  onApplySel: (m: Mat) => void;
  selActions: { recolor: (c: string) => void; tidy: () => void; duplicate: () => void; copy: () => void; cut: () => void; del: () => void };
  onInk: (sheet: string, next: InkStroke[]) => void;
  onGestureEnd: (t: InkTool) => void;
  onImage: (sheet: string, id: string, patch: Partial<PlacedImage>, undoable: boolean) => void;
  onText: (sheet: string, id: string, patch: Partial<SheetText>, undoable: boolean) => void;
  onAddText: (sheet: string, x: number, y: number) => void;
  onDropEmptyText: (sheet: string, id: string) => void;
  onRemoveSel: () => void;
  onMenu: (sheet: string, open: boolean) => void;
  onPaper: (sheet: string, p: string) => void;
  onDefaultPaper: (p: string) => void;
  onDuplicate: (sheet: string) => void;
  onMove: (sheet: string, d: -1 | 1) => void;
  onDelete: (sheet: string) => void;
}
interface SheetProps {
  pins: Pins;
  index: number;
  sheet: Sheet;
  width: number;
  tool: Tool;
  inkTool: InkTool;
  inkOpts: InkOptions;
  color: string;
  size: number;
  sel: Sel;
  lsel: LassoSel | null;
  preview: Mat | null;
  selColors: string[];
  menuOpen: boolean;
  paper: string;
  papers: PaperTemplate[];
  isDefault: boolean;
  api: { current: SheetApi };
}
/** a page renders again only when something on it changed: after a stroke that is one page, not the whole notebook */
const noPins = (p: Pins) => !p.placing && !p.list.length && !p.drag;
const SheetView = memo(SheetViewInner, (a, b) => (Object.keys(b) as (keyof SheetProps)[]).every((k) => a[k] === b[k] || (k === 'pins' && noPins(a.pins) && noPins(b.pins))));

function SheetViewInner({ pins, index, sheet, width, tool, inkTool, inkOpts, color, size, sel, lsel, preview, selColors, menuOpen, paper, papers, isDefault, api }: SheetProps) {
  const id = sheet.id;
  const onSel = (x: Sel) => api.current.onSel(x);
  const onInk = useCallback((next: InkStroke[]) => api.current.onInk(id, next), [api, id]);
  const onGestureEnd = useCallback((t: InkTool) => api.current.onGestureEnd(t), [api]);
  const onImage = (m: string, patch: Partial<PlacedImage>, undoable: boolean) => api.current.onImage(id, m, patch, undoable);
  const onText = (t: string, patch: Partial<SheetText>, undoable: boolean) => api.current.onText(id, t, patch, undoable);
  const onMenu = (open: boolean) => api.current.onMenu(id, open);
  const box = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(index < 3);
  // on paper the strokes are lines, not bitmaps
  const [print, setPrint] = useState(false);
  const opts = useMemo(() => ({ ...inkOpts, template: sheet.bg ? undefined : sheet.template }), [inkOpts, sheet.bg, sheet.template]);
  const selSet = useMemo(() => (lsel ? new Set(lsel.strokes) : undefined), [lsel]);
  const height = width * sheet.ratio;
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    let all = false;
    const io = new IntersectionObserver(([e]) => !all && setVisible(e.isIntersecting), { rootMargin: '1200px 0px' });
    io.observe(el);
    // printing: every page shows its paper until the notebook is closed
    const renderAll = () => {
      all = true;
      setVisible(true);
      setPrint(true);
    };
    window.addEventListener(NB_RENDER_ALL, renderAll);
    return () => {
      io.disconnect();
      window.removeEventListener(NB_RENDER_ALL, renderAll);
    };
  }, []);

  /** drag (move or resize) an object in page coordinates */
  const drag = (e: RPointerEvent, start: { x: number; y: number; w?: number; h?: number }, mode: 'move' | 'resize', apply: (p: { x: number; y: number; w?: number; h?: number }, done: boolean) => void) => {
    if (tool !== 'hand' && tool !== 'text') return;
    if (e.pointerType === 'pen' && tool !== 'hand') return;
    e.stopPropagation();
    e.preventDefault();
    const sx = e.clientX, sy = e.clientY;
    let last = start;
    const mv = (ev: PointerEvent) => {
      const dx = (ev.clientX - sx) / width;
      const dy = (ev.clientY - sy) / height;
      if (mode === 'move') last = { ...start, x: Math.max(-0.2, Math.min(1, start.x + dx)), y: Math.max(-0.2, Math.min(1, start.y + dy)) };
      else {
        const w = Math.max(0.06, (start.w ?? 0.3) + dx);
        last = { ...start, w, h: start.h !== undefined ? (start.h * w) / (start.w ?? 1) : undefined };
      }
      apply(last, false);
    };
    const up = () => {
      window.removeEventListener('pointermove', mv);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      apply(last, true);
    };
    window.addEventListener('pointermove', mv);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  };
  // live position while dragging, saved once at the end (one undo step)
  const [live, setLive] = useState<{ id: string; x: number; y: number; w?: number; h?: number } | null>(null);

  const pageTap = (e: RPointerEvent) => {
    if (tool !== 'text' || e.pointerType === 'pen') return;
    if ((e.target as HTMLElement).closest('.nb-obj, .nb-sheet-menu, .nb-pop, [data-pin], .pin-place')) return;
    const r = box.current!.getBoundingClientRect();
    api.current.onAddText(id, Math.min(0.9, (e.clientX - r.left) / r.width), Math.min(0.95, (e.clientY - r.top) / r.height));
  };

  return (
    <div className="nb-sheet-wrap" data-sheet={index} style={{ width }}>
      <div
        ref={box}
        data-sheet-id={sheet.id}
        data-pin-surface={sheet.id}
        data-zoom-anchor
        className={`nb-sheet paper-${sheet.bg ? 'none' : sheet.template} ${sheet.dark ? 'dark' : ''}`}
        style={{ width, height, ['--u' as string]: `${width / 1000}px` } as CSSProperties}
        onPointerUp={pageTap}
      >
        {sheet.bg && visible && (sheet.bg.kind === 'pdf' ? <PdfBg fileId={sheet.bg.fileId} page={sheet.bg.page ?? 1} width={width} height={height} /> : <ImgBg fileId={sheet.bg.fileId} />)}
        {(sheet.images ?? []).map((m) => {
          const picked = !!lsel?.images.includes(m.id);
          const p = live?.id === m.id ? { ...m, ...live } : picked && preview ? moveRect(m, preview, sheet.ratio) : m;
          const on = sel?.kind === 'image' && sel.id === m.id;
          return (
            <div
              key={m.id}
              data-obj={m.id}
              className={`nb-obj nb-img ${on ? 'on' : ''} ${picked ? 'lpicked' : ''}`}
              style={{ left: `${p.x * 100}%`, top: `${p.y * 100}%`, width: `${p.w * 100}%`, height: `${p.h * 100}%` }}
              onDoubleClick={(e) => {
                const img = e.currentTarget.querySelector('img');
                if (img) openPictureViewer(img);
              }}
              onPointerDown={(e) => {
                if (tool !== 'hand') return;
                onSel({ sheet: sheet.id, kind: 'image', id: m.id });
                drag(e, m, 'move', (q, done) => (done ? (setLive(null), onImage(m.id, { x: q.x, y: q.y }, true)) : setLive({ id: m.id, ...q })));
              }}
            >
              {visible && <ImgFill fileId={m.fileId} />}
              {on && (
                <span
                  className="nb-handle"
                  onPointerDown={(e) => drag(e, m, 'resize', (q, done) => (done ? (setLive(null), onImage(m.id, { w: q.w, h: q.h }, true)) : setLive({ id: m.id, ...q })))}
                />
              )}
            </div>
          );
        })}
        {(sheet.texts ?? []).map((t) => {
          const picked = !!lsel?.texts.includes(t.id);
          const sc = picked && preview ? Math.sqrt(Math.abs(preview[0] * preview[3] - preview[1] * preview[2])) : 1;
          const p = live?.id === t.id ? { ...t, ...live } : picked && preview ? moveRect(t, preview, sheet.ratio) : t;
          const on = sel?.kind === 'text' && sel.id === t.id;
          return (
            <div
              key={t.id}
              data-obj={t.id}
              className={`nb-obj nb-text ${on ? 'on' : ''} ${picked ? 'lpicked' : ''}`}
              style={{ left: `${p.x * 100}%`, top: `${p.y * 100}%`, width: `${(p.w ?? 0.5) * 100}%`, fontSize: (t.size ?? 1) * sc * width * 0.022, color: t.color }}
            >
              <span
                className="nb-grip"
                onPointerDown={(e) => {
                  onSel({ sheet: sheet.id, kind: 'text', id: t.id });
                  drag(e, t, 'move', (q, done) => (done ? (setLive(null), onText(t.id, { x: q.x, y: q.y }, true)) : setLive({ id: t.id, ...q })));
                }}
              />
              <AutoText
                value={t.text}
                autoFocus={on && !t.text}
                onFocus={() => onSel({ sheet: sheet.id, kind: 'text', id: t.id })}
                onChange={(v) => onText(t.id, { text: v }, false)}
                onBlur={(v) => !v.trim() && api.current.onDropEmptyText(id, t.id)}
              />
              {on && (
                <span
                  className="nb-handle"
                  onPointerDown={(e) => drag(e, { x: t.x, y: t.y, w: t.w }, 'resize', (q, done) => (done ? (setLive(null), onText(t.id, { w: q.w }, true)) : setLive({ id: t.id, x: t.x, y: t.y, w: q.w })))}
                />
              )}
            </div>
          );
        })}
        <InkSurface
          strokes={visible ? sheet.ink : NO_INK}
          ratio={sheet.ratio}
          tool={inkTool}
          color={color}
          size={size}
          opts={opts}
          onChange={onInk}
          onLasso={(poly) => api.current.onLasso(sheet, poly)}
          onGestureEnd={onGestureEnd}
          selected={selSet}
          preview={preview}
          tiles={!print}
        />
        {lsel && (
          <SelectionFrame
            sheet={sheet}
            sel={lsel}
            width={width}
            host={box.current}
            colors={selColors}
            onPreview={(m) => api.current.onPreview(m)}
            onApply={(m) => api.current.onApplySel(m)}
            onRecolor={(c) => api.current.selActions.recolor(c)}
            onTidy={() => api.current.selActions.tidy()}
            onDuplicate={() => api.current.selActions.duplicate()}
            onCopy={() => api.current.selActions.copy()}
            onCut={() => api.current.selActions.cut()}
            onDelete={() => api.current.selActions.del()}
          />
        )}
        <PinLayer pins={pins} sheet={sheet.id} />
        {sel && (
          <div className="nb-objbar" data-ink-ignore>
            <button className="btn small" onClick={() => api.current.onRemoveSel()}>
              <Icon name="trash" size={13} /> Delete
            </button>
          </div>
        )}
      </div>
      <div className="nb-sheet-foot">
        <span>{index + 1}</span>
        <div className="nb-menu-wrap">
          <button className="tb-btn nb-sheet-menu" aria-label={`Page ${index + 1} options`} onClick={() => onMenu(!menuOpen)}>
            <Icon name="menu" size={15} />
          </button>
          {menuOpen && (
            <div className="nb-pop up" role="menu">
              {(!sheet.bg || paper) && (
                <>
                  <PaperPicker value={paper} papers={papers} onPick={(p) => api.current.onPaper(id, p)} />
                  <button role="menuitem" disabled={isDefault} onClick={() => (onMenu(false), api.current.onDefaultPaper(paper))}>
                    <Icon name="check" size={14} /> {isDefault ? 'This paper is the default' : 'Use this paper for new pages'}
                  </button>
                </>
              )}
              <button role="menuitem" onClick={() => (onMenu(false), api.current.onDuplicate(id))}>
                <Icon name="copy" size={14} /> Duplicate page
              </button>
              <button role="menuitem" onClick={() => (onMenu(false), api.current.onMove(id, -1))}>
                <Icon name="chevronLeft" size={14} className="rot90" /> Move up
              </button>
              <button role="menuitem" onClick={() => (onMenu(false), api.current.onMove(id, 1))}>
                <Icon name="chevronRight" size={14} className="rot90" /> Move down
              </button>
              <button role="menuitem" className="danger" onClick={() => (onMenu(false), api.current.onDelete(id))}>
                <Icon name="trash" size={14} /> Delete page
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function AutoText({ value, autoFocus, onChange, onFocus, onBlur }: { value: string; autoFocus?: boolean; onChange: (v: string) => void; onFocus: () => void; onBlur: (v: string) => void }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = '0';
    el.style.height = `${el.scrollHeight}px`;
  }, [value]);
  return <textarea ref={ref} className="nb-textarea" rows={1} autoFocus={autoFocus} value={value} placeholder="Type…" onChange={(e) => onChange(e.target.value)} onFocus={onFocus} onBlur={(e) => onBlur(e.target.value)} />;
}

function ImgFill({ fileId }: { fileId: string }) {
  const src = useFileUrl(fileId);
  return src ? <img src={src} alt="" draggable={false} /> : <span className="nb-loading" />;
}
function ImgBg({ fileId }: { fileId: string }) {
  const src = useFileUrl(fileId);
  return src ? <img className="nb-bg" src={src} alt="" draggable={false} /> : <span className="nb-loading" />;
}

function PdfBg({ fileId, page, width, height }: { fileId: string; page: number; width: number; height: number }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    let cancelled = false;
    let task: { cancel: () => void; promise: Promise<unknown> } | null = null;
    void loadPdf(fileId)
      .then((doc) => doc.getPage(page))
      .then((p) => {
        if (cancelled || !canvas.current) return;
        const v1 = p.getViewport({ scale: 1 });
        const vp = p.getViewport({ scale: width / v1.width });
        const dpr = Math.min(window.devicePixelRatio || 1, Math.sqrt(16e6 / (vp.width * vp.height)));
        // drawn beside the shown one and then swapped in: after zooming the page sharpens instead of going blank
        const c = document.createElement('canvas');
        c.width = Math.floor(vp.width * dpr);
        c.height = Math.floor(vp.height * dpr);
        task = p.render({ canvas: c, viewport: vp, transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined });
        task.promise
          .then(() => {
            const to = canvas.current;
            if (cancelled || !to) return;
            to.width = c.width;
            to.height = c.height;
            to.getContext('2d')?.drawImage(c, 0, 0);
            to.dataset.drawn = '1';
          })
          .catch(() => undefined);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
      task?.cancel();
    };
  }, [fileId, page, width]);
  return <canvas ref={canvas} className="nb-bg" style={{ width, height }} />;
}

function PdfPagesDialog({ info, onClose, onInsert }: { info: { pages: number; title: string }; onClose: () => void; onInsert: (pages?: number[]) => void }) {
  const [range, setRange] = useState('');
  const [busy, setBusy] = useState(false);
  const pages = parsePages(range, info.pages);
  return (
    <div className="nb-dialog-back" onClick={onClose}>
      <div className="nb-dialog" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Insert PDF pages">
        <h3>Insert pages from “{info.title}”</h3>
        <p className="muted">
          {info.pages} page{info.pages === 1 ? '' : 's'}. They become pages of this notebook you can write on.
        </p>
        <label className="nb-range">
          Pages <input value={range} onChange={(e) => setRange(e.target.value)} placeholder={`All (or e.g. 1-3, 5)`} inputMode="numeric" />
        </label>
        <div className="nb-dialog-acts">
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button
            className="btn primary"
            disabled={busy || (!!range.trim() && !pages.length)}
            onClick={() => {
              setBusy(true);
              onInsert(range.trim() ? pages : undefined);
            }}
          >
            {busy ? 'Adding…' : `Insert ${range.trim() ? pages.length : info.pages} page${(range.trim() ? pages.length : info.pages) === 1 ? '' : 's'}`}
          </button>
        </div>
      </div>
    </div>
  );
}

/** the Paper button: a sheet with a dashed edge and a few lines of writing. The dashes are drawn one by one (corners
 *  plus short runs along the sides) in the icons' own stroke, so they stay crisp at 17 px */
function PaperIcon() {
  return (
    <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M4.5 6.5V5a2.5 2.5 0 0 1 2.5-2.5h1.5M15.5 2.5H17A2.5 2.5 0 0 1 19.5 5v1.5M19.5 17.5V19a2.5 2.5 0 0 1-2.5 2.5h-1.5M8.5 21.5H7A2.5 2.5 0 0 1 4.5 19v-1.5" />
      <path d="M11 2.5h2M11 21.5h2M4.5 11v2M19.5 11v2" />
      <path d="M9 8.5h6M9 12h6M9 15.5h3.5" />
    </svg>
  );
}
