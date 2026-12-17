/*
 * Notebook (GoodNotes-style, item.kind 'notebook', lib/notebook.ts): pages of paper in a scrolling column.
 *   Tools   hand (fingers scroll; tap / drag images and text boxes), pen, marker, eraser, text box. The Apple Pencil
 *           always draws (InkSurface), even with the hand tool picked; fingers scroll once a Pencil was used.
 *   Pages   + Page adds a page on the default paper (no question); the Paper menu picks that default (light, dark or an
 *           imported custom paper, settings.notebook) and imports papers; each page's ⋯ menu: paper, duplicate,
 *           move, delete.
 *   Insert  an image or photo onto the page, an image as a new page, the pages of a PDF (from the device or from a
 *           PDF in the Library, all or a range like "1-3, 5") as pages you write on.
 *   Undo / redo (⌘Z / ⇧⌘Z) for everything; pinch zooms.
 */
import { useCallback, useEffect, useRef, useState, type CSSProperties, type PointerEvent as RPointerEvent } from 'react';
import type { InkStroke, Item, PlacedImage, Sheet, SheetText } from '../types';
import { useStore } from '../store';
import { useFileUrl } from '../lib/api';
import { uid } from '../lib/ids';
import { imageSize, loadPdf, NB_RENDER_ALL, newSheet, paperOf, parsePages, pdfSheets, pickFiles, sheetOf, storeFile, withPaper } from '../lib/notebook';
import { PaperPicker, usePapers } from '../components/PaperPicker';
import { usePinchZoom } from '../lib/pinch';
import { Icon } from '../components/Icon';
import { InkSurface, type InkTool } from '../components/InkSurface';
import { toast } from '../components/Toast';

type Tool = 'hand' | 'pen' | 'marker' | 'eraser' | 'text';
const PEN_COLORS = ['#1f2340', '#f4f4f8', '#d6453d', '#2f6fdb', '#2b9a66', '#8a4fd8'];
const MARKER_COLORS = ['#ffe14d', '#7ef0a8', '#7cc8ff', '#ff9ccf'];
const SIZES = [0.6, 1, 1.8];
type Sel = { sheet: string; kind: 'image' | 'text'; id: string } | null;

