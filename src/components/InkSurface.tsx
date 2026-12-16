/*
 * Ink on a page (PDF pages, notebook sheets): an SVG over the page that draws pen / marker strokes and erases them.
 * Built for the Apple Pencil, works with a mouse, a pen tablet and fingers:
 *   - the Pencil always draws (with the chosen tool, or the pen while the page is in select / scroll mode) and never
 *     scrolls or selects text: its touches are cancelled before Safari can use them (touchType 'stylus');
 *   - once a Pencil was used, fingers scroll and pinch instead of drawing (palm rejection, like GoodNotes); before
 *     that, a finger draws when a drawing tool is picked;
 *   - every pointer sample is used (getCoalescedEvents: the Pencil reports 240 per second), with pressure;
 *   - the eraser removes whole strokes it touches while dragging (also the Pencil's own eraser end, button 5).
 * Listeners sit on the parent element, so the SVG itself can let clicks and text selection through.
 * Strokes are in page coordinates: x 0..1 of the width, y 0..1 of the height (`ratio` = height / width).
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import type { InkStroke } from '../types';

export type InkTool = 'none' | 'pen' | 'marker' | 'eraser';

let pencilSeen = false;
const pencilListeners = new Set<() => void>();
/** true once an Apple Pencil (or any pen) touched the screen in this session: fingers stop drawing */
export function usePencilSeen() {
  const [seen, setSeen] = useState(pencilSeen);
  useEffect(() => {
    const f = () => setSeen(true);
    pencilListeners.add(f);
    return () => void pencilListeners.delete(f);
  }, []);
  return seen;
}
function notePencil() {
  if (pencilSeen) return;
  pencilSeen = true;
  pencilListeners.forEach((f) => f());
}

export const strokePath = (s: InkStroke, ratio: number) =>
  s.pts.map(([x, y], i) => `${i ? 'L' : 'M'}${(x * 1000).toFixed(1)} ${(y * 1000 * ratio).toFixed(1)}`).join(' ');
export const strokeWidth = (s: InkStroke) => {
  const avg = s.pts.reduce((a, p) => a + p[2], 0) / s.pts.length;
  return s.width * 1000 * (s.tool === 'pen' ? 0.6 + avg * 0.8 : 1);
};

/** indices of the strokes within `r` (page widths) of the point */
export function strokesNear(strokes: InkStroke[], x: number, y: number, ratio: number, r = 0.012): number[] {
  const hits: number[] = [];
  strokes.forEach((s, i) => {
    const pad = r + s.width / 2;
    for (let k = 0; k < s.pts.length; k++) {
      const [px, py] = s.pts[k];
      const [qx, qy] = s.pts[Math.min(k + 1, s.pts.length - 1)];
      // distance to the segment p–q, y scaled to the same unit as x
      const ax = x - px, ay = (y - py) * ratio, bx = qx - px, by = (qy - py) * ratio;
      const t = Math.max(0, Math.min(1, (ax * bx + ay * by) / (bx * bx + by * by || 1)));
      if (Math.hypot(ax - t * bx, ay - t * by) < pad) {
        hits.push(i);
        break;
      }
    }
  });
  return hits;
}

