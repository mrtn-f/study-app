/*
 * The lasso selection on a notebook page (GoodNotes-style): a dashed frame around everything the loop touched —
 * whole strokes, whole images, whole text boxes. Drag inside to move, the corner to resize (keeps proportions), the
 * round knob on top to rotate (ink only). Fingers work here too. A bar above it: colour, tidy, duplicate, copy, cut,
 * delete. The page draws the live preview from `onPreview` (a matrix in page widths, see lib/inkGeom.ts) and the
 * change is saved once on release, as one undo step.
 */
import { useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import type { Sheet } from '../../types';
import { matScaleRotate, strokesBox, unionBox, type Box, type Mat } from '../../lib/inkGeom';
import { Icon } from '../Icon';

export interface LassoSel {
  sheet: string;
  strokes: number[];
  images: string[];
  texts: string[];
  /** the ink list the indices belong to: a selection whose page changed under it is dropped */
  ink: Sheet['ink'];
}

export const selEmpty = (s: LassoSel) => !s.strokes.length && !s.images.length && !s.texts.length;

/** the frame of a selection in page coordinates; text boxes are measured in the DOM */
export function selBox(sheet: Sheet, sel: LassoSel, host: HTMLElement | null): Box | null {
  let b = strokesBox(sel.strokes.map((i) => sheet.ink[i]).filter(Boolean), sheet.ratio);
  for (const m of sheet.images ?? []) if (sel.images.includes(m.id)) b = unionBox(b, { x: m.x, y: m.y, w: m.w, h: m.h });
  const hr = host?.getBoundingClientRect();
  for (const t of sheet.texts ?? []) {
    if (!sel.texts.includes(t.id)) continue;
    const el = host?.querySelector<HTMLElement>(`[data-obj="${t.id}"]`);
    const h = el && hr ? el.getBoundingClientRect().height / hr.height : 0.03;
    b = unionBox(b, { x: t.x, y: t.y, w: t.w, h });
  }
  return b;
}

export function SelectionFrame({
  sheet,
  sel,
  width,
  host,
  colors,
  onPreview,
  onApply,
  onRecolor,
  onTidy,
  onDuplicate,
  onCopy,
  onCut,
  onDelete,
}: {
  sheet: Sheet;
  sel: LassoSel;
  width: number;
  host: HTMLElement | null;
  colors: string[];
  onPreview: (m: Mat | null) => void;
  onApply: (m: Mat) => void;
  onRecolor: (c: string) => void;
  onTidy: () => void;
  onDuplicate: () => void;
  onCopy: () => void;
  onCut: () => void;
  onDelete: () => void;
}) {
  const [box, setBox] = useState<Box | null>(null);
  const [m, setM] = useState<Mat | null>(null);
  const [palette, setPalette] = useState(false);
  useLayoutEffect(() => setBox(selBox(sheet, sel, host)), [sheet, sel, host, width]);
  const ratio = sheet.ratio;
  const inkOnly = !sel.images.length && !sel.texts.length;
  const hasInk = sel.strokes.length > 0;
  const last = useRef<Mat | null>(null);
  if (!box) return null;
  // page widths: X = x, Y = y · ratio
  const bx = box.x, by = box.y * ratio, bw = box.w, bh = box.h * ratio;
  const pad = 8 / width;

  const gesture = (e: React.PointerEvent, kind: 'move' | 'scale' | 'rotate') => {
    e.stopPropagation();
    e.preventDefault();
    const el = e.currentTarget as HTMLElement;
    el.setPointerCapture(e.pointerId);
    const r = host!.getBoundingClientRect();
    const at = (ev: { clientX: number; clientY: number }): [number, number] => [(ev.clientX - r.left) / r.width, (ev.clientY - r.top) / r.width];
    const [sx, sy] = at(e);
    const cx = bx + bw / 2, cy = by + bh / 2;
    const a0 = Math.atan2(sy - cy, sx - cx);
    setPalette(false);
    const mv = (ev: PointerEvent) => {
      const [x, y] = at(ev);
      let mat: Mat;
      if (kind === 'move') mat = [1, 0, 0, 1, x - sx, y - sy];
      else if (kind === 'scale') {
        // the opposite corner stays; proportions are kept
        const s = Math.max(0.08, Math.max((x - bx) / (bw || 1e-6), (y - by) / (bh || 1e-6)));
        mat = matScaleRotate(bx, by, s, 0);
      } else {
        let a = Math.atan2(y - cy, x - cx) - a0;
        // snap to quarter turns within 4°
        const q = Math.round(a / (Math.PI / 2)) * (Math.PI / 2);
        if (Math.abs(a - q) < (4 * Math.PI) / 180) a = q;
        mat = matScaleRotate(cx, cy, 1, a);
      }
      last.current = mat;
      setM(mat);
      onPreview(mat);
    };
    const up = () => {
      el.removeEventListener('pointermove', mv);
      el.removeEventListener('pointerup', up);
      el.removeEventListener('pointercancel', up);
      const mat = last.current;
      last.current = null;
      setM(null);
      onPreview(null);
      if (mat && (Math.abs(mat[4]) > 1e-5 || Math.abs(mat[5]) > 1e-5 || Math.abs(mat[0] - 1) > 1e-4 || Math.abs(mat[1]) > 1e-4)) onApply(mat);
    };
    el.addEventListener('pointermove', mv);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
  };

  const px = (v: number) => v * width;
  const frame: CSSProperties = { left: px(bx - pad), top: px(by - pad), width: px(bw + 2 * pad), height: px(bh + 2 * pad) };
  const tf: CSSProperties = m ? { transform: `matrix(${m[0]}, ${m[1]}, ${m[2]}, ${m[3]}, ${m[4] * width}, ${m[5] * width})` } : {};
  // above the frame (and above the rotate knob); below it when there is no room at the top of the page
  const above = px(by - pad) - 46 - (inkOnly ? 40 : 0);
  const barPos: CSSProperties = { left: Math.max(110, Math.min(width - 110, px(bx + bw / 2))), top: above >= 6 ? above : px(by + bh + pad) + 14 };
  const count = sel.strokes.length + sel.images.length + sel.texts.length;
  return (
    <div className="lsel-layer" data-ink-ignore>
      <div className="lsel-tf" style={tf}>
        <div className="lsel-frame" style={frame} onPointerDown={(e) => gesture(e, 'move')}>
          <span className="lsel-corner" onPointerDown={(e) => gesture(e, 'scale')} title="Resize" />
          {inkOnly && <span className="lsel-rot" onPointerDown={(e) => gesture(e, 'rotate')} title="Rotate" />}
        </div>
      </div>
      {!m && (
        <div className="lsel-bar" style={barPos} onPointerDown={(e) => e.stopPropagation()}>
          {hasInk && (
            <span className="nb-menu-wrap">
              <button className={palette ? 'on' : ''} onClick={() => setPalette(!palette)} title="Colour">
                <Icon name="palette" size={15} />
              </button>
              {palette && (
                <span className="lsel-colors">
                  {colors.map((c) => (
                    <button key={c} className="swatch" style={{ background: c }} aria-label={`Colour ${c}`} onClick={() => (setPalette(false), onRecolor(c))} />
                  ))}
                </span>
              )}
            </span>
          )}
          {hasInk && (
            <button onClick={onTidy} title="Tidy handwriting: level, smooth, onto the line">
              <Icon name="wand" size={15} />
            </button>
          )}
          <button onClick={onDuplicate} title="Duplicate (⌘D)">
            <Icon name="layers" size={15} />
          </button>
          <button onClick={onCopy} title="Copy (⌘C)">
            <Icon name="copy" size={15} />
          </button>
          <button onClick={onCut} title="Cut (⌘X)">
            <Icon name="scissors" size={15} />
          </button>
          <button className="danger" onClick={onDelete} title="Delete (⌫)">
            <Icon name="trash" size={15} />
          </button>
          <span className="lsel-n">{count}</span>
        </div>
      )}
    </div>
  );
}
