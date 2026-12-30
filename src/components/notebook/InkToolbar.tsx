/*
 * The notebook's ink toolbar (GoodNotes-style): tools, then what the tool in hand needs.
 *   - Tap a tool to pick it; tap it again for its options (pen tips + smoothing + tidying, eraser modes, shapes,
 *     laser colour).
 *   - Quick colours per tool (pens and the highlighter each have their own); the round palette button opens the colour
 *     window: every quick colour in a grid, Edit to remove, + for your own colour (hue / saturation / brightness,
 *     hex) and a standard palette.
 *   - Three thickness presets; tap the picked one again for a slider (any width in between). The slider changes that
 *     preset, so it stays.
 *   - The notebook's bar is always one row (`useFit`): the narrower it is, the more goes into the colour button's window
 *     (which then holds the widths too and shows the pen in hand: its colour and width), at last the rarer tools into ⋯.
 */
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import type { InkStroke, PenType, ShapeKind } from '../../types';
import { Icon } from '../Icon';
import { InkPaths, type LaserMode } from '../InkSurface';
import { PEN_TYPES, baseWidth } from '../../lib/inkRender';
import { LASER_COLORS, type InkPrefs, type NbTool } from './inkPrefs';

type PopName = null | 'tools' | 'pen' | 'marker' | 'eraser' | 'shape' | 'laser' | 'colors' | { size: number };

const TOOLS: [NbTool, string, string, string][] = [
  ['hand', 'hand', 'Hand', 'Scroll; move images and text boxes (H)'],
  ['pen', 'pen', 'Pen', 'Pen (P) — tap again for pen tips and smoothing'],
  ['eraser', 'eraser', 'Eraser', 'Eraser (E) — tap again for whole strokes or segments'],
  ['marker', 'marker', 'Highlighter', 'Highlighter (M) — tap again for options'],
  ['shape', 'shapes', 'Shapes', 'Shapes (S) — draw roughly, get a perfect shape'],
  ['lasso', 'lasso', 'Lasso', 'Lasso (L) — circle ink, images or text to move, resize, recolour'],
  ['laser', 'laser', 'Laser pointer', 'Laser pointer (K) — a fading trail for presenting'],
  ['text', 'text', 'Text box', 'Text box (T) — tap the page'],
];

export const STANDARD_COLORS = [
  '#000000',
  '#3a3a3c',
  '#8e8e93',
  '#c7c7cc',
  '#ffffff',
  '#7a1f1f',
  '#d6453d',
  '#ff7b72',
  '#ffb3ab',
  '#e0862b',
  '#ffb35c',
  '#ffe14d',
  '#fff3a3',
  '#b5a300',
  '#2b9a66',
  '#34c759',
  '#7ef0a8',
  '#0b6e4f',
  '#1f6f8b',
  '#7cc8ff',
  '#2f6fdb',
  '#1f2340',
  '#5856d6',
  '#8a4fd8',
  '#bf5af2',
  '#ff9ccf',
  '#db2b7a',
  '#8b5a2b',
  '#c49a6c',
  '#5c4033',
];

/** how big a width's dot is drawn */
const dot = (z: number) => Math.min(18, 3 + z * 5);
const SIZE_STEPS = (v: number) => +(0.25 * Math.pow(16, v / 100)).toFixed(3);
const SIZE_VALUE = (z: number) => Math.round((Math.log(z / 0.25) / Math.log(16)) * 100);