export function InkSurface({
  strokes,
  ratio,
  tool,
  color,
  size = 1,
  onStroke,
  onErase,
  className = '',
}: {
  strokes: InkStroke[];
  ratio: number;
  /** 'none' = select / scroll mode: only a pen draws (with the pen, in `color`) */
  tool: InkTool;
  color: string;
  /** width multiplier */
  size?: number;
  onStroke: (s: InkStroke) => void;
  onErase: (indices: number[]) => void;
  className?: string;
}) {
  const svg = useRef<SVGSVGElement>(null);
  const [live, setLive] = useState<InkStroke | null>(null);
  const seen = usePencilSeen();
  const props = useRef({ strokes, ratio, tool, color, size, onStroke, onErase });
  props.current = { strokes, ratio, tool, color, size, onStroke, onErase };

  useEffect(() => {
    const host = svg.current?.parentElement;
    if (!host) return;
    let drawing: { id: number; stroke: InkStroke | null; erase: boolean; erased: Set<number> } | null = null;

    const point = (e: PointerEvent): [number, number, number] => {
      const r = host.getBoundingClientRect();
      return [(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height, e.pointerType === 'pen' ? e.pressure || 0.5 : 0.5];
    };
    const drawsWith = (e: PointerEvent): InkTool | null => {
      const t = props.current.tool;
      if (e.pointerType === 'pen') {
        notePencil();
        if (e.buttons & 32 || e.button === 5) return 'eraser'; // a pen's eraser end
        return t === 'none' ? 'pen' : t;
      }
      if (t === 'none') return null;
      if (e.pointerType === 'touch' && pencilSeen) return null; // fingers scroll once a Pencil is in use
      return t;
    };
    const down = (e: PointerEvent) => {
      if (drawing || (e.pointerType === 'mouse' && e.button !== 0)) return;
      const t = drawsWith(e);
      if (!t) return;
      e.preventDefault();
      e.stopPropagation();
      host.setPointerCapture?.(e.pointerId);
      const { color: c, size: z } = props.current;
      if (t === 'eraser') {
        drawing = { id: e.pointerId, stroke: null, erase: true, erased: new Set() };
        erase(e);
      } else {
        const stroke: InkStroke = { tool: t as InkStroke['tool'], color: c, width: (t === 'marker' ? 0.018 : 0.0028) * z, pts: [point(e)] };
        drawing = { id: e.pointerId, stroke, erase: false, erased: new Set() };
        setLive(stroke);
      }
    };
    const erase = (e: PointerEvent) => {
      if (!drawing) return;
      const [x, y] = point(e);
      for (const i of strokesNear(props.current.strokes, x, y, props.current.ratio)) drawing.erased.add(i);
      if (drawing.erased.size) {
        props.current.onErase([...drawing.erased]);
        drawing.erased.clear();
      }
    };
    const move = (e: PointerEvent) => {
      if (!drawing || e.pointerId !== drawing.id) return;
      e.preventDefault();
      if (drawing.erase) return erase(e);
      const s = drawing.stroke!;
      const events = typeof e.getCoalescedEvents === 'function' ? e.getCoalescedEvents() : [e];
      let added = false;
      for (const ev of events.length ? events : [e]) {
        const p = point(ev);
        const last = s.pts[s.pts.length - 1];
        if (Math.hypot(p[0] - last[0], (p[1] - last[1]) * props.current.ratio) < 0.0008) continue;
        s.pts.push(p);
        added = true;
      }
      if (added) setLive({ ...s });
    };
    const up = (e: PointerEvent) => {
      if (!drawing || e.pointerId !== drawing.id) return;
      const s = drawing.stroke;
      drawing = null;
      setLive(null);
      if (s && s.pts.length > 1) props.current.onStroke(s);
      else if (s && s.pts.length === 1) props.current.onStroke({ ...s, pts: [s.pts[0], [s.pts[0][0] + 0.0005, s.pts[0][1] + 0.0005, s.pts[0][2]]] }); // a dot
    };
    // the Pencil must neither scroll the page nor select text; fingers draw too until a Pencil shows up
    const touch = (e: TouchEvent) => {
      const stylus = Array.from(e.changedTouches).some((t) => (t as Touch & { touchType?: string }).touchType === 'stylus');
      if (stylus || (drawing && e.touches.length === 1)) e.preventDefault();
    };
    host.addEventListener('pointerdown', down, true);
    host.addEventListener('pointermove', move);
    host.addEventListener('pointerup', up);
    host.addEventListener('pointercancel', up);
    host.addEventListener('touchstart', touch, { passive: false });
    host.addEventListener('touchmove', touch, { passive: false });
    return () => {
      host.removeEventListener('pointerdown', down, true);
      host.removeEventListener('pointermove', move);
      host.removeEventListener('pointerup', up);
      host.removeEventListener('pointercancel', up);
      host.removeEventListener('touchstart', touch);
      host.removeEventListener('touchmove', touch);
    };
  }, []);

  // fingers draw (no scrolling) only while a drawing tool is picked and no Pencil was seen
  useEffect(() => {
    const host = svg.current?.parentElement;
    if (host) host.style.touchAction = tool !== 'none' && !seen ? 'none' : '';
  }, [tool, seen]);

  const paths = useMemo(
    () => strokes.map((s, i) => <path key={i} d={strokePath(s, ratio)} className={`stroke ${s.tool}`} stroke={s.color} strokeWidth={strokeWidth(s)} />),
    [strokes, ratio],
  );
  return (
    <svg ref={svg} className={`ink-layer ink-surface ${className}`} viewBox={`0 0 1000 ${1000 * ratio}`} preserveAspectRatio="none" aria-hidden>
      {paths}
      {live && <path d={strokePath(live, ratio)} className={`stroke ${live.tool}`} stroke={live.color} strokeWidth={strokeWidth(live)} />}
    </svg>
  );
}