export function NotebookView({ item, active }: { item: Item; active: boolean }) {
  const { data, update } = useStore();
  const sheets = item.sheets ?? [];
  const [tool, setTool] = useState<Tool>('pen');
  // on dark paper the pen starts white
  const [penColor, setPenColor] = useState(() => (sheets[0]?.dark ? PEN_COLORS[1] : PEN_COLORS[0]));
  const pp = usePapers();
  const [markerColor, setMarkerColor] = useState(MARKER_COLORS[0]);
  const [size, setSize] = useState(1);
  const [zoom, setZoom] = useState(1);
  const [width, setWidth] = useState(800);
  const [cur, setCur] = useState(0);
  const [sel, setSel] = useState<Sel>(null);
  const [menu, setMenu] = useState<null | 'paper' | 'insert' | { sheet: string }>(null);
  const [pdfAsk, setPdfAsk] = useState<{ fileId: string; pages: number; title: string } | null>(null);
  const [libPick, setLibPick] = useState(false);
  const scroller = useRef<HTMLDivElement>(null);
  const pagesEl = useRef<HTMLDivElement>(null);
  const past = useRef<Sheet[][]>([]);
  const future = useRef<Sheet[][]>([]);
  const sheetsRef = useRef(sheets);
  sheetsRef.current = sheets;

  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    setWidth(el.clientWidth);
    return () => ro.disconnect();
  }, []);
  usePinchZoom(scroller, pagesEl, zoom, setZoom, [], 0.5, 3);
  const pageW = Math.max(260, Math.min(width - 32, 900)) * zoom;

  /* ---------------------------------------------------------------- changes (undoable) */
  const save = useCallback(
    (next: Sheet[], undoable = true) => {
      if (undoable) {
        past.current.push(sheetsRef.current);
        if (past.current.length > 100) past.current.shift();
        future.current = [];
      }
      sheetsRef.current = next;
      update((d) => ({ ...d, items: d.items.map((i) => (i.id === item.id ? { ...i, sheets: next, updatedAt: Date.now(), lastOpenedAt: Date.now() } : i)) }));
    },
    [item.id, update],
  );
  const edit = (id: string, fn: (s: Sheet) => Sheet, undoable = true) => save(sheetsRef.current.map((s) => (s.id === id ? fn(s) : s)), undoable);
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
  const insertAfter = (at: number, add: Sheet[]) => {
    const list = [...sheetsRef.current];
    list.splice(at + 1, 0, ...add);
    save(list);
    window.setTimeout(() => scrollTo(at + 1), 80);
  };

  useEffect(() => {
    if (!active) return;
    const key = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest('input,textarea,[contenteditable]')) return;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
      } else if ((e.key === 'Backspace' || e.key === 'Delete') && sel) {
        e.preventDefault();
        removeSel();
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

  const inkTool: InkTool = tool === 'pen' || tool === 'marker' || tool === 'eraser' ? tool : 'none';
  const libraryPdfs = data.items.filter((i) => i.kind === 'pdf' && i.fileId && !i.space);

  return (
    <div
      className={`nb-view nbt-${tool}`}
      onPointerDown={(e) => {
        const t = e.target as HTMLElement;
        if (!t.closest('.nb-obj, .nb-objbar, .nb-pop, .view-toolbar')) setSel(null);
        // a press anywhere outside an open menu closes it
        if (menu && !t.closest('.nb-pop, .nb-menu-wrap')) setMenu(null);
      }}
    >
      <div className="view-toolbar">
        <div className="tb-group">
          {(
            [
              ['hand', 'hand', 'Hand: scroll, move images and text'],
              ['pen', 'pen', 'Pen'],
              ['marker', 'marker', 'Highlighter'],
              ['eraser', 'eraser', 'Eraser'],
              ['text', 'text', 'Text box: tap the page'],
            ] as const
          ).map(([t, icon, label]) => (
            <button key={t} className={`tb-btn ${tool === t ? 'on' : ''}`} title={label} aria-label={label} onClick={() => setTool(t)}>
              <Icon name={icon} size={16} />
            </button>
          ))}
          {tool !== 'eraser' && (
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
          {(tool === 'pen' || tool === 'marker') && (
            <span className="nb-sizes">
              {SIZES.map((z) => (
                <button key={z} className={`nb-size ${size === z ? 'on' : ''}`} onClick={() => setSize(z)} aria-label={`Width ${z}`}>
                  <span style={{ width: 4 + z * 5, height: 4 + z * 5 }} />
                </button>
              ))}
            </span>
          )}
          <button className="tb-btn" title="Undo (⌘Z)" aria-label="Undo" onClick={undo}>
            <Icon name="undo" size={16} />
          </button>
          <button className="tb-btn flip" title="Redo (⇧⌘Z)" aria-label="Redo" onClick={redo}>
            <Icon name="undo" size={16} />
          </button>
        </div>
        <div className="tb-group">
          <div className="nb-menu-wrap">
            <button className="btn small" onClick={() => setMenu(menu === 'insert' ? null : 'insert')} aria-expanded={menu === 'insert'}>
              <Icon name="image" size={14} /> Insert
            </button>
            {menu === 'insert' && (
              <div className="nb-pop" role="menu">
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
          <div className="nb-menu-wrap">
            <button className="btn small" onClick={() => setMenu(menu === 'paper' ? null : 'paper')} aria-expanded={menu === 'paper'} title="The paper for new pages and new notebooks">
              <span className={`nb-paper-mini tiny ${pp.paper.startsWith('custom:') ? 'pp-custom' : `paper-${pp.paper.replace(/^dark:/, '')}`} ${pp.paper.startsWith('dark:') ? 'dark' : ''}`} /> Paper
            </button>
            {menu === 'paper' && (
              <div className="nb-pop nb-paper-pop" role="dialog" aria-label="Paper for new pages">
                <p className="nb-pop-k">New pages and notebooks use</p>
                <PaperPicker value={pp.paper} papers={pp.papers} busy={pp.busy} onPick={(id) => (pp.setDefault(id), setMenu(null))} onImport={() => void pp.importOne().then((id) => id && pp.setDefault(id))} />
              </div>
            )}
          </div>
          <button className="btn small primary" onClick={() => (setMenu(null), insertAfter(Math.min(cur, sheets.length - 1), [sheetOf(pp.paper, pp.papers)]))} title="Add a page after this one on the default paper">
            <Icon name="plus" size={14} /> Page
          </button>
          <span className="tb-text">
            {Math.min(cur + 1, sheets.length)} / {sheets.length}
          </span>
        </div>
      </div>

      <div className="nb-scroll" ref={scroller} onScroll={onScroll}>
        <div className="nb-pages" ref={pagesEl}>
          {sheets.map((s, i) => (
            <SheetView
              key={s.id}
              index={i}
              sheet={s}
              width={pageW}
              tool={tool}
              inkTool={inkTool}
              color={tool === 'marker' ? markerColor : penColor}
              size={size}
              sel={sel?.sheet === s.id ? sel : null}
              onSel={setSel}
              onStroke={(st) => edit(s.id, (x) => ({ ...x, ink: [...x.ink, st] }))}
              onErase={(idx) => edit(s.id, (x) => ({ ...x, ink: x.ink.filter((_, j) => !idx.includes(j)) }))}
              onImage={(id, patch, undoable) => edit(s.id, (x) => ({ ...x, images: (x.images ?? []).map((m) => (m.id === id ? { ...m, ...patch } : m)) }), undoable)}
              onText={(id, patch, undoable) => edit(s.id, (x) => ({ ...x, texts: (x.texts ?? []).map((t) => (t.id === id ? { ...t, ...patch } : t)) }), undoable)}
              onAddText={(x, y) => {
                const t: SheetText = { id: uid('t'), x, y, w: 0.5, text: '', color: penColor, size: 1 };
                edit(s.id, (sh) => ({ ...sh, texts: [...(sh.texts ?? []), t] }));
                setSel({ sheet: s.id, kind: 'text', id: t.id });
              }}
              onDropEmptyText={(id) => edit(s.id, (x) => ({ ...x, texts: (x.texts ?? []).filter((t) => t.id !== id) }), false)}
              onRemoveSel={removeSel}
              menuOpen={typeof menu === 'object' && menu?.sheet === s.id}
              onMenu={(open) => setMenu(open ? { sheet: s.id } : null)}
              paper={paperOf(s)}
              papers={pp.papers}
              onPaper={(p) => edit(s.id, (x) => withPaper(x, p, pp.papers))}
              onDefaultPaper={() => pp.setDefault(paperOf(s))}
              isDefault={paperOf(s) === pp.paper}
              onDuplicate={() => insertAfter(i, [{ ...s, id: uid('s'), images: s.images?.map((m) => ({ ...m, id: uid('m') })), texts: s.texts?.map((t) => ({ ...t, id: uid('t') })) }])}
              onMove={(d) => {
                const list = [...sheetsRef.current];
                const j = i + d;
                if (j < 0 || j >= list.length) return;
                [list[i], list[j]] = [list[j], list[i]];
                save(list);
              }}
              onDelete={() => {
                if (sheets.length === 1) return save([sheetOf(paperOf(s) || pp.paper, pp.papers)]);
                save(sheetsRef.current.filter((x) => x.id !== s.id));
                toast('Page deleted', { label: 'Undo', run: undo });
              }}
            />
          ))}
          <button className="nb-add-end" onClick={() => insertAfter(sheets.length - 1, [sheetOf(pp.paper, pp.papers)])}>
            <Icon name="plus" size={16} /> Add a page
          </button>
        </div>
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
function SheetView({
  index,
  sheet,
  width,
  tool,
  inkTool,
  color,
  size,
  sel,
  onSel,
  onStroke,
  onErase,
  onImage,
  onText,
  onAddText,
  onDropEmptyText,
  onRemoveSel,
  menuOpen,
  onMenu,
  paper,
  papers,
  onPaper,
  onDefaultPaper,
  isDefault,
  onDuplicate,
  onMove,
  onDelete,
}: {
  index: number;
  sheet: Sheet;
  width: number;
  tool: Tool;
  inkTool: InkTool;
  color: string;
  size: number;
  sel: Sel;
  onSel: (s: Sel) => void;
  onStroke: (s: InkStroke) => void;
  onErase: (idx: number[]) => void;
  onImage: (id: string, patch: Partial<PlacedImage>, undoable: boolean) => void;
  onText: (id: string, patch: Partial<SheetText>, undoable: boolean) => void;
  onAddText: (x: number, y: number) => void;
  onDropEmptyText: (id: string) => void;
  onRemoveSel: () => void;
  menuOpen: boolean;
  onMenu: (open: boolean) => void;
  paper: string;
  papers: import('../types').PaperTemplate[];
  onPaper: (p: string) => void;
  onDefaultPaper: () => void;
  isDefault: boolean;
  onDuplicate: () => void;
  onMove: (d: -1 | 1) => void;
  onDelete: () => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(index < 3);
  const height = width * sheet.ratio;
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    let all = false;
    const io = new IntersectionObserver(([e]) => !all && setVisible(e.isIntersecting), { rootMargin: '800px 0px' });
    io.observe(el);
    // printing: every page shows its paper until the notebook is closed
    const renderAll = () => {
      all = true;
      setVisible(true);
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
    if ((e.target as HTMLElement).closest('.nb-obj, .nb-sheet-menu, .nb-pop')) return;
    const r = box.current!.getBoundingClientRect();
    onAddText(Math.min(0.9, (e.clientX - r.left) / r.width), Math.min(0.95, (e.clientY - r.top) / r.height));
  };

  return (
    <div className="nb-sheet-wrap" data-sheet={index} style={{ width }}>
      <div
        ref={box}
        className={`nb-sheet paper-${sheet.bg ? 'none' : sheet.template} ${sheet.dark ? 'dark' : ''}`}
        style={{ width, height, ['--u' as string]: `${width / 1000}px` } as CSSProperties}
        onPointerUp={pageTap}
      >
        {sheet.bg && visible && (sheet.bg.kind === 'pdf' ? <PdfBg fileId={sheet.bg.fileId} page={sheet.bg.page ?? 1} width={width} height={height} /> : <ImgBg fileId={sheet.bg.fileId} />)}
        {(sheet.images ?? []).map((m) => {
          const p = live?.id === m.id ? { ...m, ...live } : m;
          const on = sel?.kind === 'image' && sel.id === m.id;
          return (
            <div
              key={m.id}
              className={`nb-obj nb-img ${on ? 'on' : ''}`}
              style={{ left: `${p.x * 100}%`, top: `${p.y * 100}%`, width: `${p.w * 100}%`, height: `${p.h * 100}%` }}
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
          const p = live?.id === t.id ? { ...t, ...live } : t;
          const on = sel?.kind === 'text' && sel.id === t.id;
          return (
            <div key={t.id} className={`nb-obj nb-text ${on ? 'on' : ''}`} style={{ left: `${p.x * 100}%`, top: `${p.y * 100}%`, width: `${(p.w ?? 0.5) * 100}%`, fontSize: (t.size ?? 1) * width * 0.022, color: t.color }}>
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
                onBlur={(v) => !v.trim() && onDropEmptyText(t.id)}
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
        <InkSurface strokes={sheet.ink} ratio={sheet.ratio} tool={inkTool} color={color} size={size} onStroke={onStroke} onErase={onErase} />
        {sel && (
          <div className="nb-objbar">
            <button className="btn small" onClick={onRemoveSel}>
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
                  <PaperPicker value={paper} papers={papers} onPick={onPaper} />
                  <button role="menuitem" disabled={isDefault} onClick={() => (onMenu(false), onDefaultPaper())}>
                    <Icon name="check" size={14} /> {isDefault ? 'This paper is the default' : 'Use this paper for new pages'}
                  </button>
                </>
              )}
              <button role="menuitem" onClick={() => (onMenu(false), onDuplicate())}>
                <Icon name="copy" size={14} /> Duplicate page
              </button>
              <button role="menuitem" onClick={() => (onMenu(false), onMove(-1))}>
                <Icon name="chevronLeft" size={14} className="rot90" /> Move up
              </button>
              <button role="menuitem" onClick={() => (onMenu(false), onMove(1))}>
                <Icon name="chevronRight" size={14} className="rot90" /> Move down
              </button>
              <button role="menuitem" className="danger" onClick={() => (onMenu(false), onDelete())}>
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
        const c = canvas.current;
        c.width = Math.floor(vp.width * dpr);
        c.height = Math.floor(vp.height * dpr);
        task = p.render({ canvas: c, viewport: vp, transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined });
        task.promise.catch(() => undefined);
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

