/*
 * Drawing on a page of an existing PDF as it is seen (pdf-lib): pages can be turned (/Rotate) or cropped, so what is
 * "top left" on screen is somewhere else in the file. A frame knows the way; pages can also be made wider with it.
 */
import { concatTransformationMatrix, PDFArray, PDFName, popGraphicsState, pushGraphicsState, type PDFDocument, type PDFPage, type PDFRef } from 'pdf-lib';

export interface Frame {
  /** size as seen, in points */
  W: number;
  H: number;
  /** a seen point (from the bottom left, y upwards) → the page's own coordinates */
  m: [number, number, number, number, number, number];
}
export function frameOf(page: PDFPage): Frame {
  const { x, y, width: w, height: h } = page.getCropBox();
  const turn = (((page.getRotation().angle % 360) + 360) % 360) as 0 | 90 | 180 | 270;
  if (turn === 90) return { W: h, H: w, m: [0, 1, -1, 0, x + w, y] };
  if (turn === 180) return { W: w, H: h, m: [-1, 0, 0, -1, x + w, y + h] };
  if (turn === 270) return { W: h, H: w, m: [0, -1, 1, 0, x, y + h] };
  return { W: w, H: h, m: [1, 0, 0, 1, x, y] };
}
const point = (f: Frame, x: number, y: number): [number, number] => [f.m[0] * x + f.m[2] * y + f.m[4], f.m[1] * x + f.m[3] * y + f.m[5]];
/** a rectangle from the top left (y downwards) → [x1, y1, x2, y2] of an annotation */
export function rectIn(f: Frame, x: number, y: number, w: number, h: number): number[] {
  const [ax, ay] = point(f, x, f.H - y), [bx, by] = point(f, x + w, f.H - y - h);
  return [Math.min(ax, bx), Math.min(ay, by), Math.max(ax, bx), Math.max(ay, by)];
}
/** its corners in the order highlights want them: top left, top right, bottom left, bottom right */
export const quadIn = (f: Frame, x: number, y: number, w: number, h: number): number[] => [...point(f, x, f.H - y), ...point(f, x + w, f.H - y), ...point(f, x, f.H - y - h), ...point(f, x + w, f.H - y - h)];
export const pointIn = (f: Frame, x: number, y: number) => point(f, x, f.H - y);

/** what `draw` does with the page uses seen coordinates (from the bottom left, as pdf-lib likes it) */
export function drawIn(page: PDFPage, f: Frame, draw: () => void) {
  page.pushOperators(pushGraphicsState(), concatTransformationMatrix(...f.m));
  draw();
  page.pushOperators(popGraphicsState());
}

/** more paper on the right (as seen); the page's content, links and notes stay as they are */
export function widen(page: PDFPage, by: number): Frame {
  const { x, y, width: w, height: h } = page.getCropBox();
  const turn = ((page.getRotation().angle % 360) + 360) % 360;
  const box: [number, number, number, number] = turn === 90 ? [x, y, w, h + by] : turn === 180 ? [x - by, y, w + by, h] : turn === 270 ? [x, y - by, w, h + by] : [x, y, w + by, h];
  for (const k of ['BleedBox', 'TrimBox', 'ArtBox']) page.node.delete(PDFName.of(k));
  page.setMediaBox(...box);
  page.setCropBox(...box);
  return frameOf(page);
}
export function addAnnots(doc: PDFDocument, page: PDFPage, refs: PDFRef[]) {
  if (!refs.length) return;
  const annots = page.node.lookupMaybe(PDFName.of('Annots'), PDFArray);
  if (annots) refs.forEach((r) => annots.push(r));
  else page.node.set(PDFName.of('Annots'), doc.context.obj(refs));
}
