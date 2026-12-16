/*
 * What lies on top of a note's text: images placed freely (drag to move, corner to resize, "In text" puts it back into
 * the text flow) and the drawing layer (pen, marker, eraser; Apple Pencil pressure widens the line). Coordinates are
 * CSS px of the note page, so a note keeps its look at any window width up to the page's max width.
 */
import { useEffect, useRef, useState, type PointerEvent as RPointerEvent } from 'react';
import type { InkStroke, NoteFloat } from '../../types';
import { imageUrl } from '../../lib/notes';
import { Icon } from '../Icon';

export type DrawTool = 'pen' | 'marker' | 'eraser';
export const INK_COLORS = ['#22212b', '#3d4bd8', '#d6453d', '#1f9d68', '#c27a12', '#ffffff'];

/** smooth SVG path through the points (quadratic curves between midpoints) */
function pathOf(pts: [number, number, number][]): string {
  if (!pts.length) return '';
  if (pts.length < 3) return `M${pts[0][0]} ${pts[0][1]} L${pts[pts.length - 1][0] + 0.1} ${pts[pts.length - 1][1]}`;
  let d = `M${pts[0][0]} ${pts[0][1]}`;
  for (let i = 1; i < pts.length - 1; i++) {
    const [x, y] = pts[i];
    const [nx, ny] = pts[i + 1];
    d += ` Q${x} ${y} ${(x + nx) / 2} ${(y + ny) / 2}`;
  }
  const l = pts[pts.length - 1];
  return `${d} L${l[0]} ${l[1]}`;
}
const widthOf = (s: InkStroke) => {
  const p = s.pts.reduce((n, q) => n + q[2], 0) / Math.max(1, s.pts.length);
  return s.width * (0.55 + p * 0.9);
};

export function NoteCanvas({
  floats,
  sketch,
  drawing,
  tool,
  color,
  onFloats,
  onSketch,
  onToText,
}: {
  floats: NoteFloat[];
  sketch: InkStroke[];
  drawing: boolean;
  tool: DrawTool;
  color: string;
  onFloats: (f: NoteFloat[]) => void;
  onSketch: (s: InkStroke[]) => void;
  onToText: (f: NoteFloat) => void;
}) {
  const svgRef = useRef<SVGSVGElement>(null);
  const [live, setLive] = useState<InkStroke | null>(null);
  const [sel, setSel] = useState('');
  const [moving, setMoving] = useState<NoteFloat | null>(null);
  const sketchRef = useRef(sketch);
  sketchRef.current = sketch;

  // click elsewhere drops the selection of a free image
  useEffect(() => {
    if (!sel) return;
    const down = (e: PointerEvent) => !(e.target as HTMLElement).closest(`[data-float="${sel}"]`) && setSel('');
    document.addEventListener('pointerdown', down);
    return () => document.removeEventListener('pointerdown', down);
  }, [sel]);

  const at = (e: { clientX: number; clientY: number; pressure?: number; pointerType?: string }): [number, number, number] => {
    const r = svgRef.current!.getBoundingClientRect();
    const p = e.pointerType === 'pen' ? e.pressure || 0.5 : 0.5;
    return [Math.round((e.clientX - r.left) * 10) / 10, Math.round((e.clientY - r.top) * 10) / 10, Math.round(p * 100) / 100];
  };

  const erase = (x: number, y: number) => {
    const keep = sketchRef.current.filter((s) => !s.pts.some((p) => Math.hypot(p[0] - x, p[1] - y) < 10 + s.width));
    if (keep.length !== sketchRef.current.length) onSketch(keep);
  };

  const down = (e: RPointerEvent<SVGSVGElement>) => {
    if (!drawing || (e.pointerType === 'mouse' && e.button !== 0)) return;
    e.preventDefault();
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
    const p = at(e);
    if (tool === 'eraser') return erase(p[0], p[1]);
    setLive({ tool, color, width: tool === 'marker' ? 14 : 2.6, pts: [p] });
  };
  const move = (e: RPointerEvent<SVGSVGElement>) => {
    if (!drawing || !(e.buttons & 1)) return;
    const evs = (e.nativeEvent.getCoalescedEvents?.() ?? [e.nativeEvent]) as PointerEvent[];
    if (tool === 'eraser') {
      const p = at(e);
      return erase(p[0], p[1]);
    }
    setLive((s) => (s ? { ...s, pts: [...s.pts, ...evs.map((ev) => at(ev))] } : s));
  };
  const up = () => {
    if (live && live.pts.length) onSketch([...sketchRef.current, live]);
    setLive(null);
  };

  /* free images: drag the picture to move it, the corner to resize */
  const drag = (e: RPointerEvent, f: NoteFloat, mode: 'move' | 'size') => {
    if (drawing) return;
    e.preventDefault();
    e.stopPropagation();
    setSel(f.id);
    const sx = e.clientX;
    const sy = e.clientY;
    let cur = f;
    const mv = (ev: PointerEvent) => {
      cur = mode === 'move' ? { ...f, x: Math.max(0, f.x + ev.clientX - sx), y: Math.max(0, f.y + ev.clientY - sy) } : { ...f, w: Math.max(60, Math.min(1400, f.w + ev.clientX - sx)) };
      setMoving(cur);
    };
    const end = () => {
      window.removeEventListener('pointermove', mv);
      window.removeEventListener('pointerup', end);
      setMoving(null);
      if (cur !== f) onFloats(floats.map((x) => (x.id === f.id ? cur : x)));
    };
    window.addEventListener('pointermove', mv);
    window.addEventListener('pointerup', end);
  };

  return (
    <>
      {floats.map((f0) => {
        const f = moving?.id === f0.id ? moving : f0;
        return (
          <div key={f.id} data-float={f.id} className={`nf ${sel === f.id ? 'sel' : ''} ${drawing ? 'still' : ''}`} style={{ left: f.x, top: f.y, width: f.w }} onPointerDown={(e) => drag(e, f0, 'move')}>
            <img src={imageUrl(f.src)} alt="" draggable={false} />
            {sel === f.id && (
              <>
                <span className="nf-size" onPointerDown={(e) => drag(e, f0, 'size')} aria-label="Resize" />
                <div className="nf-bar" onPointerDown={(e) => e.stopPropagation()}>
                  <button onClick={() => (setSel(''), onToText(f0))} title="Put the picture into the text">
                    In text
                  </button>
                  <button onClick={() => (setSel(''), onFloats(floats.filter((x) => x.id !== f.id)))} aria-label="Remove picture" title="Remove picture">
                    <Icon name="trash" size={14} />
                  </button>
                </div>
              </>
            )}
          </div>
        );
      })}
      <svg
        ref={svgRef}
        className={`ns ${drawing ? 'on' : ''} tool-${tool}`}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={up}
        aria-hidden={!drawing}
      >
        {[...sketch, ...(live ? [live] : [])].map((s, n) => (
          <path
            key={n}
            d={pathOf(s.pts)}
            fill="none"
            stroke={s.color}
            strokeWidth={widthOf(s)}
            strokeLinecap="round"
            strokeLinejoin="round"
            opacity={s.tool === 'marker' ? 0.35 : 1}
          />
        ))}
      </svg>
    </>
  );
}

/** how tall the page must be so nothing placed or drawn is cut off */
export function canvasBottom(floats: NoteFloat[], sketch: InkStroke[]): number {
  let b = 0;
  for (const f of floats) b = Math.max(b, f.y + f.w * 0.9);
  for (const s of sketch) for (const p of s.pts) b = Math.max(b, p[1]);
  return b;
}
