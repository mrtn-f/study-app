/*
 * "PDF with annotations" (DocMenu → Export): the original PDF with ink drawn in, and each text highlight and comment
 * (on all its passages) added as a real PDF annotation, so
 * Preview, Acrobat and others show them: a highlight over the words (page + rects, like in the app) and a note icon
 * in the margin beside them holding the comment, its times and whether it was done. Pure (pdf-lib), tested in
 * tests/comments.test.ts.
 */
import { BlendMode, LineCapStyle, PDFDocument, PDFHexString, PDFString, rgb, type PDFPage, type PDFRef } from 'pdf-lib';
import { addAnnots, drawIn, frameOf, quadIn, rectIn, type Frame } from './pdfFrame';
import type { InkStroke, NoteComment, PageRect, PdfMark } from '../types';
import { inkPaths } from './inkRender';
import { parseColor } from './nbExport';
import { commentBody, onWhat } from './comments';

const AMBER = [0.94, 0.65, 0.23];
const stamp = (t: number) => new Date(t).toISOString().slice(0, 16).replace('T', ' ');
const pdfDate = (t: number) => PDFString.fromDate(new Date(t));

/** boxes on a page (0..1 from the top left) as a PDF highlight's rectangle and corner points */
function quadsOf(rects: PageRect[], f: Frame) {
  const boxes = rects.map(([x, y, w, h]) => rectIn(f, x * f.W, y * f.H, w * f.W, h * f.H));
  return {
    Rect: [Math.min(...boxes.map((b) => b[0])), Math.min(...boxes.map((b) => b[1])), Math.max(...boxes.map((b) => b[2])), Math.max(...boxes.map((b) => b[3]))],
    QuadPoints: rects.flatMap(([x, y, w, h]) => quadIn(f, x * f.W, y * f.H, w * f.W, h * f.H)),
  };
}

/** ink as vector shapes; the origin (top left, y upwards) and the size of 1/1000 of the ink's width in points */
export function drawInk(page: PDFPage, strokes: InkStroke[], ratio: number, x: number, y: number, unit: number) {
  for (const s of strokes)
    for (const p of inkPaths(s, ratio)) {
      const [r, g, b, a] = parseColor(p.color);
      const fill = p.mode === 'fill';
      page.drawSvgPath(p.d, {
        x,
        y,
        scale: unit,
        color: fill ? rgb(r, g, b) : undefined,
        borderColor: fill ? undefined : rgb(r, g, b),
        borderWidth: fill ? 0 : (p.width ?? 1),
        borderLineCap: p.cap === 'butt' ? LineCapStyle.Butt : LineCapStyle.Round,
        opacity: p.opacity * a,
        borderOpacity: p.opacity * a,
        blendMode: p.blend === 'multiply' ? BlendMode.Multiply : BlendMode.Normal,
      });
    }
}

export async function pdfWithComments(bytes: ArrayBuffer | Uint8Array, comments: NoteComment[], extra: { marks?: PdfMark[]; ink?: Record<number, InkStroke[]> } = {}): Promise<Uint8Array> {
  const doc = await PDFDocument.load(bytes, { ignoreEncryption: true });
  annotate(doc, doc.getPages(), comments, extra);
  return doc.save();
}

/** ink, highlights and comments onto the pages of one PDF (lib/pdfExport.ts puts several into one file) */
export function annotate(doc: PDFDocument, pages: PDFPage[], comments: NoteComment[], extra: { marks?: PdfMark[]; ink?: Record<number, InkStroke[]> } = {}) {
  const solid = (rects?: PageRect[]) => (rects ?? []).filter((r) => r[2] > 0 && r[3] > 0);

  for (const [n, strokes] of Object.entries(extra.ink ?? {})) {
    const page = pages[Number(n) - 1];
    if (!page || !strokes.length) continue;
    const f = frameOf(page);
    drawIn(page, f, () => drawInk(page, strokes, f.H / f.W, 0, f.H, f.W / 1000));
  }
  for (const m of extra.marks ?? []) {
    const page = pages[m.page - 1];
    const rects = solid(m.rects);
    if (!page || !rects.length) continue;
    addAnnots(doc, page, [doc.context.register(doc.context.obj({ Type: 'Annot', Subtype: 'Highlight', ...quadsOf(rects, frameOf(page)), CA: 0.6, F: 4, C: parseColor(m.color).slice(0, 3), T: PDFHexString.fromText('MyStudy'), M: pdfDate(m.createdAt), CreationDate: pdfDate(m.createdAt) }))]);
  }
  for (const c of comments) {
    const body = `${commentBody(c)}\n\n${onWhat(c)}\nAdded ${stamp(c.createdAt)}${c.resolved && c.resolvedAt ? ` · done ${stamp(c.resolvedAt)}` : ''}`;
    const common = {
      T: PDFHexString.fromText('MyStudy'),
      Contents: PDFHexString.fromText(c.resolved ? `✓ Done: ${body}` : body),
      C: AMBER,
      M: pdfDate(c.updatedAt ?? c.createdAt),
      CreationDate: pdfDate(c.createdAt),
    };
    // the words it is on, and any further passages
    for (const at of [{ page: c.page, rects: c.rects }, ...(c.spots ?? [])]) {
      const page = at.page ? pages[at.page - 1] : undefined;
      if (!page) continue;
      const f = frameOf(page);
      const rects = solid(at.rects);
      const top = at.rects?.[0] ? at.rects[0][1] * f.H : 40;
      const refs: PDFRef[] = [];
      if (rects.length) refs.push(doc.context.register(doc.context.obj({ Type: 'Annot', Subtype: 'Highlight', ...quadsOf(rects, f), CA: c.resolved ? 0.2 : 0.45, F: 4, ...common })));
      // the note icon in the right margin, level with the words
      const ny = Math.max(4, Math.min(f.H - 24, top));
      refs.push(doc.context.register(doc.context.obj({ Type: 'Annot', Subtype: 'Text', Rect: rectIn(f, f.W - 26, ny, 20, 20), Name: 'Comment', Open: false, F: 4, ...common })));
      addAnnots(doc, page, refs);
    }
  }
}