/** 0 everything in the row · 1 widths in the colour window · 2 three quick colours · 3 none · 4 rarer tools in ⋯ · 5 also no redo */
const FITS = 6;
/** in ⋯ from 4 on, the lasso from 5 on */
const RARE: NbTool[] = ['hand', 'shape', 'laser', 'text'];
/** how much of the tools fits beside the document's buttons, tried out from "everything" down before anything is painted */
function useFit(root: { current: HTMLElement | null }, deps: unknown) {
  const [fit, setFit] = useState(0);
  useLayoutEffect(() => {
    const bar = root.current?.closest<HTMLElement>('.view-toolbar');
    if (!bar) return;
    const measure = () => {
      if (!bar.clientWidth) return;
      let k = 0;
      // the phone has two rows
      if (bar.closest('.shell.phone')) k = 3;
      const st = getComputedStyle(bar);
      const room = bar.clientWidth - parseFloat(st.paddingLeft) - parseFloat(st.paddingRight);
      for (; k < FITS; k++) {
        bar.dataset.fit = String(k);
        const used = Array.from(bar.children).reduce((w, c) => w + (c as HTMLElement).offsetWidth, (bar.children.length - 1) * (parseFloat(st.columnGap) || 0));
        if (used <= room + 0.5 || k === FITS - 1 || bar.closest('.shell.phone')) break;
      }
      setFit(k);
    };
    measure();
    const ro = new ResizeObserver(measure);
    for (const el of [bar, ...Array.from(bar.children)]) ro.observe(el);
    return () => ro.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deps]);
  return fit;
}

export function InkToolbar({
  tool,
  onTool,
  prefs,
  set,
  finger,
  onFinger,
  pasteable,
  onPaste,
  signal,
}: {
  tool: NbTool;
  onTool: (t: NbTool) => void;
  prefs: InkPrefs;
  set: (p: Partial<InkPrefs>) => void;
  finger: boolean;
  onFinger: (on: boolean) => void;
  pasteable: boolean;
  onPaste: () => void;
  /** open a popover from outside (Pencil double-tap / squeeze asking for the palette) */
  signal?: { pop: 'colors' | 'pen'; n: number } | null;
}) {
  const [pop, setPop] = useState<PopName>(null);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (signal) setPop(signal.pop);
  }, [signal]);
  // a press outside closes the open popover
  useEffect(() => {
    if (!pop) return;
    const h = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setPop(null);
    };
    window.addEventListener('pointerdown', h, true);
    return () => window.removeEventListener('pointerdown', h, true);
  }, [pop]);
  useEffect(() => setPop((p) => (p && typeof p === 'object' ? null : p)), [tool]);

  const forMarker = tool === 'marker';
  const colors = forMarker ? prefs.markerColors : prefs.penColors;
  const color = forMarker ? prefs.markerColor : prefs.penColor;
  const setColor = (c: string) => set(forMarker ? { markerColor: c } : { penColor: c });
  const sizes = forMarker ? prefs.markerSizes : prefs.penSizes;
  const size = forMarker ? prefs.markerSize : prefs.penSize;
  const coloured = tool === 'pen' || tool === 'marker' || tool === 'shape' || tool === 'text';
  // the toolbar shows a few quick colours; the rest are in the colour window
  const shown = colors.slice(0, 6);
  if (!shown.includes(color)) shown.push(color);

  const fit = useFit(root, `${coloured ? 'c' : tool} ${pasteable} ${shown.length}`);
  const packed = fit >= 4;
  const inMore = (t: NbTool) => packed && (RARE.includes(t) || (fit >= 5 && t === 'lasso'));
  const optionsOf = (t: NbTool) =>
    pop !== t ? null : t === 'pen' ? (
      <PenPop prefs={prefs} set={set} finger={finger} onFinger={onFinger} />
    ) : t === 'marker' ? (
      <MarkerPop prefs={prefs} set={set} />
    ) : t === 'eraser' ? (
      <EraserPop prefs={prefs} set={set} />
    ) : t === 'shape' ? (
      <ShapePop prefs={prefs} set={set} />
    ) : t === 'laser' ? (
      <LaserPop prefs={prefs} set={set} />
    ) : null;

  const pick = (t: NbTool) => {
    if (t === tool && (t === 'pen' || t === 'marker' || t === 'eraser' || t === 'shape' || t === 'laser')) setPop(pop === t ? null : t);
    else {
      setPop(null);
      onTool(t);
    }
  };

  return (
    <div className="ink-tb" ref={root}>
      <div className="ink-tools" role="toolbar" aria-label="Notebook tools">
        {TOOLS.map(([t, icon, label, title]) => (
          <div key={t} className={`nb-menu-wrap ${RARE.includes(t) ? 'rare' : t === 'lasso' ? 'rarer' : ''}`}>
            <button
              className={`ink-tool ink-tool-${t} ${tool === t ? 'on' : ''} ${pop === t ? 'open' : ''}`}
              title={title}
              aria-label={label}
              aria-pressed={tool === t}
              onClick={() => pick(t)}
              style={
                {
                  ['--tc' as string]: t === 'pen' || t === 'shape' ? prefs.penColor : t === 'marker' ? prefs.markerColor : t === 'laser' ? prefs.laserColor : 'transparent',
                } as CSSProperties
              }
            >
              <Icon name={icon} size={17} className="ink-tool-ic" />
              {(t === 'pen' || t === 'marker' || t === 'shape' || t === 'laser') && <span className="ink-tool-tip" />}
            </button>
            {!inMore(t) && optionsOf(t)}
          </div>
        ))}
        {packed && (
          <div className="nb-menu-wrap">
            <button
              className={`ink-tool ${inMore(tool) ? 'on' : ''} ${pop === 'tools' ? 'open' : ''}`}
              title="More tools: hand, shapes, laser pointer, text box"
              aria-label="More tools"
              aria-expanded={pop === 'tools'}
              onClick={() => setPop(pop === 'tools' ? null : 'tools')}
            >
              <Icon name={inMore(tool) ? TOOLS.find((x) => x[0] === tool)![1] : 'more'} size={17} className="ink-tool-ic" />
            </button>
            {pop === 'tools' && (
              <Pop className="ink-more">
                {TOOLS.filter((x) => inMore(x[0])).map(([t, icon, label]) => (
                  <button key={t} className={tool === t ? 'on' : ''} onClick={() => (t === tool ? pick(t) : (onTool(t), setPop(t === 'shape' || t === 'laser' ? t : null)))}>
                    <Icon name={icon} size={18} />
                    <span>{label}</span>
                  </button>
                ))}
              </Pop>
            )}
            {inMore(tool) && optionsOf(tool)}
          </div>
        )}
      </div>

      {/* at least as wide as the colour button, so switching tools never moves the others */}
      <div className="ink-ctxbox">
        {coloured && (
          <div className="ink-ctx">
            <span className="ink-swatches">
              {shown.map((c) => (
                <button key={c} className={`swatch ${color === c ? 'on' : ''}`} style={{ background: c }} aria-label={`Colour ${c}`} onClick={() => setColor(c)} />
              ))}
            </span>
            <div className="nb-menu-wrap">
              <button
                className={`ink-allcolors ${pop === 'colors' ? 'open' : ''}`}
                title={fit && tool !== 'text' ? 'Colours and widths' : 'All colours, your own colours'}
                aria-label={fit && tool !== 'text' ? 'Colours and widths' : 'All colours'}
                aria-expanded={pop === 'colors'}
                // the pen's colour has to stand out from what is behind it
                style={{ ['--chip' as string]: hexToHsv(color)[2] > 0.6 ? '#2c2c33' : '#fbfaf6' } as CSSProperties}
                onClick={() => setPop(pop === 'colors' ? null : 'colors')}
              >
                {fit > 0 && <i style={{ background: color, width: dot(size), height: dot(size) }} />}
              </button>
              {pop === 'colors' && <ColorWindow marker={forMarker} prefs={prefs} set={set} widths={fit > 0 && tool !== 'text'} />}
            </div>
            {tool !== 'text' && (
              <span className="nb-sizes">
                {sizes.map((z, i) => (
                  <div key={i} className="nb-menu-wrap">
                    <button
                      className={`nb-size ${size === z ? 'on' : ''}`}
                      title={size === z ? 'Tap again for any width' : 'Width'}
                      aria-label={`Width ${i + 1}`}
                      onClick={() =>
                        size === z ? setPop(typeof pop === 'object' && pop?.size === i ? null : { size: i }) : (setPop(null), set(forMarker ? { markerSize: z } : { penSize: z }))
                      }
                    >
                      <span
                        style={{
                          width: dot(z),
                          height: dot(z),
                        }}
                      />
                    </button>
                    {typeof pop === 'object' && pop?.size === i && <SizePop marker={forMarker} index={i} prefs={prefs} set={set} />}
                  </div>
                ))}
              </span>
            )}
          </div>
        )}
        {tool === 'eraser' && (
          <div className="ink-ctx">
            <span className="nb-sizes">
              {[0.6, 1.4, 3].map((z) => (
                <button key={z} className={`nb-size ${Math.abs(prefs.eraserSize - z) < 0.01 ? 'on' : ''}`} onClick={() => set({ eraserSize: z })} aria-label={`Eraser size ${z}`}>
                  <span className="ring" style={{ width: 4 + z * 4, height: 4 + z * 4 }} />
                </button>
              ))}
            </span>
          </div>
        )}
        {tool === 'lasso' && (
          <div className="ink-ctx">
            <span className="ink-hint">Circle ink, images or text</span>
            {pasteable && (
              <button className="chip-btn" aria-label="Paste" onClick={onPaste}>
                <Icon name="paste" size={13} /> <span>Paste</span>
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

/** a ref for popovers: nudges one sideways so it stays inside the notebook's pane (the toolbar wraps when narrow) */
export const fitInView = (el: HTMLElement | null) => {
  if (!el) return;
  el.style.translate = '';
  const r = el.getBoundingClientRect();
  // the window pane clips its content, so keep inside the view, not only the browser window
  const b = el.closest('.nb-view')?.getBoundingClientRect() ?? { left: 0, right: window.innerWidth };
  const lo = b.left + 6, hi = b.right - 6;
  const dx = r.left < lo ? lo - r.left : r.right > hi ? Math.max(lo - r.left, hi - r.right) : 0;
  if (dx) el.style.translate = `${dx}px 0`;
};

function Pop({ title, children, className = '' }: { title?: string; children: ReactNode; className?: string }) {
  return (
    <div ref={fitInView} className={`nb-pop ink-pop ${className}`} role="dialog" aria-label={title} onPointerDown={(e) => e.stopPropagation()}>
      {title && <p className="ink-pop-h">{title}</p>}
      {children}
    </div>
  );
}

export function Toggle({ on, onChange, label, hint }: { on: boolean; onChange: (v: boolean) => void; label: string; hint?: string }) {
  return (
    <label className="ink-toggle">
      <span>
        {label}
        {hint && <small>{hint}</small>}
      </span>
      <input type="checkbox" checked={on} onChange={(e) => onChange(e.target.checked)} />
      <i aria-hidden />
    </label>
  );
}

/** a slider that shows changes live and saves once when let go */
function LiveSlider({
  value,
  min,
  max,
  step = 1,
  onLive,
  onCommit,
  label,
  show,
}: {
  value: number;
  min: number;
  max: number;
  step?: number;
  onLive?: (v: number) => void;
  onCommit: (v: number) => void;
  label: string;
  show?: (v: number) => string;
}) {
  const [v, setV] = useState(value);
  const held = useRef(false);
  /** what the slider shows but isn't saved yet: saved when it is let go, rests for a moment, or its menu closes. iOS doesn't
   *  always say that a finger lifted, and the last move may come together with the lift */
  const open = useRef<number | null>(null);
  const timer = useRef(0);
  const commit = useRef(onCommit);
  commit.current = onCommit;
  const flush = useRef(() => {
    window.clearTimeout(timer.current);
    const n = open.current;
    open.current = null;
    if (n !== null) commit.current(n);
  }).current;
  useEffect(() => {
    if (!held.current) setV(value);
  }, [value]);
  useEffect(() => flush, [flush]);
  const done = () => {
    held.current = false;
    flush();
  };
  return (
    <label className="ink-slider">
      <span>
        {label} {show && <b>{show(v)}</b>}
      </span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={v}
        aria-label={label}
        onPointerDown={() => (held.current = true)}
        onPointerUp={done}
        onPointerCancel={done}
        onKeyUp={done}
        onBlur={done}
        onChange={(e) => {
          const n = Number(e.target.value);
          setV(n);
          onLive?.(n);
          open.current = n;
          window.clearTimeout(timer.current);
          if (!held.current) flush();
          else timer.current = window.setTimeout(flush, 250);
        }}
      />
    </label>
  );
}

/** a sample squiggle drawn with the real renderer */
const SAMPLE: [number, number, number][] = Array.from({ length: 40 }, (_, i) => {
  const t = i / 39;
  return [0.06 + t * 0.88, 0.5 + Math.sin(t * Math.PI * 2.2) * 0.26, 0.25 + Math.sin(t * Math.PI) * 0.6];
});
function PenSample({ pen, color, size, tool = 'pen' }: { pen?: PenType; color: string; size: number; tool?: 'pen' | 'marker' }) {
  const s: InkStroke = {
    tool,
    pen,
    color,
    width: baseWidth(tool, pen, size) * 4,
    pts: SAMPLE,
  };
  return (
    <svg className="ink-sample" viewBox="0 0 1000 250" preserveAspectRatio="none" aria-hidden>
      <InkPaths s={s} ratio={0.25} />
    </svg>
  );
}

function PenPop({ prefs, set, finger, onFinger }: { prefs: InkPrefs; set: (p: Partial<InkPrefs>) => void; finger: boolean; onFinger: (v: boolean) => void }) {
  return (
    <Pop title="Pen" className="nb-pop-pen">
      <div className="ink-pens">
        {PEN_TYPES.map((p) => (
          <button key={p.id} className={`ink-pen ${prefs.pen === p.id ? 'on' : ''}`} onClick={() => set({ pen: p.id })} title={p.hint}>
            {/* always in the theme's ink colour (--ink-sample), so the pens compare by shape, not by the colour picked */}
            <PenSample pen={p.id} color="currentColor" size={1} />
            <span>{p.label}</span>
          </button>
        ))}
      </div>
      <LiveSlider
        label="Smoothing"
        value={Math.round(prefs.smoothing * 100)}
        min={0}
        max={100}
        show={(v) => (v === 0 ? 'Off' : `${v} %`)}
        onCommit={(v) => set({ smoothing: v / 100 })}
      />
      <p className="ink-pop-note">Steadies the line while you write, like a stabiliser: more = calmer curves, a little lag.</p>
      <Toggle
        on={prefs.tidy}
        onChange={(v) => set({ tidy: v })}
        label="Tidy handwriting"
        hint="A moment after you write a word it is levelled, smoothed and set on the line. ⌘Z undoes it."
      />
      <Toggle on={prefs.holdToShape} onChange={(v) => set({ holdToShape: v })} label="Hold to make a shape" hint="Keep the pen still at the end of a line, circle or box" />
      <Toggle on={finger} onChange={onFinger} label="Draw with a finger" hint="Off: only the Apple Pencil draws, fingers scroll and zoom" />
    </Pop>
  );
}

function LaserPop({ prefs, set }: { prefs: InkPrefs; set: (p: Partial<InkPrefs>) => void }) {
  return (
    <Pop title="Laser pointer" className="nb-pop-laser">
      <div className="ink-seg">
        {LASER_MODES.map(([m, label, hint]) => (
          <button key={m} className={prefs.laserMode === m ? 'on' : ''} onClick={() => set({ laserMode: m })}>
            <b>{label}</b>
            <small>{hint}</small>
          </button>
        ))}
      </div>
      <div className="ink-swatches">
        {LASER_COLORS.map((c) => (
          <button
            key={c}
            className={`swatch ${prefs.laserColor === c ? 'on' : ''}`}
            style={{ background: c }}
            aria-label={`Laser colour ${c}`}
            onClick={() => set({ laserColor: c })}
          />
        ))}
      </div>
      <p className="ink-pop-note">For presenting or explaining. Nothing is saved.</p>
    </Pop>
  );
}

function MarkerPop({ prefs, set }: { prefs: InkPrefs; set: (p: Partial<InkPrefs>) => void }) {
  return (
    <Pop title="Highlighter">
      <PenSample tool="marker" color={prefs.markerColor} size={prefs.markerSize} />
      <LiveSlider
        label="Smoothing"
        value={Math.round(prefs.smoothing * 100)}
        min={0}
        max={100}
        show={(v) => (v === 0 ? 'Off' : `${v} %`)}
        onCommit={(v) => set({ smoothing: v / 100 })}
      />
      <p className="ink-pop-note">The highlighter goes under the text's ink look (multiply), so the writing stays readable.</p>
    </Pop>
  );
}

const LASER_MODES: [LaserMode, string, string][] = [
  ['dot', 'Dot', 'Only the tip glows'],
  ['trail', 'Trail', 'A short tail follows the tip'],
  ['stay', 'Stays', 'Lines stay, then fade 1 s after you lift'],
];

function EraserPop({ prefs, set }: { prefs: InkPrefs; set: (p: Partial<InkPrefs>) => void }) {
  return (
    <Pop title="Eraser">
      <div className="ink-seg">
        <button className={prefs.eraserMode === 'segment' ? 'on' : ''} onClick={() => set({ eraserMode: 'segment' })}>
          <b>Segments</b>
          <small>Removes only the small pieces you rub over</small>
        </button>
        <button className={prefs.eraserMode === 'stroke' ? 'on' : ''} onClick={() => set({ eraserMode: 'stroke' })}>
          <b>Whole strokes</b>
          <small>Touch a line to remove all of it</small>
        </button>
      </div>
      <LiveSlider label="Size" value={Math.round(prefs.eraserSize * 10)} min={3} max={50} show={(v) => `${v / 10}×`} onCommit={(v) => set({ eraserSize: v / 10 })} />
      <Toggle on={prefs.eraserMarkerOnly} onChange={(v) => set({ eraserMarkerOnly: v })} label="Erase highlighter only" hint="Pen ink stays" />
      <Toggle on={prefs.eraserAuto} onChange={(v) => set({ eraserAuto: v })} label="Back to the last tool" hint="After one erase, switch back automatically" />
      <p className="ink-pop-note">Apple Pencil: double-tap switches to the eraser and back.</p>
    </Pop>
  );
}

const SHAPES: [ShapeKind | 'auto', string][] = [
  ['auto', 'Auto'],
  ['line', 'Line'],
  ['arrow', 'Arrow'],
  ['rect', 'Rectangle'],
  ['ellipse', 'Ellipse'],
  ['triangle', 'Triangle'],
];
function ShapeGlyph({ k }: { k: ShapeKind | 'auto' }) {
  const p = {
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.8,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
  };
  return (
    <svg width="26" height="26" viewBox="0 0 24 24" aria-hidden>
      {k === 'auto' && <path {...p} d="M4 15c2-6 5-9 8-8s1 7 4 8 3-4 4-6" strokeDasharray="2 2.5" />}
      {k === 'line' && <path {...p} d="M4 19 20 5" />}
      {k === 'arrow' && <path {...p} d="M4 19 20 5 M13 5h7v7" />}
      {k === 'rect' && <rect {...p} x="4" y="6" width="16" height="12" rx="1" />}
      {k === 'ellipse' && <ellipse {...p} cx="12" cy="12" rx="8.5" ry="6.5" />}
      {k === 'triangle' && <path {...p} d="M12 4 20.5 19h-17z" />}
    </svg>
  );
}
function ShapePop({ prefs, set }: { prefs: InkPrefs; set: (p: Partial<InkPrefs>) => void }) {
  return (
    <Pop title="Shapes">
      <div className="ink-shapes">
        {SHAPES.map(([k, label]) => (
          <button key={k} className={prefs.shape === k ? 'on' : ''} onClick={() => set({ shape: k })} title={label}>
            <ShapeGlyph k={k} />
            <span>{label}</span>
          </button>
        ))}
      </div>
      <p className="ink-pop-note">
        {prefs.shape === 'auto' ? 'Draw a line, circle, triangle or box roughly — it becomes a perfect one.' : 'Drag on the page; hold ⇧ for squares, circles and 45° lines.'}
      </p>
      <Toggle on={prefs.shapeFill} onChange={(v) => set({ shapeFill: v })} label="Fill closed shapes" hint="A light tint of the colour" />
    </Pop>
  );
}

function SizePop({ marker, index, prefs, set }: { marker: boolean; index: number; prefs: InkPrefs; set: (p: Partial<InkPrefs>) => void }) {
  const sizes = marker ? prefs.markerSizes : prefs.penSizes;
  const [live, setLive] = useState(sizes[index]);
  const commit = (v: number) => {
    const z = SIZE_STEPS(v);
    const next = sizes.map((s, i) => (i === index ? z : s));
    set(marker ? { markerSizes: next, markerSize: z } : { penSizes: next, penSize: z });
  };
  return (
    <Pop title="Width" className="nb-pop-size">
      <PenSample tool={marker ? 'marker' : 'pen'} pen={marker ? undefined : prefs.pen} color={marker ? prefs.markerColor : prefs.penColor} size={live} />
      <LiveSlider label="Width" value={SIZE_VALUE(sizes[index])} min={0} max={100} show={() => `${live.toFixed(2)}×`} onLive={(v) => setLive(SIZE_STEPS(v))} onCommit={commit} />
    </Pop>
  );
}

/* ------------------------------------------------------------------ colours */

const hex2 = (n: number) =>
  Math.round(Math.max(0, Math.min(255, n)))
    .toString(16)
    .padStart(2, '0');
export function hsvToHex(h: number, s: number, v: number): string {
  const f = (n: number) => {
    const k = (n + h / 60) % 6;
    return v - v * s * Math.max(0, Math.min(k, 4 - k, 1));
  };
  return `#${hex2(f(5) * 255)}${hex2(f(3) * 255)}${hex2(f(1) * 255)}`;
}
export function hexToHsv(hex: string): [number, number, number] {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return [0, 0, 0];
  const n = parseInt(m[1], 16);
  const r = ((n >> 16) & 255) / 255,
    g = ((n >> 8) & 255) / 255,
    b = (n & 255) / 255;
  const max = Math.max(r, g, b),
    min = Math.min(r, g, b),
    d = max - min;
  let h = 0;
  if (d) h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [(h * 60 + 360) % 360, max ? d / max : 0, max];
}

/** the three widths and the slider for the one in hand, in the colour window while the row has no room for them */
function Widths({ marker, prefs, set }: { marker: boolean; prefs: InkPrefs; set: (p: Partial<InkPrefs>) => void }) {
  const sizes = marker ? prefs.markerSizes : prefs.penSizes;
  const size = marker ? prefs.markerSize : prefs.penSize;
  const i = sizes.indexOf(size);
  return (
    <div className="ink-widths">
      <div className="ink-colors-h">
        <p className="ink-pop-h">Width</p>
        <span className="nb-sizes">
          {sizes.map((z, k) => (
            <button key={k} className={`nb-size ${size === z ? 'on' : ''}`} aria-label={`Width ${k + 1}`} onClick={() => set(marker ? { markerSize: z } : { penSize: z })}>
              <span style={{ width: dot(z), height: dot(z) }} />
            </button>
          ))}
        </span>
      </div>
      <LiveSlider
        label="Any width"
        value={SIZE_VALUE(size)}
        min={0}
        max={100}
        show={(v) => `${SIZE_STEPS(v).toFixed(2)}×`}
        onCommit={(v) => {
          const z = SIZE_STEPS(v);
          const next = sizes.map((s, k) => (k === i ? z : s));
          set(marker ? { markerSizes: next, markerSize: z } : { penSizes: next, penSize: z });
        }}
      />
    </div>
  );
}

function ColorWindow({ marker, prefs, set, widths }: { marker: boolean; prefs: InkPrefs; set: (p: Partial<InkPrefs>) => void; widths?: boolean }) {
  const list = marker ? prefs.markerColors : prefs.penColors;
  const current = marker ? prefs.markerColor : prefs.penColor;
  const [edit, setEdit] = useState(false);
  const [picker, setPicker] = useState(false);
  const [hsv, setHsv] = useState<[number, number, number]>(() => hexToHsv(current));
  const [hexText, setHexText] = useState(current);
  const value = hsvToHex(...hsv);
  const use = (c: string) => set(marker ? { markerColor: c } : { penColor: c });
  const setList = (l: string[]) => set(marker ? { markerColors: l } : { penColors: l });
  const choose = (c: string) => {
    setHsv(hexToHsv(c));
    setHexText(c);
    use(c);
  };
  const sv = useRef<HTMLDivElement>(null);
  const dragSV = (e: React.PointerEvent) => {
    const el = sv.current!;
    el.setPointerCapture(e.pointerId);
    const at = (ev: { clientX: number; clientY: number }) => {
      const r = el.getBoundingClientRect();
      const s = Math.max(0, Math.min(1, (ev.clientX - r.left) / r.width));
      const v = Math.max(0, Math.min(1, 1 - (ev.clientY - r.top) / r.height));
      setHsv((o) => {
        const n: [number, number, number] = [o[0], s, v];
        setHexText(hsvToHex(...n));
        return n;
      });
    };
    at(e);
    const mv = (ev: PointerEvent) => at(ev);
    const up = () => {
      el.removeEventListener('pointermove', mv);
      el.removeEventListener('pointerup', up);
    };
    el.addEventListener('pointermove', mv);
    el.addEventListener('pointerup', up);
  };
  return (
    <Pop className="ink-colors">
      {widths && <Widths marker={marker} prefs={prefs} set={set} />}
      <div className="ink-colors-h">
        <p className="ink-pop-h">{marker ? 'Highlighter colours' : 'Pen colours'}</p>
        <button className="link-btn" onClick={() => setEdit(!edit)}>
          {edit ? 'Done' : 'Edit'}
        </button>
      </div>
      <div className="ink-grid">
        {list.map((c) => (
          <span key={c} className="ink-cell">
            <button className={`swatch big ${current === c ? 'on' : ''}`} style={{ background: c }} aria-label={`Use ${c}`} onClick={() => (edit ? undefined : choose(c))} />
            {edit && list.length > 1 && (
              <button className="ink-del" aria-label={`Remove ${c}`} onClick={() => setList(list.filter((x) => x !== c))}>
                <Icon name="x" size={10} stroke={2.6} />
              </button>
            )}
          </span>
        ))}
        <button className={`swatch big add ${picker ? 'on' : ''}`} aria-label="Your own colour" title="Your own colour" onClick={() => setPicker(!picker)}>
          <Icon name="plus" size={14} />
        </button>
      </div>
      {picker && (
        <div className="ink-picker">
          <div
            className="ink-sv"
            ref={sv}
            style={
              {
                ['--hue' as string]: `hsl(${hsv[0]} 100% 50%)`,
              } as CSSProperties
            }
            onPointerDown={dragSV}
          >
            <span
              style={{
                left: `${hsv[1] * 100}%`,
                top: `${(1 - hsv[2]) * 100}%`,
                background: value,
              }}
            />
          </div>
          <input
            className="ink-hue"
            type="range"
            min={0}
            max={359}
            value={Math.round(hsv[0])}
            aria-label="Hue"
            onChange={(e) => {
              const n: [number, number, number] = [Number(e.target.value), hsv[1] || 0.8, hsv[2] || 0.8];
              setHsv(n);
              setHexText(hsvToHex(...n));
            }}
          />
          <div className="ink-picker-row">
            <span className="swatch big" style={{ background: value }} />
            <input
              className="ink-hex"
              value={hexText}
              aria-label="Hex colour"
              onChange={(e) => {
                setHexText(e.target.value);
                if (/^#?[0-9a-f]{6}$/i.test(e.target.value.trim())) setHsv(hexToHsv(e.target.value.startsWith('#') ? e.target.value : `#${e.target.value}`));
              }}
            />
            <button className="btn small" onClick={() => use(value)}>
              Use
            </button>
            <button
              className="btn small primary"
              disabled={list.includes(value)}
              onClick={() => {
                setList([...list, value]);
                use(value);
              }}
            >
              {list.includes(value) ? 'Added' : 'Add'}
            </button>
          </div>
        </div>
      )}
      <p className="ink-pop-k">Standard</p>
      <div className="ink-grid std">
        {STANDARD_COLORS.map((c) => (
          <button
            key={c}
            className={`swatch ${current === c ? 'on' : ''}`}
            style={{ background: c }}
            aria-label={`Use ${c}`}
            onClick={() => {
              choose(c);
              setPicker(true);
            }}
          />
        ))}
      </div>
    </Pop>
  );
}
